using System.Globalization;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;
using FlightPlatform.Mobile.Core.Writes;

namespace FlightPlatform.Mobile.Core.AfterSales;

public enum AfterSalesKind { Baggage, Seats, DateChange, Cancel, CheckIn }

public enum EffectKind
{
    /// <summary>Se aplicó (200).</summary>
    Completed,
    /// <summary>El servidor la acepta y la sigue procesando (202): la reserva mostrará «cambio/cancelación en proceso».</summary>
    Pending,
    /// <summary>El servidor la rechazó (regla de negocio): NO se aplicó. <see cref="EffectResult.Error"/> trae el motivo.</summary>
    Rejected,
    /// <summary>La cotización o la oferta de cambio venció (QUOTE_EXPIRED / CHANGE_OFFER_EXPIRED o por la hora): hay que COTIZAR DE NUEVO. Nunca se confirma con una cotización vieja.</summary>
    QuoteExpired,
    /// <summary>No se pudo saber el resultado: solo se ofrece «Verificar» (y reintentar la MISMA petición).</summary>
    Unconfirmed,
    /// <summary>La verificación dice que NO se aplicó: se puede reintentar con la MISMA clave.</summary>
    NotApplied,
    /// <summary>El servidor sigue procesando la petición original: ni «no se realizó» ni se habilita otra; se vuelve a verificar.</summary>
    StillProcessing,
    /// <summary>El servidor RETIRÓ los pases (409 BOARDING_PASS_NOT_AVAILABLE): el check-in ya no es lo que importa. No se dice «no se realizó»: el pase ya no está disponible y la copia guardada debe borrarse.</summary>
    PassRetired,
    /// <summary>La respuesta llegó cuando la sesión ya era otra: se descartó sin tocar nada.</summary>
    Discarded,
    /// <summary>La máquina no permite enviar ahora (otra operación en curso, o hay otra sin verificar): no se envió nada.</summary>
    NotAllowed
}

/// <summary>Las reglas que nunca se rompen (BlockOtherWhileUnconfirmed = como máximo UNA escritura sin resolver POR RESERVA; QueryBeforeResend = consultar antes de cualquier reenvío; ValidateQuoteBeforeSend = nunca enviar una cotización vencida; PendingStaysUnresolved = un estado intermedio del servidor deja la intención sin resolver; KeepBusyMark = la marca de «en curso» solo la cambia una consulta exitosa con un estado final). Existen para que el modelo de pruebas demuestre que CADA una hace falta (con una desactivada encuentra una secuencia que rompe una invariante). En la app están todas activas.</summary>
public sealed record AfterSalesRules(bool BlockOtherWhileUnconfirmed = true, bool EpochGuard = true, bool QueryBeforeResend = true, bool ValidateQuoteBeforeSend = true, bool PendingStaysUnresolved = true, bool KeepBusyMark = true);

public sealed record EffectResult(EffectKind Kind, object? Payload = null, BffException? Error = null, string? Message = null);

/// <summary>
/// Casos de uso de postventa (§2.9, M3): equipaje (E15), asientos (E16), cambio de fecha (E18), cancelación (E20) y check-in (E21). TODAS usan el patrón de la compra:
/// una intención con clave de idempotencia persistente y SIN datos personales (se guarda ANTES de enviar), la época de la sesión, una máquina de estados con invariantes
/// y una CONSULTA DE ESTADO antes de reintentar (E14 equipaje, E13 asientos/fecha/cancelación, E22 pases). Nunca se reintenta sola una operación con efectos, salvo la espera «despertando».
/// </summary>
public sealed class AfterSalesService(IAfterSalesClient client, PurchaseIntents intents, TimeProvider time, ICurrentUser? user = null, AfterSalesRules? afterSalesRules = null)
{
    private readonly AfterSalesRules rules = afterSalesRules ?? new AfterSalesRules();
    public const int InProgressAttempts = 3;
    public const int MaxInProgressWaitSeconds = 20;
    public static readonly TimeSpan WarmingBudget = WriteEngine.WarmingBudget;
    public static readonly TimeSpan WarmingEvery = WriteEngine.WarmingEvery;
    public const string BlockedText = "Tienes una operación sin confirmar en esta reserva. Verifícala antes de hacer otra: así no se cobra dos veces.";
    public const string PassRetiredText = "El pase ya no está disponible.";
    public const string StillProcessingText = "Tu solicitud sigue procesándose. Espera unos segundos y vuelve a verificar.";
    public const string NotAppliedText = "No se realizó. Puedes reintentar.";
    public const string QuoteExpiredText = "La cotización venció. Pídela de nuevo.";
    private const string Busy = "\n!busy";

    private readonly Dictionary<string, OperationMachine> machines = [];
    private readonly HashSet<string> inFlight = [];
    private readonly HashSet<string> scopeBusy = [];
    private string Sub => user?.Sub ?? "";

    private static string Name(AfterSalesKind kind) => kind switch { AfterSalesKind.Baggage => "baggage", AfterSalesKind.Seats => "seats", AfterSalesKind.DateChange => "datechange", AfterSalesKind.Cancel => "cancel", _ => "checkin" };
    private static string Action(AfterSalesKind kind, string bookingId) => $"{Name(kind)}:{bookingId}";

    /// <summary>La máquina de ESTA operación. Si la app se reinició y quedó una intención guardada, arranca «sin confirmar».</summary>
    public OperationMachine MachineFor(AfterSalesKind kind, string bookingId)
    {
        var key = Sub + "|" + Action(kind, bookingId);
        if (!machines.TryGetValue(key, out var machine))
            machines[key] = machine = new OperationMachine(intents.Has(Action(kind, bookingId), Sub) ? OperationState.Unconfirmed : OperationState.Idle);
        return machine;
    }

    /// <summary>¿Hay una operación de este tipo, en esta reserva, cuyo resultado se desconoce?</summary>
    public bool HasUnconfirmed(AfterSalesKind kind, string bookingId) => Sub.Length > 0 && intents.Has(Action(kind, bookingId), Sub);

    /// <summary>¿Alguna operación de la reserva está sin confirmar? Mientras sea así no se ofrece NINGUNA otra escritura (las reglas de negocio las decide el servidor, pero «duplicar» lo evita la app).</summary>
    public bool AnyUnconfirmed(string bookingId) => Enum.GetValues<AfterSalesKind>().Any(k => HasUnconfirmed(k, bookingId));

    // ---- Época de la sesión ----
    private int Stamp() => user?.Epoch ?? 0;
    private bool Stale(int stamp) => rules.EpochGuard && user is not null && user.Epoch != stamp;
    private void ThrowIfStale(int stamp) { if (Stale(stamp)) throw new StaleOperationException(); }
    private CancellationTokenSource Link(CancellationToken ct) => rules.EpochGuard && user is not null ? CancellationTokenSource.CreateLinkedTokenSource(ct, user.EpochToken) : CancellationTokenSource.CreateLinkedTokenSource(ct);

    // ---- Las cinco operaciones ----
    public Task<EffectResult> AddBaggageAsync(string bookingId, AddBaggageRequest request, int purchasedBefore, CancellationToken ct = default)
        => RunAsync(AfterSalesKind.Baggage, bookingId, Canonical(request), $"{request.PassengerId}|{request.ItineraryId}|{purchasedBefore}|{request.Quantity}", null,
            (key, corr, t) => Box(client.AddBaggageAsync(bookingId, request, key, corr, t)),
            r => ((AddBaggageResponse)r).Outcome == "COMPLETED", ct); // 202 / PENDING: sin resolver

    public Task<EffectResult> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, CancellationToken ct = default)
        => RunAsync(AfterSalesKind.Seats, bookingId, Canonical(request), string.Join(';', request.Seats.Select(s => $"{s.PassengerId}|{s.SegmentId}|{s.SeatNumber}")), null,
            (key, corr, t) => Box(client.ChangeSeatsAsync(bookingId, request, key, corr, t)),
            r => ((ChangeSeatsResponse)r).Seats.All(seat => seat.Status != "PENDING"), ct); // un asiento con boleto PENDING: sin resolver

    /// <summary>Confirma un cambio de fecha. Con una cotización vencida por la HORA no se envía nada (se pide cotizar de nuevo); un reintento de una intención ya enviada sí se permite (la misma clave devuelve el resultado original).</summary>
    public Task<EffectResult> ConfirmDateChangeAsync(string bookingId, DateChangeOffer offer, CancellationToken ct = default)
    {
        var request = new ConfirmDateChangeRequest(offer.ChangeOfferId, offer.PriceDifference.HasPayment);
        var first = offer.Segments[0];
        return RunAsync(AfterSalesKind.DateChange, bookingId, Canonical(request), $"{first.SegmentId}|{first.Departure.At.UtcDateTime:O}", offer.ExpiresAt,
            (key, corr, t) => Box(client.ConfirmDateChangeAsync(bookingId, request, key, corr, t)),
            r => ((BookingResponse)r).Outcome == "COMPLETED", ct);
    }

    public Task<EffectResult> CancelAsync(string bookingId, CancellationQuote quote, string reasonCode, string? reason, CancellationToken ct = default)
    {
        var request = new CancelBookingRequest(quote.QuoteId, reasonCode, string.IsNullOrWhiteSpace(reason) ? null : reason.Trim());
        return RunAsync(AfterSalesKind.Cancel, bookingId, Canonical(request), "cancel", quote.ExpiresAt,
            (key, corr, t) => Box(client.CancelBookingAsync(bookingId, request, key, corr, t)),
            r => ((CancelBookingResponse)r).Status == BookingStatuses.Cancelled, ct);
    }

    public Task<EffectResult> CheckInAsync(string bookingId, CancellationToken ct = default)
        => RunAsync(AfterSalesKind.CheckIn, bookingId, "checkin", "checkin", null,
            (key, corr, t) => Box(client.CheckInAsync(bookingId, key, corr, t)),
            r => ((CheckInResponse)r).Data.CheckIn.Status is not ("IN_PROGRESS" or "AVAILABLE" or "NOT_ELIGIBLE"), ct); // IN_PROGRESS: sin resolver

    private static async Task<object> Box<T>(Task<T> task) => (await task.ConfigureAwait(false))!;
    private static string Canonical(object request) => JsonSerializer.Serialize(request, request.GetType(), BffClient.Json);

    private async Task<EffectResult> RunAsync(AfterSalesKind kind, string bookingId, string canonical, string probe, DateTimeOffset? validUntil, Func<string, string, CancellationToken, Task<object>> send, Func<object, bool> completed, CancellationToken ct)
    {
        var sub = Sub; var action = Action(kind, bookingId); var key = sub + "|" + action; var scope = sub + "|" + bookingId;
        if (sub.Length == 0) return new EffectResult(EffectKind.NotAllowed);
        var machine = MachineFor(kind, bookingId);
        if (rules.BlockOtherWhileUnconfirmed)
        {
            // COMO MÁXIMO UNA escritura sin resolver POR RESERVA, de cualquier acción: con otra en vuelo o sin confirmar no se envía nada (otra clave podría duplicar el efecto).
            if (scopeBusy.Contains(scope)) return new EffectResult(EffectKind.NotAllowed, Message: BlockedText);
            if (Enum.GetValues<AfterSalesKind>().Any(k => k != kind && intents.Has(Action(k, bookingId), sub))) return new EffectResult(EffectKind.NotAllowed, Message: BlockedText);
            if (intents.Has(action, sub) && !intents.Matches(action, sub, canonical)) return new EffectResult(EffectKind.NotAllowed, Message: BlockedText);
        }
        if (!machine.Can(OperationTrigger.Send) || inFlight.Contains(key)) return new EffectResult(EffectKind.NotAllowed);
        var stamp = Stamp();
        inFlight.Add(key); scopeBusy.Add(scope);
        try
        {
            using var cts = Link(ct);
            // Con una intención ya enviada (respuesta perdida, «en curso», reinicio) se CONSULTA el estado ANTES de cualquier reenvío: solo se reenvía, con la MISMA clave, si se confirma que no se aplicó.
            var existing = intents.Has(action, sub);
            if (existing && rules.QueryBeforeResend)
            {
                var gate = await GateAsync(kind, bookingId, sub, action, machine, stamp, cts.Token).ConfigureAwait(false);
                if (gate is not null) return gate;
            }
            // La cotización se valida ANTES de cada envío: vencida (por la hora), no se envía; se vuelve a cotizar y el usuario confirma de nuevo.
            if (validUntil is { } until && (rules.ValidateQuoteBeforeSend ? true : !existing) && time.GetUtcNow() >= until)
                return Expire(machine, sub, action);
            var intent = intents.Begin(action, canonical, sub, null, null, probe); // ANTES de enviar
            machine.Fire(OperationTrigger.Send);
            Func<bool>? mustStop = validUntil is { } u && rules.ValidateQuoteBeforeSend ? () => time.GetUtcNow() >= u : null;
            try { return await ExecuteAsync(kind, bookingId, sub, action, machine, intent, send, completed, stamp, mustStop, cts.Token).ConfigureAwait(false); }
            catch (WriteAbortedException) { return Expire(machine, sub, action); }
        }
        catch (Exception) when (Stale(stamp)) { machine.TryFire(OperationTrigger.Uncertain); return new EffectResult(EffectKind.Discarded); }
        finally { inFlight.Remove(key); scopeBusy.Remove(scope); }
    }

    /// <summary>Nada llegó al servidor (se detuvo antes de enviar): la cotización venció. Se cierra la intención y se pide cotizar de nuevo.</summary>
    private EffectResult Expire(OperationMachine machine, string sub, string action)
    {
        machine.TryFire(OperationTrigger.Rejected); intents.Close(action, sub);
        return new EffectResult(EffectKind.QuoteExpired, Message: QuoteExpiredText);
    }

    /// <summary>La consulta previa a un reintento. Null = se confirmó que NO se aplicó (y no está «en curso»): se puede reenviar con la misma clave. Otro resultado = no se envía nada.</summary>
    private async Task<EffectResult?> GateAsync(AfterSalesKind kind, string bookingId, string sub, string action, OperationMachine machine, int stamp, CancellationToken ct)
    {
        var raw = intents.ProbeOf(action, sub) ?? "";
        var busy = raw.EndsWith(Busy, StringComparison.Ordinal);
        var probe = busy ? raw[..^Busy.Length] : raw;
        var finding = await CheckAsync(kind, bookingId, probe, ct).ConfigureAwait(false);
        ThrowIfStale(stamp);
        switch (finding)
        {
            case Finding.Applied: machine.TryFire(OperationTrigger.Applied); intents.Close(action, sub); return new EffectResult(EffectKind.Completed, Message: "Tu operación sí se realizó.");
            case Finding.Retired: return Retired(machine, sub, action);
            case Finding.Processing: return new EffectResult(EffectKind.StillProcessing, Message: StillProcessingText);
            case Finding.NotApplied when busy: return new EffectResult(EffectKind.StillProcessing, Message: StillProcessingText); // aceptada o «en curso» antes: no se dice «no se realizó» ni se reenvía
            case Finding.NotApplied: return null;
            default: return new EffectResult(EffectKind.Unconfirmed);
        }
    }

    private async Task<EffectResult> ExecuteAsync(AfterSalesKind kind, string bookingId, string sub, string action, OperationMachine machine, Intent intent, Func<string, string, CancellationToken, Task<object>> send, Func<object, bool> completed, int stamp, Func<bool>? mustStop, CancellationToken ct)
    {
        BffException failure;
        try
        {
            var response = await WriteEngine.SendAsync(time, () => send(intent.IdempotencyKey, intent.CorrelationId, ct), ct, mustStop).ConfigureAwait(false);
            // El servidor la aceptó y la sigue procesando: se recuerda ANTES de comprobar la época (si la sesión cambió mientras llegaba la respuesta, la intención sigue marcada «en curso»).
            if (!completed(response) && rules.PendingStaysUnresolved) intents.SetProbe(action, sub, (intent.Probe ?? "").Replace(Busy, "") + Busy);
            ThrowIfStale(stamp);
            return completed(response) ? Done(machine, sub, action, EffectKind.Completed, response) : rules.PendingStaysUnresolved ? Unresolved(machine, intent, sub, action, response) : Done(machine, sub, action, EffectKind.Pending, response);
        }
        catch (BffException ex) { failure = ex; }
        // Un 409 con Retry-After es «el servidor la tiene EN CURSO»: se recuerda antes de la comprobación de época.
        if (rules.KeepBusyMark && failure is { Code: "IDEMPOTENCY_KEY_REUSED", RetryAfterSeconds: not null }) intents.SetProbe(action, sub, (intent.Probe ?? "").Replace(Busy, "") + Busy);
        ThrowIfStale(stamp);

        if (failure.Code == "IDEMPOTENCY_KEY_REUSED")
        {
            // CON Retry-After: «en curso» → esperar y CONSULTAR el estado (nunca reenviar a ciegas). SIN él: «no confirmada».
            if (failure.RetryAfterSeconds is null) return Uncertain(machine, failure, busy: false, intent, sub, action);
            var probe = (intent.Probe ?? "").Replace(Busy, "");
            if (rules.KeepBusyMark) intents.SetProbe(action, sub, probe + Busy); // el servidor la tiene EN CURSO: se recuerda YA (si la sesión cambia o la app se cierra mientras se espera, no se pierde)
            var finding = await WriteEngine.WaitAndCheckAsync(time, failure, InProgressAttempts, MaxInProgressWaitSeconds, c => CheckAsync(kind, bookingId, probe, c), ct).ConfigureAwait(false);
            ThrowIfStale(stamp);
            if (finding == Finding.Applied) { machine.TryFire(OperationTrigger.Applied); intents.Close(action, sub); return new EffectResult(EffectKind.Completed, Message: "Tu operación sí se realizó."); }
            if (finding == Finding.Retired) return Retired(machine, sub, action);
            // Sigue en curso, o la consulta falló: la marca de «en curso» SE CONSERVA. Solo una consulta exitosa con un estado final la cambia.
            return Uncertain(machine, failure, busy: rules.KeepBusyMark || finding == Finding.Processing, intent, sub, action);
        }
        if (!PurchaseIntents.IsUncertain(failure))
        {
            // Rechazo definitivo: no se aplicó. Se cierra la intención. Una cotización/oferta vencida pide cotizar de nuevo.
            machine.TryFire(OperationTrigger.Rejected); intents.Close(action, sub);
            var expired = failure.Code is "QUOTE_EXPIRED" or "CHANGE_OFFER_EXPIRED";
            return new EffectResult(expired ? EffectKind.QuoteExpired : EffectKind.Rejected, Error: failure, Message: expired ? QuoteExpiredText : failure.Message);
        }
        return Uncertain(machine, failure, busy: false, intent, sub, action);
    }

    /// <summary>Un único tratamiento para «el servidor retiró los pases»: la intención se cierra (el check-in ya no está pendiente) y el resultado es <see cref="EffectKind.PassRetired"/>.</summary>
    private EffectResult Retired(OperationMachine machine, string sub, string action)
    {
        machine.TryFire(OperationTrigger.Applied); intents.Close(action, sub);
        return new EffectResult(EffectKind.PassRetired, Message: PassRetiredText);
    }

    private EffectResult Done(OperationMachine machine, string sub, string action, EffectKind kind, object payload)
    {
        machine.TryFire(OperationTrigger.Applied); intents.Close(action, sub);
        return new EffectResult(kind, payload);
    }

    /// <summary>El servidor aceptó la operación pero la sigue procesando (202, CHANGE_PENDING, CANCELLATION_PENDING, IN_PROGRESS, boleto PENDING): la intención queda SIN RESOLVER y bloquea otras escrituras de la reserva hasta que una consulta confirme un estado final.</summary>
    private EffectResult Unresolved(OperationMachine machine, Intent intent, string sub, string action, object payload)
    {
        machine.TryFire(OperationTrigger.Uncertain);
        intents.SetProbe(action, sub, (intent.Probe ?? "").Replace(Busy, "") + Busy);
        return new EffectResult(EffectKind.Pending, payload);
    }

    private EffectResult Uncertain(OperationMachine machine, BffException failure, bool busy, Intent intent, string sub, string action)
    {
        machine.TryFire(OperationTrigger.Uncertain);
        var data = (intent.Probe ?? "").Replace(Busy, "");
        busy |= rules.KeepBusyMark && (intent.Probe ?? "").EndsWith(Busy, StringComparison.Ordinal); // la marca de «en curso» nunca se pierde por un fallo
        intents.SetProbe(action, sub, busy ? data + Busy : data);
        return new EffectResult(EffectKind.Unconfirmed, Error: failure, Message: busy ? StillProcessingText : null);
    }

    // ---- Verificar: la consulta de estado ANTES de reintentar ----
    /// <summary>
    /// «Verificar»: pregunta al servidor (E14 equipaje, E13 asientos/fecha/cancelación, E22 pases) si la operación original se aplicó. Se aplicó → se cierra la intención (NUNCA se vuelve a enviar).
    /// No se aplicó → <see cref="EffectKind.NotApplied"/> y la intención se conserva (reintentar usa la MISMA clave). Si el servidor aún la procesa (409 con Retry-After agotado antes) NO se dice
    /// «no se realizó»: <see cref="EffectKind.StillProcessing"/>. Si la consulta falla, sigue «sin confirmar».
    /// </summary>
    public async Task<EffectResult> VerifyAsync(AfterSalesKind kind, string bookingId, CancellationToken ct = default)
    {
        var sub = Sub; var action = Action(kind, bookingId); var key = sub + "|" + action;
        if (sub.Length == 0 || !intents.Has(action, sub) || inFlight.Contains(key)) return new EffectResult(EffectKind.NotAllowed);
        var machine = MachineFor(kind, bookingId);
        var raw = intents.ProbeOf(action, sub) ?? "";
        var busy = raw.EndsWith(Busy, StringComparison.Ordinal);
        var probe = busy ? raw[..^Busy.Length] : raw;
        var stamp = Stamp();
        var scope = sub + "|" + bookingId;
        if (rules.BlockOtherWhileUnconfirmed && scopeBusy.Contains(scope)) return new EffectResult(EffectKind.NotAllowed);
        inFlight.Add(key); scopeBusy.Add(scope);
        try
        {
            using var cts = Link(ct);
            var finding = await CheckAsync(kind, bookingId, probe, cts.Token).ConfigureAwait(false);
            ThrowIfStale(stamp);
            switch (finding)
            {
                case Finding.Applied: machine.TryFire(OperationTrigger.Applied); intents.Close(action, sub); return new EffectResult(EffectKind.Completed, Message: "Tu operación sí se realizó.");
                case Finding.Retired: return Retired(machine, sub, action);
                case Finding.Processing: return new EffectResult(EffectKind.StillProcessing, Message: StillProcessingText);
                case Finding.NotApplied when busy: return new EffectResult(EffectKind.StillProcessing, Message: StillProcessingText);
                case Finding.NotApplied: return new EffectResult(EffectKind.NotApplied, Message: NotAppliedText);
                default: return new EffectResult(EffectKind.Unconfirmed);
            }
        }
        catch (Exception) when (Stale(stamp)) { return new EffectResult(EffectKind.Discarded); }
        finally { inFlight.Remove(key); scopeBusy.Remove(scope); }
    }

    /// <summary>La consulta de estado SIN lanzar: un fallo (red, 5xx) es <see cref="Finding.Unknown"/> (nunca «no se aplicó»).</summary>
    private async Task<Finding> CheckAsync(AfterSalesKind kind, string bookingId, string probe, CancellationToken ct)
    {
        try { return await WasAppliedAsync(kind, bookingId, probe, ct).ConfigureAwait(false); }
        catch (BffException) { return Finding.Unknown; }
    }

    /// <summary>
    /// Applied = estado FINAL aplicado; NotApplied = la consulta exitosa no lo ve aplicado; Processing = el servidor lo muestra en un estado INTERMEDIO (CHANGE_PENDING, CANCELLATION_PENDING);
    /// Unknown = no se puede saber con lo que dice el servidor.
    /// </summary>
    private async Task<Finding> WasAppliedAsync(AfterSalesKind kind, string bookingId, string probe, CancellationToken ct)
    {
        var parts = probe.Split('|');
        switch (kind)
        {
            case AfterSalesKind.Baggage:
            {
                var options = await client.BaggageOptionsAsync(bookingId, ct).ConfigureAwait(false);
                var mine = options.Options.FirstOrDefault(o => o.PassengerId == parts[0] && o.ItineraryId == parts[1]);
                if (mine is null || !int.TryParse(parts[2], out var before) || !int.TryParse(parts[3], out var qty)) return Finding.Unknown;
                return mine.AlreadyPurchased >= before + qty ? Finding.Applied : mine.AlreadyPurchased == before ? Finding.NotApplied : Finding.Unknown;
            }
            case AfterSalesKind.Seats:
            {
                var detail = (await client.BookingDetailAsync(bookingId, ct).ConfigureAwait(false)).Data.Booking;
                var targets = probe.Split(';', StringSplitOptions.RemoveEmptyEntries).Select(t => t.Split('|')).ToList();
                var matches = targets.Count(t => detail.Passengers.FirstOrDefault(p => p.PassengerId == t[0])?.AssignedSeats.Any(a => a.SegmentId == t[1] && a.SeatNumber == t[2]) == true);
                return matches == targets.Count ? Finding.Applied : matches == 0 ? Finding.NotApplied : Finding.Unknown;
            }
            case AfterSalesKind.DateChange:
            {
                var detail = (await client.BookingDetailAsync(bookingId, ct).ConfigureAwait(false)).Data.Booking;
                if (detail.Status == BookingStatuses.ChangePending) return Finding.Processing; // intermedio: el servidor sigue con el cambio
                var segment = detail.Itineraries.SelectMany(i => i.Segments).FirstOrDefault(s => s.SegmentId == parts[0]);
                if (segment is null || !DateTimeOffset.TryParse(parts[1], CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var at)) return Finding.Unknown;
                return segment.Departure.At.UtcDateTime == at.UtcDateTime ? Finding.Applied : Finding.NotApplied;
            }
            case AfterSalesKind.Cancel:
            {
                var status = (await client.BookingDetailAsync(bookingId, ct).ConfigureAwait(false)).Data.Booking.Status;
                return status == BookingStatuses.Cancelled ? Finding.Applied : status == BookingStatuses.CancellationPending ? Finding.Processing : Finding.NotApplied; // CANCELLATION_PENDING es intermedio
            }
            default:
            {
                try { return (await client.BoardingPassesAsync(bookingId, ct).ConfigureAwait(false)).Passes.Count > 0 ? Finding.Applied : Finding.NotApplied; }
                catch (BffException ex) when (BoardingPassRetirement.Is(ex)) { return Finding.Retired; }
            }
        }
    }

    /// <summary>Descarta la operación sin confirmar de esta reserva por decisión informada: solo si la verificación dijo «no se aplicó» y el usuario ya no quiere reintentar.</summary>
    public void Abandon(AfterSalesKind kind, string bookingId)
    {
        var sub = Sub; var action = Action(kind, bookingId);
        if (sub.Length == 0) return;
        intents.Close(action, sub);
        MachineFor(kind, bookingId).TryFire(OperationTrigger.Rejected);
    }
}

/// <summary>
/// ÚNICO lugar que decide si una respuesta del servidor significa «los pases fueron retirados» (contrato v2: 409 BOARDING_PASS_NOT_AVAILABLE en E22; el check-in E21 usa el mismo código).
/// Lo usan Ver pases, el check-in, «Verificar» y la recuperación: ninguno compara el código por su cuenta.
/// </summary>
public static class BoardingPassRetirement
{
    public const string Code = "BOARDING_PASS_NOT_AVAILABLE";
    public static bool Is(BffException? error) => error?.Code == Code;
}
