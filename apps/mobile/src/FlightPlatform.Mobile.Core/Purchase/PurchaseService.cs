using System.Text.Json;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.Purchase;

public enum BuyKind
{
    /// <summary>Reserva confirmada (201, o un reintento que devolvió la reserva ya confirmada).</summary>
    Completed,
    /// <summary>El servidor la acepta y la sigue emitiendo (202).</summary>
    Pending,
    /// <summary>No se pudo saber el resultado, pero la retención sigue vigente (HELD): la compra NO se aplicó. Se ofrece «Reintentar» con la MISMA clave.</summary>
    NotApplied,
    /// <summary>La retención ya no existe sin haberse convertido en reserva: hay que volver a elegir.</summary>
    HoldLost,
    /// <summary>No se pudo confirmar ni descartar la compra: NO se ofrece comprar de nuevo.</summary>
    Unconfirmed,
    /// <summary>El servidor sigue procesando la compra original (409 con Retry-After agotado): NO es «no se realizó» ni se habilita pagar; se vuelve a verificar (MOVIL #13, H2).</summary>
    StillProcessing,
    /// <summary>La respuesta llegó cuando la sesión ya era otra (cerró sesión o cambió de cuenta): se descartó sin tocar nada.</summary>
    Discarded,
    /// <summary>La máquina de estados no permite pagar ahora (otra operación en curso, retención vencida, otra cuenta…): no se envió nada.</summary>
    NotAllowed
}

public sealed record BuyResult(BuyKind Kind, BookingResponse? Booking = null, BffException? Error = null);

public enum BeginKind { Started, Blocked, PreviousConfirmed, PreviousConfirmedWithoutDetail }

/// <summary>El resultado de intentar empezar una compra: si hay una anterior sin resolver, primero se resuelve (E09 con el hold ORIGINAL).</summary>
public sealed record BeginResult(BeginKind Kind, string? Message = null, string? BookingId = null)
{
    public bool Started => Kind == BeginKind.Started;
    /// <summary>A dónde ir tras una compra anterior que SÍ se aplicó: con la reserva encontrada (por su hold), su detalle (E13); con el resultado en memoria, la confirmación. Nunca una confirmación vacía.</summary>
    public string? ConfirmedRoute => Kind == BeginKind.PreviousConfirmed ? ViewModels.TripRoutes.AfterPurchase(BookingId) : null;
}

public enum ResolveKind { NothingPending, Cleared, StillPending, CannotVerify, ConfirmedWithDetail, ConfirmedWithoutDetail }

/// <summary><paramref name="BookingId"/>: la reserva de la compra que sí se realizó, si se pudo encontrar (por el hold, sin haber guardado datos personales).</summary>
public sealed record ResolveResult(ResolveKind Kind, string? Message = null, string? BookingId = null)
{
    /// <summary>Ver <see cref="BeginResult.ConfirmedRoute"/>.</summary>
    public string? ConfirmedRoute => Kind == ResolveKind.ConfirmedWithDetail ? ViewModels.TripRoutes.AfterPurchase(BookingId) : null;
}

/// <summary>La respuesta de una operación de una época anterior (otra sesión u otra cuenta): se descarta sin tocar el estado ni la navegación.</summary>
public sealed class StaleOperationException() : OperationCanceledException("La operación pertenece a una sesión anterior.");

/// <summary>Hay una compra sin resolver: no se puede retener otra ni cambiar la selección hasta verificarla.</summary>
/// <summary>E09 confirmó que la retención ya no existe: no se envía (ni reintenta) E11.</summary>
public sealed class HoldGoneException() : InvalidOperationException("La retención ya no existe.");

public sealed class PurchaseBlockedException(string message) : InvalidOperationException(message);

/// <summary>
/// Las reglas que nunca se rompen (ADR-M2-01, decisión 19). Existen para que las pruebas de propiedades demuestren que CADA una hace falta: con una desactivada, la prueba
/// por construcción debe encontrar una secuencia que rompe una invariante. En la app siempre están todas activas.
/// </summary>
public sealed record PurchaseRules(bool GateUnresolved = true, bool FrozenIntent = true, bool EpochGuard = true);

/// <summary>
/// Casos de uso de la compra (§2.9): retener (E08), consultar/liberar (E09/E10), validar pasajeros (E24) y comprar (E11) con idempotencia y recuperación.
/// La app NUNCA envía importes: el precio es el que el servidor congela en la retención. El orden de lo permitido lo fija <see cref="PurchaseMachine"/>.
/// </summary>
public sealed class PurchaseService(IBffClient bff, PurchaseSession session, PurchaseIntents intents, ReadRunner runner, TimeProvider time, Auth.ICurrentUser? user = null, PurchaseRules? purchaseRules = null, IAfterSalesClient? bookings = null)
{
    private readonly PurchaseRules rules = purchaseRules ?? new PurchaseRules();
    private int inFlight;
    private string Sub => user?.Sub ?? session.OwnerSub ?? "";
    public static readonly TimeSpan WarmingBudget = TimeSpan.FromSeconds(90);
    public static readonly TimeSpan WarmingEvery = TimeSpan.FromSeconds(5);
    public const int InProgressAttempts = 6;
    public const int MaxInProgressWaitSeconds = 30;
    public const string BlockedText = "Tienes una compra sin confirmar. Verifícala antes de empezar otra: así no se paga dos veces.";
    public const string ConfirmedWithoutDetailText = "Tu compra anterior sí se realizó. La encuentras en «Mis viajes». Ya puedes elegir otro viaje.";
    public const string StillProcessingText = "Tu compra sigue procesándose. Espera unos segundos y vuelve a verificar: no pagues de nuevo.";
    private readonly HashSet<string> goneHolds = [];

    public PurchaseSession Session => session;
    public PurchaseState State => session.Machine.State;

    /// <summary>Red de seguridad: si la compra en memoria es de OTRA cuenta (entró otra sin que nadie avisara), se descarta antes de usarla. La memoria nunca se comparte entre cuentas.</summary>
    private void EnsureOwner()
    {
        if (session.Active && session.OwnerSub is { } owner && user?.Sub is { } current && current != owner) DiscardLocal();
    }

    // ---- Época de la sesión (H3) ----
    private int Stamp() => user?.Epoch ?? 0;
    private bool Stale(int stamp) => rules.EpochGuard && user is not null && user.Epoch != stamp;
    private void ThrowIfStale(int stamp) { if (Stale(stamp)) throw new StaleOperationException(); }
    private CancellationTokenSource Link(CancellationToken ct) => rules.EpochGuard && user is not null ? CancellationTokenSource.CreateLinkedTokenSource(ct, user.EpochToken) : CancellationTokenSource.CreateLinkedTokenSource(ct);

    /// <summary>Una operación que lee o escribe estado: si cambió la época mientras esperaba (o falló por eso), se descarta con <see cref="StaleOperationException"/>.</summary>
    private async Task<T> GuardedAsync<T>(Func<CancellationToken, Task<T>> run, CancellationToken ct)
    {
        var stamp = Stamp();
        using var cts = Link(ct);
        try { var result = await run(cts.Token).ConfigureAwait(false); ThrowIfStale(stamp); return result; }
        catch (Exception) when (Stale(stamp)) { throw new StaleOperationException(); }
    }

    // ---- Empezar ----
    /// <summary>
    /// Empieza la compra de la oferta elegida. Si esta cuenta tiene una compra SIN RESOLVER (E11 enviado sin resultado), primero se resuelve con E09 sobre el hold ORIGINAL:
    /// nunca se retiene otra, ni se genera otra clave, mientras eso siga abierto (auditoría MOVIL #12, H1).
    /// </summary>
    public async Task<BeginResult> BeginAsync(Offer offer, PassengerCounts counts, CancellationToken ct = default)
    {
        if (rules.GateUnresolved)
        {
            var gate = await ResolvePendingAsync(ct).ConfigureAwait(false);
            switch (gate.Kind)
            {
                case ResolveKind.StillPending: case ResolveKind.CannotVerify: return new BeginResult(BeginKind.Blocked, gate.Message ?? BlockedText);
                case ResolveKind.ConfirmedWithDetail: return new BeginResult(BeginKind.PreviousConfirmed, gate.Message, gate.BookingId);
                case ResolveKind.ConfirmedWithoutDetail: return new BeginResult(BeginKind.PreviousConfirmedWithoutDetail, gate.Message, gate.BookingId);
            }
            if (session.Machine.Unresolved) return new BeginResult(BeginKind.Blocked, BlockedText);
        }
        else { intents.Close("booking", Sub); intents.Close("hold", Sub); session.Reset(); } // sin la regla: lo de antes (borraba la intención guardada)
        if (session.Hold is not null) await ReleaseAsync(ct).ConfigureAwait(false);
        intents.Close("hold", Sub);
        session.Begin(offer, counts);
        session.OwnerSub = user?.Sub;
        return new BeginResult(BeginKind.Started);
    }

    /// <summary>
    /// Resuelve la compra sin resolver de esta cuenta (si la hay) consultando E09 con el hold ORIGINAL. Se llama al abrir la app, al reanudarla y al intentar comprar.
    /// <list type="bullet">
    /// <item>HELD: no se aplicó. Con los datos en memoria sigue «no confirmada» (se puede reintentar con la clave original); sin ellos (la app se cerró) se libera la retención y se cierra.</item>
    /// <item>CONSUMED: se aplicó. Con los datos en memoria se pide la reserva original con LA MISMA clave; sin ellos solo se avisa (E12 llega en M3). Nunca otra clave.</item>
    /// <item>EXPIRED/RELEASED: no se aplicó y ya no se puede: se cierra.</item>
    /// <item>E09 falla: sigue sin resolver (bloquea otra compra).</item>
    /// </list>
    /// </summary>
    public Task<ResolveResult> ResolvePendingAsync(CancellationToken ct = default)
    {
        // Una sola resolución a la vez: abrir la app y recibir el cambio de sesión la piden casi juntas y no deben repetir E09 ni E10.
        lock (resolveLock)
        {
            if (resolving is { IsCompleted: false } running) return running;
            return resolving = ResolveCoreAsync(ct);
        }
    }

    private readonly object resolveLock = new();
    private Task<ResolveResult>? resolving;

    private async Task<ResolveResult> ResolveCoreAsync(CancellationToken ct)
    {
        var sub = Sub;
        if (sub.Length == 0 || inFlight > 0) return new ResolveResult(inFlight > 0 ? ResolveKind.StillPending : ResolveKind.NothingPending, inFlight > 0 ? BlockedText : null);
        var pending = intents.PendingBooking(sub);
        if (pending is null) return new ResolveResult(ResolveKind.NothingPending);
        var stamp = Stamp();
        try
        {
            using var cts = Link(ct);
            HoldStatusResponse status;
            try { status = await bff.GetHoldAsync(pending.HoldId, pending.CorrelationId, cts.Token).ConfigureAwait(false); }
            catch (BffException ex) when (ex.Category == "GONE" || ex.Code == "HOLD_EXPIRED" || ex.Category == "NOT_FOUND")
            { status = new HoldStatusResponse(pending.HoldId, "EXPIRED", 0, new Money("USD", "0.00")); }
            catch (BffException) { ThrowIfStale(stamp); return new ResolveResult(ResolveKind.CannotVerify, "No pudimos verificar tu compra anterior. Revisa tu conexión y vuelve a intentarlo: no empezaremos otra hasta saber si se realizó."); }
            ThrowIfStale(stamp);
            var mine = session.Frozen is { } frozen && frozen.HoldId == pending.HoldId;
            switch (status.Status)
            {
                case "HELD":
                    if (mine) { session.Machine.TryFire(PurchaseTrigger.Uncertain); return new ResolveResult(ResolveKind.StillPending, BlockedText); }
                    // El servidor aún procesa la compra original (409 con Retry-After agotado): NO se libera ni se dice «no se realizó» (MOVIL #13, H2).
                    if (pending.Probe == BusyProbe) return new ResolveResult(ResolveKind.StillPending, StillProcessingText);
                    // Sin los datos no se puede reintentar: se libera la retención. Si NO se pudo liberar (sin red, o el servidor aún la está consumiendo) sigue sin resolver: no se empieza otra.
                    try { await bff.ReleaseHoldAsync(pending.HoldId, pending.CorrelationId, cts.Token).ConfigureAwait(false); }
                    catch (BffException) { ThrowIfStale(stamp); return new ResolveResult(ResolveKind.CannotVerify, BlockedText); }
                    ThrowIfStale(stamp);
                    intents.Close("booking", sub);
                    return new ResolveResult(ResolveKind.Cleared);
                case "CONSUMED":
                    if (mine)
                    {
                        var replay = await ReplayAsync(session.Frozen!, new Intent("booking", pending.IdempotencyKey, pending.CorrelationId), cts.Token).ConfigureAwait(false);
                        if (replay is { Kind: BuyKind.Completed or BuyKind.Pending }) { Conclude(replay, stamp, sub); return new ResolveResult(ResolveKind.ConfirmedWithDetail); }
                        return new ResolveResult(ResolveKind.StillPending, BlockedText);
                    }
                    intents.Close("booking", sub);
                    // Con E12/E13 ya se puede mostrar la reserva: se busca por el hold (el detalle lo trae), sin haber guardado nada personal.
                    if (await FindBookingByHoldAsync(pending.HoldId, cts.Token).ConfigureAwait(false) is { } found) { ThrowIfStale(stamp); return new ResolveResult(ResolveKind.ConfirmedWithDetail, "Tu compra anterior sí se realizó.", found); }
                    ThrowIfStale(stamp);
                    return new ResolveResult(ResolveKind.ConfirmedWithoutDetail, ConfirmedWithoutDetailText);
                default:
                    goneHolds.Add(pending.HoldId);
                    intents.Close("booking", sub);
                    if (mine) { session.Frozen = null; session.Machine.TryFire(PurchaseTrigger.Gone); }
                    return new ResolveResult(ResolveKind.Cleared);
            }
        }
        catch (Exception) when (Stale(stamp)) { return new ResolveResult(ResolveKind.StillPending, BlockedText); }
    }

    private const string BusyProbe = "busy";

    /// <summary>La reserva de una compra que sí se aplicó, buscada por su hold entre las más recientes (E12 + E13). Null si no hay forma de saberlo: entonces solo se avisa.</summary>
    private async Task<string?> FindBookingByHoldAsync(string holdId, CancellationToken ct)
    {
        if (bookings is null) return null;
        try
        {
            var list = await bookings.ListBookingsAsync("upcoming", null, null, 5, ct).ConfigureAwait(false);
            foreach (var item in list.Items.Take(5))
                if ((await bookings.BookingDetailAsync(item.BookingId, ct).ConfigureAwait(false)).Data.Booking.HoldId == holdId) return item.BookingId;
        }
        catch (BffException) { /* sin red o servicio caído: se avisa sin detalle */ }
        return null;
    }

    /// <summary>Tras iniciar sesión: ¿la compra en curso es de ESTA cuenta? Si no, se borra todo lo de la memoria sin mostrarlo y devuelve false (la app vuelve a la búsqueda). Con la misma cuenta, se retoma.</summary>
    public bool ResumeAllowedFor(string? sub)
    {
        if (!session.Active) return false;
        if (session.OwnerSub is null && sub is not null) { session.OwnerSub = sub; return true; } // la oferta se eligió SIN sesión: aún no hay datos de nadie, la hereda quien inicia sesión
        if (session.OwnerSub is not null && session.OwnerSub == sub) return true;
        DiscardLocal();
        return false;
    }

    /// <summary>
    /// Borra la compra en curso de la MEMORIA (cierre de sesión, otra cuenta, o terminada). No libera la retención (otra cuenta no podría) y NO borra la intención de E11 sin resolver:
    /// es de su cuenta, no tiene datos personales y se resolverá con E09 cuando esa cuenta vuelva.
    /// </summary>
    public void DiscardLocal()
    {
        var owner = session.OwnerSub;
        session.SetHold(null, null); session.Reset(); session.AwaitingLogin = false;
        if (owner is not null) intents.Close("hold", owner);
    }

    // ---- Mapas de asientos (E04, lectura) ----
    public Task<SeatMapsResponse> SeatMapsAsync(IProgress<LoadStage>? progress = null, CancellationToken ct = default)
    {
        var offer = session.Offer ?? throw new InvalidOperationException("No hay una compra en curso.");
        var ids = session.Segments.Select(s => s.SegmentId).ToList();
        return GuardedAsync(token => runner.RunAsync(t => bff.SeatMapsAsync(offer.OfferId, ids, t), progress, token), ct);
    }

    // ---- Retención (E08) ----
    public HoldRequest BuildHoldRequest()
    {
        var offer = session.Offer ?? throw new InvalidOperationException("No hay una compra en curso.");
        var selections = offer.Itineraries.Select(i => new HoldSelection(i.ItineraryId, session.Selections[i.ItineraryId].CabinClass, session.Selections[i.ItineraryId].FareBrand)).ToList();
        var seats = session.Segments.SelectMany(segment => (session.Seats[segment.SegmentId]).Take(session.SeatedCount).Where(s => !string.IsNullOrEmpty(s)).Select(s => new SeatAssignment(segment.SegmentId, s!))).ToList();
        return new HoldRequest(offer.OfferId, selections, session.Counts, seats.Count == 0 ? null : seats);
    }

    public static string Signature(object request) => JsonSerializer.Serialize(request, request.GetType(), BffClient.Json);

    /// <summary>Retiene la selección. Si ya hay una retención para ESTA selección, la devuelve; si la selección cambió, libera la anterior y retiene de nuevo. Con una compra sin resolver no retiene nada.</summary>
    public async Task<HoldResponse> HoldAsync(CancellationToken ct = default)
    {
        EnsureOwner();
        if (session.Machine.Unresolved || (rules.GateUnresolved && intents.PendingBooking(Sub) is not null)) throw new PurchaseBlockedException(BlockedText);
        var request = BuildHoldRequest();
        var signature = Signature(request);
        if (session.Hold is not null && session.HoldSignature == signature) return session.Hold;
        if (session.Hold is not null) await ReleaseAsync(ct).ConfigureAwait(false);
        var sub = Sub;
        var intent = intents.Begin("hold", signature, sub, null, session.CorrelationId);
        var stamp = Stamp();
        try
        {
            using var cts = Link(ct);
            var hold = await RunEffectAsync(() => bff.CreateHoldAsync(request, intent.IdempotencyKey, intent.CorrelationId, cts.Token), cts.Token).ConfigureAwait(false);
            ThrowIfStale(stamp);
            intents.Settle("hold", sub);
            session.Machine.Fire(PurchaseTrigger.Hold);
            session.SetHold(hold, signature);
            return hold;
        }
        catch (Exception) when (Stale(stamp)) { throw new StaleOperationException(); }
        catch (Exception ex) { intents.Settle("hold", sub, ex); throw; }
    }

    /// <summary>E09 de la retención en curso. Si el servidor dice que ya no está vigente y NO hay compra sin resolver, la máquina pasa a «vencida»: no se podrá pagar.</summary>
    public async Task<HoldStatusResponse> HoldStatusAsync(CancellationToken ct = default)
    {
        EnsureOwner();
        var hold = session.Hold ?? throw new InvalidOperationException("No hay una retención.");
        HoldStatusResponse status;
        try { status = await GuardedAsync(token => bff.GetHoldAsync(hold.HoldId, CorrelationOrNew(), token), ct).ConfigureAwait(false); }
        catch (BffException ex) when (ex.Category == "GONE" || ex.Code == "HOLD_EXPIRED") { HoldIsGone(hold.HoldId); throw; }
        if (status.Status != "HELD" && status.Status != "CONSUMED") HoldIsGone(hold.HoldId);
        return status;
    }

    /// <summary>
    /// El servidor dijo que la retención ya no existe (vencida o liberada) y no se convirtió en reserva. Sin compra sin resolver: la compra pasa a «vencida» (no se podrá pagar).
    /// Con una compra sin resolver ESA respuesta la resuelve: no se aplicó y ya no se puede aplicar, así que la intención se cierra y no se vuelve a enviar E11 (invariante 5).
    /// </summary>
    private void HoldIsGone(string holdId)
    {
        goneHolds.Add(holdId); // aunque haya una compra en vuelo: ninguna reintento de E11 de ESTE hold puede salir ya (MOVIL #13, H1)
        var machine = session.Machine;
        if (machine.TryFire(PurchaseTrigger.Expire)) return;
        if (machine.State == PurchaseState.Unconfirmed && inFlight == 0 && session.Frozen?.HoldId == holdId)
        {
            intents.Close("booking", Sub); session.Frozen = null;
            machine.TryFire(PurchaseTrigger.Gone);
        }
    }

    /// <summary>Libera la retención (E10). Si ya venció o ya se liberó, da igual. Con una compra sin resolver NO hace nada: esa retención es la de la compra pendiente.</summary>
    public async Task ReleaseAsync(CancellationToken ct = default)
    {
        EnsureOwner();
        if (session.Machine.Unresolved) return;
        var hold = session.Hold;
        session.SetHold(null, null);
        intents.Close("hold", Sub);
        session.Machine.TryFire(PurchaseTrigger.Reselect);
        if (hold is null) return;
        try { await bff.ReleaseHoldAsync(hold.HoldId, null, ct).ConfigureAwait(false); }
        catch (BffException) { /* vencida, consumida o sin red: no hay nada más que hacer */ }
    }

    /// <summary>Tras una compra terminada: limpia la retención y la intención de retener SIN pedir la liberación (la retención ya se consumió).</summary>
    public Task ReleaseLocalAsync() { session.SetHold(null, null); intents.Close("hold", Sub); return Task.CompletedTask; }

    // ---- Pasajeros (E24) ----
    public static string NormalizeName(string value) => string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    public static string NormalizeDocument(string value) => new string(value.Where(c => !char.IsWhiteSpace(c) && c != '-').ToArray()).ToUpperInvariant();
    /// <summary>E.164: «+» + prefijo del país + número nacional sin separadores ni 0 troncal. Vacío si falta el número; el BFF (E24) y el servidor validan el formato.</summary>
    public static string ComposePhone(string countryCode, string national)
    {
        var digits = new string(national.Where(char.IsAsciiDigit).ToArray()).TrimStart('0');
        var country = Countries.ByCode(countryCode);
        return country is null || digits.Length == 0 ? "" : $"+{country.Dial}{digits}";
    }

    private IReadOnlyList<SeatAssignment>? SeatsOf(int seatPosition)
    {
        if (seatPosition < 0) return null;
        var list = session.Segments.Select(s => (s.SegmentId, Seat: session.Seats[s.SegmentId].ElementAtOrDefault(seatPosition))).Where(x => !string.IsNullOrEmpty(x.Seat)).Select(x => new SeatAssignment(x.SegmentId, x.Seat!)).ToList();
        return list.Count == 0 ? null : list;
    }

    /// <summary>Los pasajeros de <c>createBooking</c> con lo normalizado (lo mismo que se validó). Los asientos se reparten en el MISMO orden en que la retención los reservó.</summary>
    public IReadOnlyList<BookingPassengerInput> BuildPassengers()
    {
        var position = 0;
        return session.Drafts.Select(d =>
        {
            var seatPosition = PassengerTypes.NeedsSeat(d.PassengerType) ? position++ : -1;
            return new BookingPassengerInput(d.PassengerId, d.PassengerType, NormalizeName(d.FirstName), NormalizeName(d.LastName), d.DocumentType, NormalizeDocument(d.DocumentNumber), d.Nationality, d.BirthDate, d.Gender,
                new PassengerContactInput(d.Email.Trim(), ComposePhone(d.PhoneCountry, d.PhoneNational)),
                d.PassengerType == PassengerTypes.Infant && d.AssociatedAdultId.Length > 0 ? d.AssociatedAdultId : null,
                d.DocumentExpiryDate.Length > 0 ? d.DocumentExpiryDate : null, SeatsOf(seatPosition));
        }).ToList();
    }

    /// <summary>La sesión no sirvió ni tras renovar: pide iniciar sesión y, al volver, retoma la compra en <paramref name="resumeRoute"/> con los datos que ya había (siguen en memoria).</summary>
    public async Task RequireLoginAsync(INavigator nav, string resumeRoute)
    {
        if (Session.AwaitingLogin) return; // ya se está llevando al usuario a iniciar sesión
        Session.AwaitingLogin = true; Session.ResumeRoute = resumeRoute;
        await nav.GoToAsync(Routes.Login).ConfigureAwait(true);
    }

    /// <summary>¿Se pueden editar los pasajeros? No, si E11 ya se envió y está sin resolver: la intención es inmutable.</summary>
    public bool CanEditPassengers => !rules.FrozenIntent || session.Machine.Can(PurchaseTrigger.Edit);

    /// <summary>El usuario cambió un dato del pasajero: la compra vuelve a «retenida» (hay que validar de nuevo).</summary>
    public void NotifyEdited() => session.Machine.TryFire(PurchaseTrigger.Edit);

    /// <summary>E24 (lectura): las mismas reglas de pasajeros que la web y el servidor. Devuelve los campos con error (vacío = todo bien).</summary>
    public async Task<IReadOnlyList<FieldError>> ValidatePassengersAsync(CancellationToken ct = default)
    {
        EnsureOwner();
        var inputs = BuildPassengers().Select(p => new PassengerInput(p.PassengerId, p.PassengerType, p.BirthDate, p.AssociatedAdultId, p.FirstName, p.LastName, p.DocumentNumber, p.Nationality, p.DocumentExpiryDate, p.Gender, p.Contact, null)).ToList();
        var response = await GuardedAsync(token => runner.RunAsync(t => bff.ValidatePassengersAsync(new ValidatePassengersRequest(inputs, session.Counts), t), null, token), ct).ConfigureAwait(false);
        if (response.Valid) session.Machine.TryFire(PurchaseTrigger.Validated);
        return response.Valid ? [] : response.Fields;
    }

    // ---- Compra (E11) ----
    public CreateBookingRequest BuildBooking(string? scenario = null)
    {
        var hold = session.Hold ?? throw new InvalidOperationException("No hay una retención.");
        return new CreateBookingRequest(hold.HoldId, BuildPassengers(), scenario);
    }

    /// <summary>La petición que se envía: la CONGELADA si E11 ya salió una vez (la intención es inmutable), si no la construida con los borradores.</summary>
    private CreateBookingRequest RequestToSend(string? scenario) => rules.FrozenIntent && session.Frozen is { } frozen ? frozen : BuildBooking(scenario);

    /// <summary>¿Hay una compra de este hold cuyo resultado se desconoce? (la intención sigue guardada): el pago queda deshabilitado y solo se puede verificar.</summary>
    public bool HasPendingPurchase => session.Hold is { } hold && intents.HasPending("booking", Sub, hold.HoldId);

    private Intent BookingIntent(CreateBookingRequest request) => intents.Begin("booking", Signature(request), Sub, request.HoldId, session.CorrelationId);

    /// <summary>Si quedó «enviando» sin nada en vuelo (la respuesta se descartó por otra época, o se volvió a abrir la pantalla), el resultado es desconocido: «no confirmada».</summary>
    private void Reconcile() { if (inFlight == 0 && session.Machine.State == PurchaseState.Sending) session.Machine.TryFire(PurchaseTrigger.Uncertain); }

    private bool MayPay() => session.Hold is not null && session.Machine.Can(PurchaseTrigger.Send) && inFlight == 0
        && (user is null || (user.Sub is { } current && (session.OwnerSub is null || current == session.OwnerSub))); // sin sesión, o de otra cuenta: no se paga

    public async Task<BuyResult> BuyAsync(string? scenario = null, CancellationToken ct = default)
    {
        EnsureOwner();
        Reconcile();
        if (!MayPay()) return new BuyResult(BuyKind.NotAllowed);
        var stamp = Stamp(); var owner = Sub;
        inFlight++;
        try
        {
            using var cts = Link(ct);
            return await BuyCoreAsync(scenario, stamp, owner, cts.Token).ConfigureAwait(false);
        }
        catch (Exception) when (Stale(stamp)) { return new BuyResult(BuyKind.Discarded); }
        finally { inFlight--; }
    }

    private async Task<BuyResult> BuyCoreAsync(string? scenario, int stamp, string owner, CancellationToken ct)
    {
        var request = RequestToSend(scenario);
        var intent = BookingIntent(request);       // se guarda ANTES de enviar
        if (rules.FrozenIntent) session.Frozen ??= request;
        session.Machine.Fire(PurchaseTrigger.Send);
        BffException failure;
        try
        {
            var response = await RunEffectAsync(() => bff.CreateBookingAsync(request, intent.IdempotencyKey, intent.CorrelationId, ct), ct, () => goneHolds.Contains(request.HoldId)).ConfigureAwait(false);
            return Conclude(new BuyResult(response.Outcome == "COMPLETED" ? BuyKind.Completed : BuyKind.Pending, response), stamp, owner);
        }
        catch (Writes.WriteAbortedException)
        {
            // E09 confirmó que la retención ya no existe MIENTRAS E11 esperaba a que el servicio despertara: E11 nunca llegó al servidor, así que no se aplicó ni se puede aplicar. No se envía más.
            return Conclude(new BuyResult(BuyKind.HoldLost), stamp, owner);
        }
        catch (BffException ex) { failure = ex; }
        ThrowIfStale(stamp);

        if (failure.Code == "IDEMPOTENCY_KEY_REUSED")
        {
            // CON Retry-After: «en curso» → esperar y CONSULTAR E09 (nunca reenviar E11 a ciegas). SIN él: «no confirmada»: se conserva la intención y su clave, el pago queda deshabilitado
            // y solo «Verificar mi compra» puede avanzar (una clave nueva podría duplicar la compra).
            if (failure.RetryAfterSeconds is null) return Conclude(new BuyResult(BuyKind.Unconfirmed, Error: failure), stamp, owner);
            return Conclude(await WaitWhileInProgressAsync(request, intent, failure, ct).ConfigureAwait(false), stamp, owner);
        }
        if (!PurchaseIntents.IsUncertain(failure))
        {
            // Rechazo definitivo (no se aplicó): la intención se cierra; el estado vuelve a «pasajeros» (o a «vencida» si la retención ya no existe).
            intents.Close("booking", owner); session.Frozen = null;
            session.Machine.TryFire(PurchaseProblem.LostSelectionCodes.Contains(failure.Code) || failure.Category == "GONE" ? PurchaseTrigger.Gone : PurchaseTrigger.Rejected);
            throw failure;
        }
        return Conclude(await CheckAsync(request, intent, failure, ct).ConfigureAwait(false), stamp, owner);
    }

    /// <summary>
    /// «Verificar mi compra»: consulta E09 (nunca E11 a ciegas) sobre el hold ORIGINAL y con la petición y la clave ORIGINALES. CONSUMED = se aplicó → pide la reserva original con LA MISMA clave;
    /// HELD = no se aplicó y la retención sigue viva → «Reintentar» con la misma clave; vencida = hay que elegir de nuevo; si E09 falla, sigue «no confirmada».
    /// </summary>
    public async Task<BuyResult> VerifyPurchaseAsync(string? scenario = null, CancellationToken ct = default)
    {
        EnsureOwner();
        Reconcile();
        if (session.Hold is null || !session.Machine.Unresolved || inFlight > 0) return new BuyResult(BuyKind.NotAllowed);
        var stamp = Stamp(); var owner = Sub;
        inFlight++;
        try
        {
            using var cts = Link(ct);
            var request = RequestToSend(scenario);
            return Conclude(await CheckAsync(request, BookingIntent(request), null, cts.Token).ConfigureAwait(false), stamp, owner);
        }
        catch (Exception) when (Stale(stamp)) { return new BuyResult(BuyKind.Discarded); }
        finally { inFlight--; }
    }

    /// <summary>Aplica el resultado definitivo a la intención, la sesión y la máquina (solo si la época sigue siendo la de la operación).</summary>
    private BuyResult Conclude(BuyResult result, int stamp, string owner)
    {
        ThrowIfStale(stamp);
        var machine = session.Machine;
        switch (result.Kind)
        {
            case BuyKind.Completed:
            case BuyKind.Pending:
                intents.Close("booking", owner); busyHold = null;
                session.Complete(result.Booking!, owner);
                session.Frozen = null; session.SetHold(null, null);
                machine.TryFire(PurchaseTrigger.Applied);
                break;
            case BuyKind.HoldLost:
                intents.Close("booking", owner); session.Frozen = null; busyHold = null;
                machine.TryFire(PurchaseTrigger.Gone);
                break;
            case BuyKind.NotApplied:
            case BuyKind.StillProcessing:
            case BuyKind.Unconfirmed:
                machine.TryFire(PurchaseTrigger.Uncertain); // desde «enviando» pasa a «no confirmada»; desde «no confirmada» se queda
                break;
        }
        return result;
    }

    private async Task<BuyResult> WaitWhileInProgressAsync(CreateBookingRequest request, Intent intent, BffException first, CancellationToken ct)
    {
        BuyResult? replayed = null;
        // El motor espera y CONSULTA E09 entre esperas (nunca reenvía E11 a ciegas); con la retención CONSUMIDA pide la reserva original con LA MISMA clave.
        var finding = await Writes.WriteEngine.WaitAndCheckAsync(time, first, InProgressAttempts, MaxInProgressWaitSeconds, async c =>
        {
            HoldStatusResponse status;
            try { status = await bff.GetHoldAsync(request.HoldId, intent.CorrelationId, c).ConfigureAwait(false); }
            catch (BffException) { return Writes.Finding.Unknown; }
            switch (status.Status)
            {
                case "HELD": return Writes.Finding.Processing; // el servidor aún la está procesando
                case "CONSUMED":
                    replayed = await ReplayAsync(request, intent, c).ConfigureAwait(false);
                    return replayed is not null ? Writes.Finding.Applied : Writes.Finding.Processing;
                default: return Writes.Finding.Gone;
            }
        }, ct).ConfigureAwait(false);
        switch (finding)
        {
            case Writes.Finding.Applied: return replayed!;
            case Writes.Finding.Gone: return new BuyResult(BuyKind.HoldLost, Error: first);
            case Writes.Finding.Unknown: return new BuyResult(BuyKind.Unconfirmed, Error: first);
        }
        // Agotada la espera: el servidor SIGUE procesando la original. Se recuerda (también tras reiniciar) para que «Verificar» no diga «no se realizó» ni habilite pagar.
        intents.SetProbe("booking", Sub, BusyProbe); busyHold = request.HoldId;
        return new BuyResult(BuyKind.StillProcessing, Error: first);
    }

    private string? busyHold;

    /// <summary>La retención ya se consumió (la compra se aplicó): la MISMA clave devuelve la reserva original sin duplicar. Null = el servidor aún la termina (409 con Retry-After).</summary>
    private async Task<BuyResult?> ReplayAsync(CreateBookingRequest request, Intent intent, CancellationToken ct)
    {
        try
        {
            var response = await bff.CreateBookingAsync(request, intent.IdempotencyKey, intent.CorrelationId, ct).ConfigureAwait(false);
            return new BuyResult(response.Outcome == "COMPLETED" ? BuyKind.Completed : BuyKind.Pending, response);
        }
        catch (BffException ex) when (ex.Code == "IDEMPOTENCY_KEY_REUSED" && ex.RetryAfterSeconds is not null) { return null; }
        catch (BffException ex) { return new BuyResult(BuyKind.Unconfirmed, Error: ex); }
    }

    /// <summary>Compra sin respuesta (§2.9): se consulta la retención (E09) ANTES de ofrecer reintentar.</summary>
    private async Task<BuyResult> CheckAsync(CreateBookingRequest request, Intent intent, BffException? cause, CancellationToken ct)
    {
        HoldStatusResponse status;
        try { status = await bff.GetHoldAsync(request.HoldId, intent.CorrelationId, ct).ConfigureAwait(false); }
        catch (BffException) { return new BuyResult(BuyKind.Unconfirmed, Error: cause); }
        switch (status.Status)
        {
            case "HELD": return busyHold == request.HoldId || intents.PendingBooking(Sub)?.Probe == BusyProbe ? new BuyResult(BuyKind.StillProcessing, Error: cause) : new BuyResult(BuyKind.NotApplied, Error: cause);
            case "CONSUMED": return await ReplayAsync(request, intent, ct).ConfigureAwait(false) ?? new BuyResult(BuyKind.Unconfirmed, Error: cause);
            default: return new BuyResult(BuyKind.HoldLost, Error: cause);
        }
    }

    // ---- Apoyo ----
    private string CorrelationOrNew() => Guid.NewGuid().ToString();

    private Task<T> RunEffectAsync<T>(Func<Task<T>> operation, CancellationToken ct, Func<bool>? mustStop = null) => Writes.WriteEngine.SendAsync(time, operation, ct, mustStop);
}
