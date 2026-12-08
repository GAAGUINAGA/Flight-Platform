using System.Globalization;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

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
    /// <summary>La respuesta llegó cuando la sesión ya era otra: se descartó sin tocar nada.</summary>
    Discarded,
    /// <summary>La máquina no permite enviar ahora (otra operación en curso, o hay otra sin verificar): no se envió nada.</summary>
    NotAllowed
}

/// <summary>Las reglas que nunca se rompen. Existen para que el modelo de pruebas demuestre que CADA una hace falta (con una desactivada encuentra una secuencia que rompe una invariante). En la app están todas activas.</summary>
public sealed record AfterSalesRules(bool BlockOtherWhileUnconfirmed = true, bool EpochGuard = true);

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
    public static readonly TimeSpan WarmingBudget = TimeSpan.FromSeconds(90);
    public static readonly TimeSpan WarmingEvery = TimeSpan.FromSeconds(5);
    public const string BlockedText = "Tienes una operación sin confirmar en esta reserva. Verifícala antes de hacer otra: así no se cobra dos veces.";
    public const string StillProcessingText = "Tu solicitud sigue procesándose. Espera unos segundos y vuelve a verificar.";
    public const string NotAppliedText = "No se realizó. Puedes reintentar.";
    public const string QuoteExpiredText = "La cotización venció. Pídela de nuevo.";
    private const string Busy = "\n!busy";

    private readonly Dictionary<string, OperationMachine> machines = [];
    private readonly HashSet<string> inFlight = [];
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
            r => ((AddBaggageResponse)r).Outcome == "COMPLETED", ct);

    public Task<EffectResult> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, CancellationToken ct = default)
        => RunAsync(AfterSalesKind.Seats, bookingId, Canonical(request), string.Join(';', request.Seats.Select(s => $"{s.PassengerId}|{s.SegmentId}|{s.SeatNumber}")), null,
            (key, corr, t) => Box(client.ChangeSeatsAsync(bookingId, request, key, corr, t)),
            _ => true, ct);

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
            r => ((CheckInResponse)r).Data.CheckIn.Status == "COMPLETED", ct);

    private static async Task<object> Box<T>(Task<T> task) => (await task.ConfigureAwait(false))!;
    private static string Canonical(object request) => JsonSerializer.Serialize(request, request.GetType(), BffClient.Json);

    private async Task<EffectResult> RunAsync(AfterSalesKind kind, string bookingId, string canonical, string probe, DateTimeOffset? validUntil, Func<string, string, CancellationToken, Task<object>> send, Func<object, bool> completed, CancellationToken ct)
    {
        var sub = Sub; var action = Action(kind, bookingId); var key = sub + "|" + action;
        if (sub.Length == 0) return new EffectResult(EffectKind.NotAllowed);
        var machine = MachineFor(kind, bookingId);
        // Con una operación SIN CONFIRMAR de otros datos no se envía otra: otra clave podría duplicar el efecto. Solo se puede reintentar la MISMA o verificar.
        if (rules.BlockOtherWhileUnconfirmed && intents.Has(action, sub) && !intents.Matches(action, sub, canonical)) return new EffectResult(EffectKind.NotAllowed, Message: BlockedText);
        if (!machine.Can(OperationTrigger.Send) || inFlight.Contains(key)) return new EffectResult(EffectKind.NotAllowed);
        var fresh = !intents.Has(action, sub);
        // Una cotización vencida por la hora NO se confirma (la intención nueva ni se guarda). Una ya enviada sí puede reintentarse: la misma clave devuelve el resultado original.
        if (fresh && validUntil is { } until && time.GetUtcNow() >= until) return new EffectResult(EffectKind.QuoteExpired, Message: QuoteExpiredText);
        var intent = intents.Begin(action, canonical, sub, null, null, probe); // ANTES de enviar
        var stamp = Stamp();
        inFlight.Add(key); machine.Fire(OperationTrigger.Send);
        try
        {
            using var cts = Link(ct);
            return await ExecuteAsync(kind, bookingId, sub, action, machine, intent, send, completed, stamp, cts.Token).ConfigureAwait(false);
        }
        catch (Exception) when (Stale(stamp)) { machine.TryFire(OperationTrigger.Uncertain); return new EffectResult(EffectKind.Discarded); }
        finally { inFlight.Remove(key); }
    }

    private async Task<EffectResult> ExecuteAsync(AfterSalesKind kind, string bookingId, string sub, string action, OperationMachine machine, Intent intent, Func<string, string, CancellationToken, Task<object>> send, Func<object, bool> completed, int stamp, CancellationToken ct)
    {
        BffException failure;
        try
        {
            var response = await RunEffectAsync(() => send(intent.IdempotencyKey, intent.CorrelationId, ct), ct).ConfigureAwait(false);
            ThrowIfStale(stamp);
            return Done(machine, sub, action, completed(response) ? EffectKind.Completed : EffectKind.Pending, response);
        }
        catch (BffException ex) { failure = ex; }
        ThrowIfStale(stamp);

        if (failure.Code == "IDEMPOTENCY_KEY_REUSED")
        {
            // CON Retry-After: sigue en curso → se espera y se REPITE la MISMA petición con la MISMA clave (el servidor devuelve el resultado original; nunca otra clave). SIN él: «no confirmada».
            if (failure.RetryAfterSeconds is null) return Uncertain(machine, failure, busy: false, intent, sub, action);
            for (var attempt = 0; attempt < InProgressAttempts; attempt++)
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(failure.RetryAfterSeconds ?? 1, 1, MaxInProgressWaitSeconds)), time, ct).ConfigureAwait(false);
                try
                {
                    var replay = await send(intent.IdempotencyKey, intent.CorrelationId, ct).ConfigureAwait(false);
                    ThrowIfStale(stamp);
                    return Done(machine, sub, action, completed(replay) ? EffectKind.Completed : EffectKind.Pending, replay);
                }
                catch (BffException again) when (again.Code == "IDEMPOTENCY_KEY_REUSED" && again.RetryAfterSeconds is not null) { failure = again; }
                catch (BffException other) { failure = other; break; }
            }
            ThrowIfStale(stamp);
            if (failure.Code == "IDEMPOTENCY_KEY_REUSED" && failure.RetryAfterSeconds is not null) return Uncertain(machine, failure, busy: true, intent, sub, action);
            if (PurchaseIntents.IsUncertain(failure)) return Uncertain(machine, failure, busy: false, intent, sub, action);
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

    private EffectResult Done(OperationMachine machine, string sub, string action, EffectKind kind, object payload)
    {
        machine.TryFire(OperationTrigger.Applied); intents.Close(action, sub);
        return new EffectResult(kind, payload);
    }

    private EffectResult Uncertain(OperationMachine machine, BffException failure, bool busy, Intent intent, string sub, string action)
    {
        machine.TryFire(OperationTrigger.Uncertain);
        var data = (intent.Probe ?? "").Replace(Busy, "");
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
        inFlight.Add(key);
        try
        {
            using var cts = Link(ct);
            bool? applied;
            try { applied = await WasAppliedAsync(kind, bookingId, probe, cts.Token).ConfigureAwait(false); }
            catch (BffException ex) { ThrowIfStale(stamp); return new EffectResult(EffectKind.Unconfirmed, Error: ex); }
            ThrowIfStale(stamp);
            switch (applied)
            {
                case true: machine.TryFire(OperationTrigger.Applied); intents.Close(action, sub); return new EffectResult(EffectKind.Completed, Message: "Tu operación sí se realizó.");
                case false when busy: return new EffectResult(EffectKind.StillProcessing, Message: StillProcessingText);
                case false: return new EffectResult(EffectKind.NotApplied, Message: NotAppliedText);
                default: return new EffectResult(EffectKind.Unconfirmed);
            }
        }
        catch (Exception) when (Stale(stamp)) { return new EffectResult(EffectKind.Discarded); }
        finally { inFlight.Remove(key); }
    }

    /// <summary>true = se aplicó; false = no se aplicó; null = no se puede saber con lo que dice el servidor.</summary>
    private async Task<bool?> WasAppliedAsync(AfterSalesKind kind, string bookingId, string probe, CancellationToken ct)
    {
        var parts = probe.Split('|');
        switch (kind)
        {
            case AfterSalesKind.Baggage:
            {
                var options = await client.BaggageOptionsAsync(bookingId, ct).ConfigureAwait(false);
                var mine = options.Options.FirstOrDefault(o => o.PassengerId == parts[0] && o.ItineraryId == parts[1]);
                if (mine is null || !int.TryParse(parts[2], out var before) || !int.TryParse(parts[3], out var qty)) return null;
                return mine.AlreadyPurchased >= before + qty ? true : mine.AlreadyPurchased == before ? false : null;
            }
            case AfterSalesKind.Seats:
            {
                var detail = (await client.BookingDetailAsync(bookingId, ct).ConfigureAwait(false)).Data.Booking;
                var targets = probe.Split(';', StringSplitOptions.RemoveEmptyEntries).Select(t => t.Split('|')).ToList();
                var matches = targets.Count(t => detail.Passengers.FirstOrDefault(p => p.PassengerId == t[0])?.AssignedSeats.Any(a => a.SegmentId == t[1] && a.SeatNumber == t[2]) == true);
                return matches == targets.Count ? true : matches == 0 ? false : null;
            }
            case AfterSalesKind.DateChange:
            {
                var detail = (await client.BookingDetailAsync(bookingId, ct).ConfigureAwait(false)).Data.Booking;
                if (detail.Status == BookingStatuses.ChangePending) return null; // el servidor sigue con el cambio
                var segment = detail.Itineraries.SelectMany(i => i.Segments).FirstOrDefault(s => s.SegmentId == parts[0]);
                if (segment is null || !DateTimeOffset.TryParse(parts[1], CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var at)) return null;
                return segment.Departure.At.UtcDateTime == at.UtcDateTime;
            }
            case AfterSalesKind.Cancel:
            {
                var status = (await client.BookingDetailAsync(bookingId, ct).ConfigureAwait(false)).Data.Booking.Status;
                return status is BookingStatuses.Cancelled or BookingStatuses.CancellationPending ? true : false;
            }
            default:
            {
                try { return (await client.BoardingPassesAsync(bookingId, ct).ConfigureAwait(false)).Passes.Count > 0; }
                catch (BffException ex) when (ex.Code == "BOARDING_PASS_NOT_AVAILABLE") { return false; }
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

    /// <summary>Una operación con efectos NUNCA se reintenta sola, salvo que el BFF diga que estaba «despertando» (no llegó a enviar nada al Gateway); con la misma clave, repetirla es inocuo.</summary>
    private async Task<T> RunEffectAsync<T>(Func<Task<T>> operation, CancellationToken ct)
    {
        var started = time.GetTimestamp();
        for (;;)
        {
            try { return await operation().ConfigureAwait(false); }
            catch (BffException ex) when (ex.Warming && time.GetElapsedTime(started) + WarmingEvery <= WarmingBudget)
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Max(WarmingEvery.TotalSeconds, ex.RetryAfterSeconds ?? 0)), time, ct).ConfigureAwait(false);
            }
        }
    }
}
