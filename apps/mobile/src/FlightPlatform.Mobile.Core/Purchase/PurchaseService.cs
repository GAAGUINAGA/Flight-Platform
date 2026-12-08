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
    Unconfirmed
}

public sealed record BuyResult(BuyKind Kind, BookingResponse? Booking = null, BffException? Error = null);

/// <summary>
/// Casos de uso de la compra (§2.9): retener (E08), consultar/liberar (E09/E10), validar pasajeros (E24) y comprar (E11) con idempotencia y recuperación.
/// La app NUNCA envía importes: el precio es el que el servidor congela en la retención.
/// </summary>
public sealed class PurchaseService(IBffClient bff, PurchaseSession session, PurchaseIntents intents, ReadRunner runner, TimeProvider time, Auth.ICurrentUser? user = null)
{
    private string Sub => user?.Sub ?? session.OwnerSub ?? "";
    public static readonly TimeSpan WarmingBudget = TimeSpan.FromSeconds(90);
    public static readonly TimeSpan WarmingEvery = TimeSpan.FromSeconds(5);
    public const int InProgressAttempts = 6;
    public const int MaxInProgressWaitSeconds = 30;

    public PurchaseSession Session => session;

    /// <summary>Empieza la compra de la oferta elegida. Si había una retención de otra compra, la libera (sin esperar su resultado).</summary>
    public async Task BeginAsync(Offer offer, PassengerCounts counts, CancellationToken ct = default)
    {
        if (session.Hold is not null) await ReleaseAsync(ct).ConfigureAwait(false);
        intents.Clear();
        session.Begin(offer, counts);
        session.OwnerSub = user?.Sub;
    }

    /// <summary>Tras iniciar sesión: ¿la compra en curso es de ESTA cuenta? Si no, se borra todo (borrador e intenciones) sin mostrarlo y devuelve false (la app vuelve a la búsqueda). Con la misma cuenta, se retoma.</summary>
    public bool ResumeAllowedFor(string? sub)
    {
        if (!session.Active) return false;
        if (session.OwnerSub is null && sub is not null) { session.OwnerSub = sub; return true; } // la oferta se eligió SIN sesión: aún no hay datos de nadie, la hereda quien inicia sesión
        if (session.OwnerSub is not null && session.OwnerSub == sub) return true;
        DiscardLocal();
        return false;
    }

    /// <summary>Borra la compra en curso y sus intenciones de este dispositivo (cierre de sesión, otra cuenta, o terminada). No libera la retención: otra cuenta no podría.</summary>
    public void DiscardLocal() { session.SetHold(null, null); session.Reset(); session.AwaitingLogin = false; intents.Clear(); }

    // ---- Mapas de asientos (E04, lectura) ----
    public Task<SeatMapsResponse> SeatMapsAsync(IProgress<LoadStage>? progress = null, CancellationToken ct = default)
    {
        var offer = session.Offer ?? throw new InvalidOperationException("No hay una compra en curso.");
        var ids = session.Segments.Select(s => s.SegmentId).ToList();
        return runner.RunAsync(token => bff.SeatMapsAsync(offer.OfferId, ids, token), progress, ct);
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

    /// <summary>Retiene la selección. Si ya hay una retención para ESTA selección, la devuelve; si la selección cambió, libera la anterior y retiene de nuevo.</summary>
    public async Task<HoldResponse> HoldAsync(CancellationToken ct = default)
    {
        var request = BuildHoldRequest();
        var signature = Signature(request);
        if (session.Hold is not null && session.HoldSignature == signature) return session.Hold;
        if (session.Hold is not null) await ReleaseAsync(ct).ConfigureAwait(false);
        var intent = intents.Begin("hold", signature, Sub, null, session.CorrelationId);
        try
        {
            var hold = await RunEffectAsync(() => bff.CreateHoldAsync(request, intent.IdempotencyKey, intent.CorrelationId, ct), ct).ConfigureAwait(false);
            intents.Settle("hold");
            session.SetHold(hold, signature);
            return hold;
        }
        catch (Exception ex) { intents.Settle("hold", ex); throw; }
    }

    public Task<HoldStatusResponse> HoldStatusAsync(CancellationToken ct = default)
    {
        var hold = session.Hold ?? throw new InvalidOperationException("No hay una retención.");
        return bff.GetHoldAsync(hold.HoldId, CorrelationOrNew(), ct);
    }

    /// <summary>Libera la retención (E10). Si ya venció o ya se liberó, da igual: la compra en curso se limpia de todos modos.</summary>
    public async Task ReleaseAsync(CancellationToken ct = default)
    {
        var hold = session.Hold;
        session.SetHold(null, null);
        intents.Clear();
        if (hold is null) return;
        try { await bff.ReleaseHoldAsync(hold.HoldId, null, ct).ConfigureAwait(false); }
        catch (BffException) { /* vencida, consumida o sin red: no hay nada más que hacer */ }
    }

    /// <summary>Tras una compra terminada: limpia la retención y las intenciones SIN pedir la liberación (la retención ya se consumió).</summary>
    public Task ReleaseLocalAsync() { session.SetHold(null, null); intents.Clear(); return Task.CompletedTask; }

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

    /// <summary>E24 (lectura): las mismas reglas de pasajeros que la web y el servidor. Devuelve los campos con error (vacío = todo bien).</summary>
    /// <summary>La sesión no sirvió ni tras renovar: pide iniciar sesión y, al volver, retoma la compra en <paramref name="resumeRoute"/> con los datos que ya había (siguen en memoria).</summary>
    public async Task RequireLoginAsync(INavigator nav, string resumeRoute)
    {
        if (Session.AwaitingLogin) return; // ya se está llevando al usuario a iniciar sesión
        Session.AwaitingLogin = true; Session.ResumeRoute = resumeRoute;
        await nav.GoToAsync(Routes.Login).ConfigureAwait(true);
    }

    public async Task<IReadOnlyList<FieldError>> ValidatePassengersAsync(CancellationToken ct = default)
    {
        var inputs = BuildPassengers().Select(p => new PassengerInput(p.PassengerId, p.PassengerType, p.BirthDate, p.AssociatedAdultId, p.FirstName, p.LastName, p.DocumentNumber, p.Nationality, p.DocumentExpiryDate, p.Gender, p.Contact, null)).ToList();
        var response = await runner.RunAsync(token => bff.ValidatePassengersAsync(new ValidatePassengersRequest(inputs, session.Counts), token), null, ct).ConfigureAwait(false);
        return response.Valid ? [] : response.Fields;
    }

    // ---- Compra (E11) ----
    public CreateBookingRequest BuildBooking(string? scenario = null)
    {
        var hold = session.Hold ?? throw new InvalidOperationException("No hay una retención.");
        return new CreateBookingRequest(hold.HoldId, BuildPassengers(), scenario);
    }

    /// <summary>¿Hay una compra de este hold cuyo resultado se desconoce? (la intención sigue guardada): el pago queda deshabilitado y solo se puede verificar.</summary>
    public bool HasPendingPurchase => session.Hold is { } hold && intents.HasPending("booking", Sub, hold.HoldId);

    private Intent BookingIntent(CreateBookingRequest request) => intents.Begin("booking", Signature(request), Sub, request.HoldId, session.CorrelationId);

    public async Task<BuyResult> BuyAsync(string? scenario = null, CancellationToken ct = default)
    {
        var request = BuildBooking(scenario);
        var intent = BookingIntent(request);
        BffException failure;
        try
        {
            var response = await RunEffectAsync(() => bff.CreateBookingAsync(request, intent.IdempotencyKey, intent.CorrelationId, ct), ct).ConfigureAwait(false);
            return Done(response);
        }
        catch (BffException ex) { failure = ex; }

        if (failure.Code == "IDEMPOTENCY_KEY_REUSED")
        {
            // CON Retry-After: «en curso» → esperar y CONSULTAR E09 (nunca reenviar E11 a ciegas). SIN él: «no confirmada»: se conserva la intención y su clave, el pago queda deshabilitado
            // y solo «Verificar mi compra» puede avanzar (una clave nueva podría duplicar la compra).
            if (failure.RetryAfterSeconds is null) return new BuyResult(BuyKind.Unconfirmed, Error: failure);
            return await WaitWhileInProgressAsync(request, intent, failure, ct).ConfigureAwait(false);
        }
        if (!PurchaseIntents.IsUncertain(failure)) { intents.Settle("booking", failure); throw failure; }
        return await CheckAsync(request, intent, failure, ct).ConfigureAwait(false);
    }

    /// <summary>«Verificar mi compra»: consulta E09 (nunca E11 a ciegas). CONSUMED = se aplicó → pide la reserva original con LA MISMA clave; HELD = no se aplicó y la retención sigue viva → «Reintentar» con la misma clave; vencida = hay que elegir de nuevo; si E09 falla, sigue «no confirmada».</summary>
    public Task<BuyResult> VerifyPurchaseAsync(string? scenario = null, CancellationToken ct = default)
    {
        var request = BuildBooking(scenario);
        return CheckAsync(request, BookingIntent(request), null, ct);
    }

    private BuyResult Done(BookingResponse response)
    {
        intents.Settle("booking");
        return new BuyResult(response.Outcome == "COMPLETED" ? BuyKind.Completed : BuyKind.Pending, response);
    }

    private async Task<BuyResult> WaitWhileInProgressAsync(CreateBookingRequest request, Intent intent, BffException first, CancellationToken ct)
    {
        var last = first;
        for (var attempt = 0; attempt < InProgressAttempts; attempt++)
        {
            var wait = Math.Clamp(last.RetryAfterSeconds ?? 1, 1, MaxInProgressWaitSeconds);
            await Task.Delay(TimeSpan.FromSeconds(wait), time, ct).ConfigureAwait(false);
            HoldStatusResponse status;
            try { status = await bff.GetHoldAsync(request.HoldId, intent.CorrelationId, ct).ConfigureAwait(false); }
            catch (BffException) { return new BuyResult(BuyKind.Unconfirmed, Error: last); }
            switch (status.Status)
            {
                case "HELD": continue; // el servidor aún la está procesando
                case "CONSUMED":
                    var replay = await ReplayAsync(request, intent, ct).ConfigureAwait(false);
                    if (replay is not null) return replay;
                    continue;
                default:
                    intents.Settle("booking");
                    return new BuyResult(BuyKind.HoldLost, Error: last);
            }
        }
        return new BuyResult(BuyKind.Unconfirmed, Error: last);
    }

    /// <summary>La retención ya se consumió (la compra se aplicó): la misma clave devuelve la reserva original sin duplicar. Null = el servidor aún la termina (409 con Retry-After).</summary>
    private async Task<BuyResult?> ReplayAsync(CreateBookingRequest request, Intent intent, CancellationToken ct)
    {
        try { return Done(await bff.CreateBookingAsync(request, intent.IdempotencyKey, intent.CorrelationId, ct).ConfigureAwait(false)); }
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
            case "HELD": return new BuyResult(BuyKind.NotApplied, Error: cause);
            case "CONSUMED": return await ReplayAsync(request, intent, ct).ConfigureAwait(false) ?? new BuyResult(BuyKind.Unconfirmed, Error: cause);
            default:
                intents.Settle("booking");
                return new BuyResult(BuyKind.HoldLost, Error: cause);
        }
    }

    // ---- Apoyo ----
    private string CorrelationOrNew() => Guid.NewGuid().ToString();

    /// <summary>Una operación con efectos NUNCA se reintenta sola, salvo que el BFF diga que estaba «despertando» (no llegó a enviar nada al Gateway); con la misma clave, repetirla es inocuo.</summary>
    private async Task<T> RunEffectAsync<T>(Func<Task<T>> operation, CancellationToken ct)
    {
        var started = time.GetTimestamp();
        for (var attempt = 1; ; attempt++)
        {
            try { return await operation().ConfigureAwait(false); }
            catch (BffException ex) when (ex.Warming && time.GetElapsedTime(started) + WarmingEvery <= WarmingBudget)
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Max(WarmingEvery.TotalSeconds, ex.RetryAfterSeconds ?? 0)), time, ct).ConfigureAwait(false);
            }
        }
    }
}
