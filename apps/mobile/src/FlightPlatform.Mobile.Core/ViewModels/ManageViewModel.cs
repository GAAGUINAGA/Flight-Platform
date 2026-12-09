using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>El estado de UNA operación de postventa en pantalla: ocupada, mensaje y, si no se supo el resultado, «Verificar» (nunca «volver a pagar»).</summary>
public sealed partial class EffectPanel : ObservableObject
{
    [ObservableProperty] private bool busy;
    [ObservableProperty] private string? message;
    [ObservableProperty] private bool isError;
    /// <summary>No se supo si se aplicó: solo se ofrece verificar (o reintentar EXACTAMENTE lo mismo).</summary>
    [ObservableProperty] private bool unconfirmed;
    /// <summary>La verificación dijo «no se realizó»: se ofrece reintentar lo mismo o descartarlo.</summary>
    [ObservableProperty] private bool notApplied;
    public bool HasMessage => !string.IsNullOrEmpty(Message);
    public bool CanVerify => Unconfirmed && !Busy;
    public bool CanAct => !Busy && !Unconfirmed || NotApplied && !Busy;
    partial void OnMessageChanged(string? value) => OnPropertyChanged(nameof(HasMessage));
    partial void OnBusyChanged(bool value) { OnPropertyChanged(nameof(CanVerify)); OnPropertyChanged(nameof(CanAct)); }
    partial void OnUnconfirmedChanged(bool value) { OnPropertyChanged(nameof(CanVerify)); OnPropertyChanged(nameof(CanAct)); }
    partial void OnNotAppliedChanged(bool value) => OnPropertyChanged(nameof(CanAct));

    public void Set(string? message, bool error = false) { Message = message; IsError = error; }
    public void Clear() { Message = null; IsError = false; Unconfirmed = false; NotApplied = false; }

    /// <summary>Aplica el resultado de una operación y devuelve si hay que recargar la reserva (porque cambió).</summary>
    public bool Apply(EffectResult result, string done, string pending)
    {
        NotApplied = false;
        switch (result.Kind)
        {
            case EffectKind.Completed: Unconfirmed = false; Set(result.Message ?? done); return true;
            case EffectKind.Pending: Unconfirmed = true; Set(pending); return true; // el servidor la sigue procesando: queda sin resolver y se ofrece «Verificar»
            case EffectKind.Rejected: Unconfirmed = false; Set(result.Message ?? result.Error?.Message, true); return false;
            case EffectKind.QuoteExpired: Unconfirmed = false; Set(AfterSalesService.QuoteExpiredText, true); return false;
            case EffectKind.Unconfirmed:
                Unconfirmed = true;
                Set(result.Message ?? "No pudimos confirmar si se realizó. No lo repitas: toca «Verificar» en unos segundos.", true); return false;
            case EffectKind.StillProcessing: Unconfirmed = true; Set(AfterSalesService.StillProcessingText, true); return false;
            case EffectKind.NotApplied: Unconfirmed = true; NotApplied = true; Set(AfterSalesService.NotAppliedText, true); return false;
            case EffectKind.PassRetired: Unconfirmed = false; Set(result.Message ?? AfterSalesService.PassRetiredText, true); return false;
            case EffectKind.NotAllowed: Set(result.Message ?? "Ahora no se puede enviar. Verifica la operación anterior.", true); return false;
            default: return false; // Discarded: era de otra sesión, no se toca nada
        }
    }
}

public sealed partial class BaggageRow(BaggageOption option, string passenger, string itinerary) : ObservableObject
{
    public BaggageOption Option { get; } = option;
    public string Passenger { get; } = passenger;
    public string Itinerary { get; } = itinerary;
    public string Price => TripFormat.Money(Option.Price);
    public int Remaining => Math.Max(0, Math.Min(3, Option.MaxAllowed - Option.AlreadyPurchased));
    public string Summary => $"Ya tienes {Option.AlreadyPurchased} de {Option.MaxAllowed}";
    [ObservableProperty] private int quantity = 1;
    public bool CanBuy => Remaining > 0;
    [RelayCommand] private void More() { if (Quantity < Remaining) Quantity++; }
    [RelayCommand] private void Fewer() { if (Quantity > 1) Quantity--; }
}

public sealed partial class SeatChoiceRow(string passengerId, string segmentId, string label, string current) : ObservableObject
{
    private static readonly System.Text.RegularExpressions.Regex SeatPattern = new("^[0-9]{1,2}[A-K]$", System.Text.RegularExpressions.RegexOptions.Compiled);
    public string PassengerId { get; } = passengerId; public string SegmentId { get; } = segmentId; public string Label { get; } = label; public string Current { get; } = current;
    /// <summary>El asiento nuevo, escrito (p. ej. 12B): el Gateway no publica el mapa de una reserva, solo el de una oferta; el servidor valida que esté libre y en la misma cabina.</summary>
    [ObservableProperty] private string selected = "";
    public bool IsValid => SeatPattern.IsMatch(Selected);
    public bool Changed => IsValid && Selected != Current;
    partial void OnSelectedChanged(string value)
    {
        var f = new string(value.Where(char.IsAsciiLetterOrDigit).Take(3).ToArray()).ToUpperInvariant();
        if (f != value) { Selected = f; return; }
        OnPropertyChanged(nameof(IsValid)); OnPropertyChanged(nameof(Changed));
    }
}

public sealed partial class DateRow(string itineraryId, string label, string current) : ObservableObject
{
    public string ItineraryId { get; } = itineraryId; public string Label { get; } = label; public string Current { get; } = current;
    [ObservableProperty] private string newDate = "";
    partial void OnNewDateChanged(string value) { var f = DateInput.Format(value); if (f != value) NewDate = f; }
}

public sealed record OfferLine(DateChangeOffer Offer, string Segments, string Expires, string Difference, string Total, bool HasPayment);

/// <summary>
/// Gestionar la reserva (E14–E20): equipaje, asientos, cambio de fecha y cancelación. Solo se muestra lo que el servidor ofrece (<c>availableActions</c>); las cotizaciones SIEMPRE son del servidor y
/// una vencida obliga a cotizar de nuevo. Cada escritura usa el patrón de la compra (<see cref="AfterSalesService"/>): clave persistente, época, verificar antes de reintentar.
/// </summary>
public sealed partial class ManageViewModel(IAfterSalesClient api, AfterSalesService service, SessionReads reads, INavigator nav, TimeProvider time) : Loadable(reads)
{
    public string BookingId { get; private set; } = "";
    public EffectPanel BaggagePanel { get; } = new(); public EffectPanel SeatsPanel { get; } = new(); public EffectPanel DatePanel { get; } = new(); public EffectPanel CancelPanel { get; } = new();
    public ObservableCollection<BaggageRow> Baggage { get; } = []; public ObservableCollection<SeatChoiceRow> Seats { get; } = []; public ObservableCollection<DateRow> Dates { get; } = [];
    public ObservableCollection<OfferLine> Offers { get; } = [];
    [ObservableProperty] private string pnr = "";
    [ObservableProperty] private bool canAddBaggage; [ObservableProperty] private bool canChangeSeats; [ObservableProperty] private bool canChangeDate; [ObservableProperty] private bool canCancel;
    [ObservableProperty] private bool hasBooking;
    [ObservableProperty] private CancellationQuote? cancelQuote;
    [ObservableProperty] private string cancelReason = "";
    public bool NothingToManage => HasBooking && !CanAddBaggage && !CanChangeSeats && !CanChangeDate && !CanCancel;
    partial void OnHasBookingChanged(bool value) => OnPropertyChanged(nameof(NothingToManage));
    partial void OnCanAddBaggageChanged(bool value) => OnPropertyChanged(nameof(NothingToManage));
    partial void OnCanChangeSeatsChanged(bool value) => OnPropertyChanged(nameof(NothingToManage));
    partial void OnCanChangeDateChanged(bool value) => OnPropertyChanged(nameof(NothingToManage));
    partial void OnCanCancelChanged(bool value) => OnPropertyChanged(nameof(NothingToManage));
    public bool HasCancelQuote => CancelQuote is not null;
    public string CancelQuoteText => CancelQuote is null ? "" : CancelQuote.IsRefundable
        ? $"Reembolso: {TripFormat.Amount(CancelQuote.RefundAmount, CancelQuote.Currency)} · Penalidad: {TripFormat.Amount(CancelQuote.PenaltyAmount, CancelQuote.Currency)}" : $"Esta tarifa no es reembolsable. Penalidad: {TripFormat.Amount(CancelQuote.PenaltyAmount, CancelQuote.Currency)}";
    public string CancelQuoteExpires => CancelQuote is null ? "" : $"Cotización válida hasta {TripFormat.Moment(CancelQuote.ExpiresAt)}";
    partial void OnCancelQuoteChanged(CancellationQuote? value) { OnPropertyChanged(nameof(HasCancelQuote)); OnPropertyChanged(nameof(CancelQuoteText)); OnPropertyChanged(nameof(CancelQuoteExpires)); }
    public bool HasOffers => Offers.Count > 0;
    /// <summary>El plan (sección a mostrar) que pidió quien abrió la pantalla: equipaje, asientos, fecha o cancelación.</summary>
    [ObservableProperty] private string? section;

    private BookingDetail? booking;

    public override void Reset()
    {
        Baggage.Clear(); Seats.Clear(); Dates.Clear(); Offers.Clear(); CancelQuote = null; CancelReason = ""; HasBooking = false; Pnr = "";
        CanAddBaggage = CanChangeSeats = CanChangeDate = CanCancel = false; foreach (var p in new[] { BaggagePanel, SeatsPanel, DatePanel, CancelPanel }) p.Clear(); ErrorMessage = null; Notice = null;
        OnPropertyChanged(nameof(HasOffers));
    }

    public async Task LoadAsync(string bookingId, string? openSection = null)
    {
        BookingId = bookingId; Section = openSection; Reset();
        var detail = await LoadAsync(ct => api.BookingDetailAsync(bookingId, ct)).ConfigureAwait(true);
        if (detail is null) return;
        booking = detail.Data.Booking; Pnr = booking.Pnr; HasBooking = true;
        CanAddBaggage = booking.Offers(BookingActions.AddBaggage); CanChangeSeats = booking.Offers(BookingActions.ChangeSeats); CanChangeDate = booking.Offers(BookingActions.ChangeDate); CanCancel = booking.Offers(BookingActions.Cancel);
        var name = booking.Passengers.ToDictionary(p => p.PassengerId, p => $"{p.FirstName} {p.LastName}");
        foreach (var (kind, panel) in new[] { (AfterSalesKind.Baggage, BaggagePanel), (AfterSalesKind.Seats, SeatsPanel), (AfterSalesKind.DateChange, DatePanel), (AfterSalesKind.Cancel, CancelPanel) })
            if (service.HasUnconfirmed(kind, bookingId)) { panel.Unconfirmed = true; panel.Set(AfterSalesService.BlockedText, true); } // se retoma tras reiniciar la app
        if (CanAddBaggage) await LoadBaggageAsync(name).ConfigureAwait(true);
        if (CanChangeSeats) LoadSeats(name);
        if (CanChangeDate) foreach (var it in booking.Itineraries) Dates.Add(new DateRow(it.ItineraryId, it.Segments.Count == 0 ? "Itinerario" : $"{TripFormat.SegmentRoute(it.Segments[0])} · {TripFormat.Date(it.Segments[0].Departure.At.ToString("yyyy-MM-dd"))}", it.Segments.Count == 0 ? "" : it.Segments[0].Departure.At.ToString("yyyy-MM-dd")));
    }

    private async Task LoadBaggageAsync(Dictionary<string, string> name)
    {
        var options = await LoadPartAsync(ct => api.BaggageOptionsAsync(BookingId, ct), "equipaje").ConfigureAwait(true);
        if (options is null) return;
        foreach (var o in options.Options) Baggage.Add(new BaggageRow(o, name.GetValueOrDefault(o.PassengerId, o.PassengerId), booking!.Itineraries.FirstOrDefault(i => i.ItineraryId == o.ItineraryId)?.Segments.FirstOrDefault() is { } s ? TripFormat.SegmentRoute(s) : o.ItineraryId));
    }

    private void LoadSeats(Dictionary<string, string> name)
    {
        foreach (var segment in booking!.Itineraries.SelectMany(i => i.Segments))
            foreach (var p in booking.Passengers.Where(p => p.PassengerType != PassengerTypes.Infant))
                Seats.Add(new SeatChoiceRow(p.PassengerId, segment.SegmentId, $"{name[p.PassengerId]} · {TripFormat.SegmentRoute(segment)}", p.AssignedSeats.FirstOrDefault(a => a.SegmentId == segment.SegmentId)?.SeatNumber ?? ""));
    }

    /// <summary>Una parte opcional (equipaje, asientos): si falla, el resto de la pantalla sigue y se avisa.</summary>
    private async Task<T?> LoadPartAsync<T>(Func<CancellationToken, Task<T>> operation, string part) where T : class
    {
        try { return await Reads.RunAsync(operation).ConfigureAwait(true); }
        catch (StaleOperationException) { return null; }
        catch (BffException ex) when (!ex.IsUnauthenticated) { Notice = $"No pudimos cargar las opciones de {part}. Vuelve a abrir la pantalla para intentarlo de nuevo."; return null; }
    }

    private async Task AfterChangeAsync(bool reload) { if (reload) await LoadAsync(BookingId, Section).ConfigureAwait(true); }

    // ---- Equipaje (E15) ----
    [RelayCommand]
    private async Task BuyBaggageAsync(BaggageRow row)
    {
        if (BaggagePanel.Busy || !row.CanBuy) return;
        BaggagePanel.Busy = true; BaggagePanel.Set(null);
        try
        {
            var result = await service.AddBaggageAsync(BookingId, new AddBaggageRequest(row.Option.PassengerId, row.Option.ItineraryId, row.Quantity), row.Option.AlreadyPurchased).ConfigureAwait(true);
            var reload = BaggagePanel.Apply(result, "Equipaje agregado.", "Tu equipaje se está procesando.");
            BaggagePanel.Busy = false; await AfterChangeAsync(reload).ConfigureAwait(true);
            if (reload) BaggagePanel.Set(result.Kind == EffectKind.Pending ? "Tu equipaje se está procesando." : "Equipaje agregado.");
        }
        finally { BaggagePanel.Busy = false; }
    }

    // ---- Asientos (E16) ----
    [RelayCommand]
    private async Task ChangeSeatsAsync()
    {
        if (SeatsPanel.Busy) return;
        if (Seats.Any(s => s.Selected.Length > 0 && !s.IsValid)) { SeatsPanel.Set("Escribe el asiento como fila y letra, por ejemplo 12B.", true); return; }
        var changes = Seats.Where(s => s.Changed).Select(s => new SeatChange(s.PassengerId, s.SegmentId, s.Selected!)).ToList();
        if (changes.Count == 0) { SeatsPanel.Set("Elige un asiento nuevo para cambiarlo.", true); return; }
        SeatsPanel.Busy = true; SeatsPanel.Set(null);
        try
        {
            var result = await service.ChangeSeatsAsync(BookingId, new ChangeSeatsRequest(changes)).ConfigureAwait(true);
            var reload = SeatsPanel.Apply(result, "Asientos cambiados.", "Tu cambio se está procesando.");
            SeatsPanel.Busy = false; await AfterChangeAsync(reload).ConfigureAwait(true);
            if (reload) SeatsPanel.Set("Asientos cambiados.");
        }
        finally { SeatsPanel.Busy = false; }
    }

    // ---- Cambio de fecha (E17, E18) ----
    [RelayCommand]
    private async Task QuoteDateAsync()
    {
        if (DatePanel.Busy) return;
        var rows = Dates.Where(d => d.NewDate.Length > 0).ToList();
        if (rows.Count == 0 || rows.Any(r => !DateInput.TryParse(r.NewDate, out _))) { DatePanel.Set("Escribe la nueva fecha como AAAA-MM-DD.", true); return; }
        if (rows.Any(r => DateInput.TryParse(r.NewDate, out var d) && d < DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime.AddDays(-1)))) { DatePanel.Set("La nueva fecha no puede ser pasada.", true); return; }
        DatePanel.Busy = true; DatePanel.Set(null); Offers.Clear(); OnPropertyChanged(nameof(HasOffers));
        try
        {
            var response = await Reads.RunAsync(ct => api.QuoteDateChangeAsync(BookingId, new DateChangeQuotesRequest(rows.Select(r => new DateChange(r.ItineraryId, r.NewDate)).ToList()), ct)).ConfigureAwait(true);
            foreach (var o in response.Offers)
                Offers.Add(new OfferLine(o, string.Join(" · ", o.Segments.Select(s => $"{s.FlightNumber} {TripFormat.SegmentRoute(s)} {TripFormat.Time(s.Departure.At)}")), $"Válida hasta {TripFormat.Moment(o.ExpiresAt)}",
                    $"Tarifa {o.PriceDifference.FareDifference} · Impuestos {o.PriceDifference.TaxDifference} · Cargo {o.PriceDifference.ChangeFee}", o.PriceDifference.HasPayment ? $"A pagar: {o.PriceDifference.TotalToPay}" : "Sin pago adicional", o.PriceDifference.HasPayment));
            OnPropertyChanged(nameof(HasOffers));
            DatePanel.Set(Offers.Count == 0 ? "No hay opciones para esa fecha. Prueba con otra." : null, Offers.Count == 0);
        }
        catch (StaleOperationException) { }
        catch (BffException ex) { DatePanel.Set(ex.Message, true); }
        finally { DatePanel.Busy = false; }
    }

    [RelayCommand]
    private async Task ConfirmDateAsync(OfferLine line)
    {
        if (DatePanel.Busy) return;
        DatePanel.Busy = true; DatePanel.Set(null);
        try
        {
            var result = await service.ConfirmDateChangeAsync(BookingId, line.Offer).ConfigureAwait(true);
            var reload = DatePanel.Apply(result, "Fecha cambiada.", "Tu cambio de fecha se está procesando.");
            if (result.Kind == EffectKind.QuoteExpired) { Offers.Clear(); OnPropertyChanged(nameof(HasOffers)); } // jamás se confirma con una cotización vieja: hay que cotizar de nuevo
            DatePanel.Busy = false; await AfterChangeAsync(reload).ConfigureAwait(true);
            if (reload) DatePanel.Set(result.Kind == EffectKind.Pending ? "Tu cambio de fecha se está procesando." : "Fecha cambiada.");
        }
        finally { DatePanel.Busy = false; }
    }

    // ---- Cancelación (E19, E20) ----
    [RelayCommand]
    private async Task QuoteCancelAsync()
    {
        if (CancelPanel.Busy) return;
        CancelPanel.Busy = true; CancelPanel.Set(null); CancelQuote = null;
        try { CancelQuote = await Reads.RunAsync(ct => api.CancellationQuoteAsync(BookingId, ct)).ConfigureAwait(true); }
        catch (StaleOperationException) { }
        catch (BffException ex) { CancelPanel.Set(ex.Message, true); }
        finally { CancelPanel.Busy = false; }
    }

    [RelayCommand]
    private async Task ConfirmCancelAsync()
    {
        if (CancelPanel.Busy || CancelQuote is null) return;
        CancelPanel.Busy = true; CancelPanel.Set(null);
        try
        {
            var reason = CancelReason.Trim();
            var result = await service.CancelAsync(BookingId, CancelQuote, reason.Length == 0 ? "CUSTOMER_REQUEST" : "OTHER", reason.Length == 0 ? null : reason).ConfigureAwait(true);
            var reload = CancelPanel.Apply(result, "Tu reserva fue cancelada.", "Tu cancelación se está procesando.");
            if (result.Kind == EffectKind.QuoteExpired) CancelQuote = null; // hay que cotizar de nuevo
            CancelPanel.Busy = false; await AfterChangeAsync(reload).ConfigureAwait(true);
            if (reload) CancelPanel.Set(result.Kind == EffectKind.Pending ? "Tu cancelación se está procesando." : "Tu reserva fue cancelada.");
        }
        finally { CancelPanel.Busy = false; }
    }

    // ---- Verificar y descartar ----
    [RelayCommand]
    private async Task VerifyAsync(string kindName)
    {
        var (kind, panel) = Pick(kindName);
        if (panel.Busy) return;
        panel.Busy = true;
        try
        {
            var result = await service.VerifyAsync(kind, BookingId).ConfigureAwait(true);
            var reload = panel.Apply(result, "Sí se realizó.", "Se está procesando.");
            panel.Busy = false; await AfterChangeAsync(reload).ConfigureAwait(true);
            if (reload) panel.Set("Sí se realizó.");
        }
        finally { panel.Busy = false; }
    }

    [RelayCommand]
    private void Abandon(string kindName) { var (kind, panel) = Pick(kindName); service.Abandon(kind, BookingId); panel.Clear(); panel.Set("Descartado. Puedes empezar de nuevo."); }

    private (AfterSalesKind, EffectPanel) Pick(string name) => name switch
    {
        "baggage" => (AfterSalesKind.Baggage, BaggagePanel), "seats" => (AfterSalesKind.Seats, SeatsPanel), "datechange" => (AfterSalesKind.DateChange, DatePanel), _ => (AfterSalesKind.Cancel, CancelPanel)
    };

    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task BackAsync() => nav.BackAsync();
}
