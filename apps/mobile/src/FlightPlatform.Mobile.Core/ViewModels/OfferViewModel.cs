using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Una tarifa elegible de un tramo (la web: <c>.fare</c>).</summary>
public sealed partial class FareOption(string itineraryId, CabinPricing pricing, string currency) : ObservableObject
{
    public string ItineraryId { get; } = itineraryId;
    public string CabinClass { get; } = pricing.CabinClass;
    public string FareBrand { get; } = pricing.FareBrand;
    public string Title { get; } = $"{Pricing.CabinLabel(pricing.CabinClass)} · {pricing.FareBrand}";
    public string PriceText { get; } = Pricing.PriceOfType(pricing, PassengerTypes.Adult) is { } price ? $"{currency} {price} por adulto" : "Consultar precio";
    public IReadOnlyList<string> Rules { get; } =
    [
        pricing.FareRules.IsRefundable ? "Reembolsable" : "No reembolsable",
        pricing.FareRules.IsChangeable ? "Permite cambios" : "Sin cambios",
        (pricing.BaggageAllowance?.CheckedBaggageIncluded ?? 0) > 0 ? $"{pricing.BaggageAllowance!.CheckedBaggageIncluded} maleta facturada incluida" : "Sin maleta facturada incluida",
        $"{pricing.AvailableSeats} {(pricing.AvailableSeats == 1 ? "asiento disponible" : "asientos disponibles")}"
    ];
    public string RulesText => string.Join(" · ", Rules);
    [ObservableProperty] private bool isSelected;
    /// <summary>Contorno de la tarifa elegida (la web: border-color primary).</summary>
    public string AccessibleName => $"{Title}, {PriceText}";
}

public sealed record FareGroup(string ItineraryId, string Title, string Path, IReadOnlyList<FareOption> Options);

public sealed partial class SegmentTab(int index, string label) : ObservableObject
{
    public int Index { get; } = index;
    public string Label { get; } = label;
    [ObservableProperty] private bool isActive;
}

public sealed partial class PaxTab(int position, string label) : ObservableObject
{
    public int Position { get; } = position;
    public string Label { get; } = label;
    [ObservableProperty] private string seatText = "Sin asiento";
    [ObservableProperty] private bool isActive;
}

public enum SeatState { Free, Chosen, Held, Occupied }

/// <summary>Un asiento del mapa. El estado SIEMPRE se comunica por texto y símbolo, no solo por color (la web: <c>.seat</c>).</summary>
public sealed partial class SeatCell(string seatNumber, string status, IReadOnlyList<string> characteristics, bool gapAfter) : ObservableObject
{
    public string SeatNumber { get; } = seatNumber;
    public string Status { get; } = status;
    public IReadOnlyList<string> Characteristics { get; } = characteristics;
    public bool GapAfter { get; } = gapAfter;
    public bool Selectable => Status == "AVAILABLE";
    [ObservableProperty] private string? chosenBy;

    public SeatState State => ChosenBy is not null ? SeatState.Chosen : Status == "HELD" ? SeatState.Held : Selectable ? SeatState.Free : SeatState.Occupied;
    public bool IsFree => State == SeatState.Free;
    public bool IsChosen => State == SeatState.Chosen;
    public bool IsHeld => State == SeatState.Held;
    public bool IsOccupied => State == SeatState.Occupied;
    public string Symbol => State switch { SeatState.Chosen => "✓", SeatState.Held => "⏳", SeatState.Occupied => "✕", _ => SeatNumber.TrimStart('0', '1', '2', '3', '4', '5', '6', '7', '8', '9') };
    public string AccessibleName
    {
        get
        {
            var features = string.Join(", ", Characteristics.Select(Feature));
            var state = ChosenBy is not null ? $"elegido por {ChosenBy}" : Status switch { "AVAILABLE" => "libre", "HELD" => "apartado por otro viajero", "CHECKED_IN" => "ocupado (con check-in)", _ => "ocupado" };
            return $"Asiento {SeatNumber}{(features.Length > 0 ? ", " + features : "")}, {state}";
        }
    }
    private static string Feature(string value) => value switch { "WINDOW" => "ventana", "AISLE" => "pasillo", "EXTRA_LEGROOM" => "más espacio para las piernas", "EMERGENCY_EXIT" => "salida de emergencia", _ => value.ToLowerInvariant() };
    partial void OnChosenByChanged(string? value) { OnPropertyChanged(nameof(State)); OnPropertyChanged(nameof(IsFree)); OnPropertyChanged(nameof(IsChosen)); OnPropertyChanged(nameof(IsHeld)); OnPropertyChanged(nameof(IsOccupied)); OnPropertyChanged(nameof(Symbol)); OnPropertyChanged(nameof(AccessibleName)); }
}

public sealed record SeatRowView(int RowNumber, IReadOnlyList<SeatCell> Cells);
public sealed record SeatColumnHead(string Letter, bool GapAfter);

/// <summary>
/// Oferta elegida: tarifa por cabina y mapa de asientos (opcional: sin mapa para la cabina o el tramo se continúa y el servidor asigna). Al continuar crea la
/// retención (E08), que reserva los asientos y fija el precio. La web: <c>OfferPage</c>.
/// </summary>
public sealed partial class OfferViewModel(PurchaseService purchase, INavigator nav) : ObservableObject
{
    private Dictionary<string, SeatMap?> maps = [];
    private string? loadedFor;
    private int paxIndex;
    private int refresh;
    private CancellationTokenSource? cancel;

    public ObservableCollection<FareGroup> Fares { get; } = [];
    public ObservableCollection<SegmentTab> SegmentTabs { get; } = [];
    public ObservableCollection<PaxTab> PaxTabs { get; } = [];
    public ObservableCollection<SeatRowView> Rows { get; } = [];
    public ObservableCollection<SeatColumnHead> Heads { get; } = [];

    [ObservableProperty] private string heading = "Elige tu tarifa y tus asientos";
    [ObservableProperty] private string lead = "";
    [ObservableProperty] private string estimate = "";
    [ObservableProperty] private string summaryNote = "";
    [ObservableProperty] private string seatsSummary = "";
    [ObservableProperty] private string? mapNotice;
    [ObservableProperty] private string? mapError;
    [ObservableProperty] private bool mapsLoading;
    [ObservableProperty] private bool locked;
    [ObservableProperty] private bool busy;
    [ObservableProperty] private bool missing;
    [ObservableProperty] private bool hasOffer;
    [ObservableProperty] private string? problemMessage;
    [ObservableProperty] private ProblemAction problemAction;
    [ObservableProperty] private bool mapVisible;
    [ObservableProperty] private string? seatsNote;

    public bool HasProblem => !string.IsNullOrEmpty(ProblemMessage);
    public bool ProblemCanRetry => ProblemAction == ProblemAction.Retry;
    public bool ProblemCanRefreshSeats => ProblemAction == ProblemAction.ChooseSeats;
    public bool ProblemCanSearch => ProblemAction == ProblemAction.Search;
    public bool HasMapNotice => !string.IsNullOrEmpty(MapNotice);
    public bool HasMapError => !string.IsNullOrEmpty(MapError);
    public bool HasSegmentTabs => SegmentTabs.Count > 1;
    public bool HasPaxTabs => PaxTabs.Count > 0;
    public bool SeatsApply => purchase.Session.SeatedCount > 0;
    public bool HasInfants => (purchase.Session.Counts.Infants ?? 0) > 0;
    public bool Unlocked => !Locked;
    public bool NoOffer => !HasOffer;
    public bool NotBusy => !Busy;
    public bool HasSeatsNote => !string.IsNullOrEmpty(SeatsNote);
    partial void OnHasOfferChanged(bool value) => OnPropertyChanged(nameof(NoOffer));
    partial void OnBusyChanged(bool value) => OnPropertyChanged(nameof(NotBusy));
    partial void OnSeatsNoteChanged(string? value) => OnPropertyChanged(nameof(HasSeatsNote));
    partial void OnProblemMessageChanged(string? value) => OnPropertyChanged(nameof(HasProblem));
    partial void OnProblemActionChanged(ProblemAction value) { OnPropertyChanged(nameof(ProblemCanRetry)); OnPropertyChanged(nameof(ProblemCanRefreshSeats)); OnPropertyChanged(nameof(ProblemCanSearch)); }
    partial void OnMapNoticeChanged(string? value) => OnPropertyChanged(nameof(HasMapNotice));
    partial void OnMapErrorChanged(string? value) => OnPropertyChanged(nameof(HasMapError));
    partial void OnLockedChanged(bool value) => OnPropertyChanged(nameof(Unlocked));

    private PurchaseSession S => purchase.Session;
    private int segmentIndex;
    private IReadOnlyList<BffSegmentRef> Segments => S.Segments.ToList();
    private IReadOnlyList<PassengerDraft> Seated => S.Drafts.Where(d => PassengerTypes.NeedsSeat(d.PassengerType)).ToList();

    /// <summary>Se llama al abrir la pantalla: arma las tarifas y el mapa de la compra en curso (una sola vez por oferta).</summary>
    public async Task LoadAsync()
    {
        var offer = S.Offer;
        HasOffer = offer is not null;
        if (offer is null) return;
        Locked = S.Hold is not null;
        if (loadedFor != offer.OfferId + ":" + refresh)
        {
            loadedFor = offer.OfferId + ":" + refresh;
            BuildFares(offer);
            segmentIndex = 0; paxIndex = 0;
            BuildTabs();
            await LoadMapsAsync().ConfigureAwait(true);
        }
        RefreshSummary();
    }

    private void BuildFares(Offer offer)
    {
        Fares.Clear();
        var count = offer.Itineraries.Count;
        for (var i = 0; i < count; i++)
        {
            var itinerary = offer.Itineraries[i];
            var options = itinerary.PricingOptions.Select(p => new FareOption(itinerary.ItineraryId, p, offer.GrandTotal.Currency)).ToList();
            foreach (var option in options) option.IsSelected = S.Selections.TryGetValue(itinerary.ItineraryId, out var c) && c.CabinClass == option.CabinClass && c.FareBrand == option.FareBrand;
            var first = itinerary.Segments.First(); var last = itinerary.Segments.Last();
            var stops = itinerary.StopsCount == 0 ? "directo" : itinerary.StopsCount == 1 ? "1 escala" : $"{itinerary.StopsCount} escalas";
            var path = $"{first.Departure.IataCode} → {last.Arrival.IataCode} · {OfferFormatter.Duration(itinerary.TotalDurationMinutes)} · {stops}";
            Fares.Add(new FareGroup(itinerary.ItineraryId, count > 1 ? $"Tramo {i + 1}: Tarifa" : "Tarifa", path, options));
        }
        var airline = offer.Airline?.Name ?? offer.Airline?.Code;
        var route = string.Join(" · ", offer.Itineraries.Select(i => $"{i.Segments.First().Departure.IataCode} → {i.Segments.Last().Arrival.IataCode}"));
        Lead = airline is null ? route : route + " · " + airline;
    }

    private void BuildTabs()
    {
        SegmentTabs.Clear(); PaxTabs.Clear();
        var segments = Segments;
        for (var i = 0; i < segments.Count; i++) SegmentTabs.Add(new SegmentTab(i, $"{segments[i].FlightNumber} · {segments[i].Origin} → {segments[i].Destination}") { IsActive = i == segmentIndex });
        var seated = Seated;
        for (var i = 0; i < seated.Count; i++) PaxTabs.Add(new PaxTab(i, $"Pasajero {i + 1} · {PassengerTypes.Label(seated[i].PassengerType)}") { IsActive = i == paxIndex });
        OnPropertyChanged(nameof(HasSegmentTabs)); OnPropertyChanged(nameof(HasPaxTabs)); OnPropertyChanged(nameof(SeatsApply)); OnPropertyChanged(nameof(HasInfants));
    }

    // ---- Mapa de asientos (E04) ----
    [RelayCommand]
    public async Task LoadMapsAsync()
    {
        cancel?.Cancel(); cancel = new CancellationTokenSource();
        var token = cancel.Token;
        MapError = null; MapNotice = null;
        if (!SeatsApply) { MapVisible = false; Rows.Clear(); SeatsNote = "Este viaje no incluye asientos por elegir."; return; }
        SeatsNote = null; MapsLoading = true;
        try
        {
            var response = await purchase.SeatMapsAsync(null, token).ConfigureAwait(true);
            maps = response.Data.SeatMaps.ToDictionary(e => e.SegmentId, e => e.SeatMap);
            ShowSegment();
        }
        catch (OperationCanceledException) { /* otra carga la reemplaza */ }
        catch (BffException ex) { MapError = ex.Message; maps = []; Rows.Clear(); MapVisible = false; }
        finally { if (!token.IsCancellationRequested) MapsLoading = false; }
    }

    private SeatCabinSel? CurrentCabin()
    {
        var segments = Segments;
        if (segments.Count == 0) return null;
        var segment = segments[Math.Min(segmentIndex, segments.Count - 1)];
        if (!maps.TryGetValue(segment.SegmentId, out var map) || map is null) return new SeatCabinSel(segment, null, "No pudimos cargar el mapa de asientos de este tramo. Puedes continuar: te asignaremos el asiento.");
        var wanted = S.Selections.TryGetValue(segment.ItineraryId, out var choice) ? choice.CabinClass : null;
        var cabin = map.Cabins.FirstOrDefault(c => c.CabinClass == wanted);
        return new SeatCabinSel(segment, cabin, cabin is null ? "No hay mapa de asientos para esta cabina. Elige otra tarifa o continúa: te asignaremos el asiento." : null);
    }

    private sealed record SeatCabinSel(BffSegmentRef Segment, SeatCabin? Cabin, string? Notice);

    private void ShowSegment()
    {
        Rows.Clear(); Heads.Clear();
        var current = CurrentCabin();
        MapNotice = current?.Notice;
        MapVisible = current?.Cabin is not null;
        if (current?.Cabin is not { } cabin) { RefreshSummary(); return; }
        // Un asiento elegido que ya no está libre se suelta (el resto de la selección se conserva).
        var free = cabin.Rows.SelectMany(r => r.Seats).ToDictionary(s => s.SeatNumber, s => s.Status == "AVAILABLE");
        var picked = S.Seats[current.Segment.SegmentId];
        if (!Locked) for (var i = 0; i < picked.Length; i++) if (picked[i] is { } seat && (!free.TryGetValue(seat, out var ok) || !ok)) picked[i] = null;
        var chosen = new Dictionary<string, string>();
        for (var i = 0; i < picked.Length; i++) if (picked[i] is { } seat) chosen[seat] = $"Pasajero {i + 1}";
        var widest = cabin.Rows.OrderByDescending(r => r.Seats.Count).FirstOrDefault();
        if (widest is not null) for (var i = 0; i < widest.Seats.Count; i++) Heads.Add(new SeatColumnHead(widest.Seats[i].SeatNumber.TrimStart('0', '1', '2', '3', '4', '5', '6', '7', '8', '9'), AisleAfter(widest, i)));
        foreach (var row in cabin.Rows)
        {
            var cells = row.Seats.Select((s, i) => new SeatCell(s.SeatNumber, s.Status, s.Characteristics, AisleAfter(row, i)) { ChosenBy = chosen.GetValueOrDefault(s.SeatNumber) }).ToList();
            Rows.Add(new SeatRowView(row.RowNumber, cells));
        }
        RefreshSummary();
    }

    private static bool AisleAfter(SeatRow row, int index) => index < row.Seats.Count - 1 && row.Seats[index].Characteristics.Contains("AISLE") && row.Seats[index + 1].Characteristics.Contains("AISLE");

    [RelayCommand]
    private void TapSeat(SeatCell seat)
    {
        var current = CurrentCabin();
        if (current?.Cabin is null || Locked) return;
        var picked = S.Seats[current.Segment.SegmentId];
        var index = Array.IndexOf(picked, seat.SeatNumber);
        if (index >= 0) { picked[index] = null; paxIndex = index; }
        else
        {
            if (!seat.Selectable || picked.Length == 0) return;
            picked[Math.Min(paxIndex, picked.Length - 1)] = seat.SeatNumber;
            var next = Array.FindIndex(picked, s => s is null);
            if (next >= 0) paxIndex = next;
        }
        ShowSegment(); UpdateTabs();
    }

    [RelayCommand]
    private void SelectSegment(SegmentTab tab) { segmentIndex = tab.Index; foreach (var t in SegmentTabs) t.IsActive = t.Index == tab.Index; ShowSegment(); UpdateTabs(); }

    [RelayCommand]
    private void SelectPassenger(PaxTab tab) { if (Locked) return; paxIndex = tab.Position; UpdateTabs(); }

    private void UpdateTabs()
    {
        var current = CurrentCabin();
        var picked = current is null ? [] : S.Seats[current.Segment.SegmentId];
        foreach (var tab in PaxTabs) { tab.IsActive = tab.Position == paxIndex; tab.SeatText = picked.ElementAtOrDefault(tab.Position) is { } s ? $"Asiento {s}" : "Sin asiento"; }
    }

    // ---- Tarifas ----
    [RelayCommand]
    private void SelectFare(FareOption option)
    {
        if (Locked) return;
        var group = Fares.First(g => g.ItineraryId == option.ItineraryId);
        foreach (var o in group.Options) o.IsSelected = ReferenceEquals(o, option);
        var changedCabin = !S.Selections.TryGetValue(option.ItineraryId, out var previous) || previous.CabinClass != option.CabinClass;
        S.Selections[option.ItineraryId] = new FareChoice(option.CabinClass, option.FareBrand);
        // Otra cabina = otro mapa: los asientos elegidos en los tramos de esta tarifa ya no valen.
        if (changedCabin) foreach (var segment in Segments.Where(s => s.ItineraryId == option.ItineraryId)) Array.Clear(S.Seats[segment.SegmentId]);
        ShowSegment(); UpdateTabs();
    }

    private void RefreshSummary()
    {
        var offer = S.Offer;
        if (offer is null) return;
        var estimateMoney = Pricing.Estimate(offer, S.Selections, S.Counts) ?? offer.GrandTotal;
        Estimate = Pricing.Format(estimateMoney);
        SummaryNote = $"El total final se confirma al reservar tus asientos. Importes en {offer.GrandTotal.Currency}.";
        var segments = Segments;
        var chosen = segments.Count == 0 ? 0 : segments.Min(s => S.Seats[s.SegmentId].Count(x => x is not null));
        SeatsSummary = $"{chosen} de {S.SeatedCount}";
        UpdateTabs();
    }

    /// <summary>¿Falta algún asiento en los tramos que tienen mapa? Un tramo o cabina sin mapa no exige asiento (el servidor asigna).</summary>
    public bool SeatsComplete()
    {
        foreach (var segment in Segments)
        {
            if (!maps.TryGetValue(segment.SegmentId, out var map) || map is null) continue;
            var wanted = S.Selections.TryGetValue(segment.ItineraryId, out var c) ? c.CabinClass : null;
            if (map.Cabins.All(cabin => cabin.CabinClass != wanted)) continue;
            if (S.Seats[segment.SegmentId].Take(S.SeatedCount).Any(s => s is null)) return false;
        }
        return true;
    }

    // ---- Continuar: crea la retención (E08) ----
    [RelayCommand]
    public async Task ContinueAsync()
    {
        if (Busy) return;
        if (S.Hold is not null && !Missing) { await nav.GoToAsync(Routes.PassengerAt(0)).ConfigureAwait(true); return; }
        if (!SeatsComplete()) { Missing = true; return; }
        Missing = false; ProblemMessage = null; ProblemAction = ProblemAction.None; Busy = true;
        try
        {
            await purchase.HoldAsync().ConfigureAwait(true);
            Locked = true;
            await nav.GoToAsync(Routes.PassengerAt(0)).ConfigureAwait(true);
        }
        catch (BffException ex)
        {
            var problem = PurchaseProblem.From(ex);
            Show(problem);
            if (problem.Action == ProblemAction.SignIn) await purchase.RequireLoginAsync(nav, Routes.Offer).ConfigureAwait(true);
        }
        catch (PurchaseBlockedException ex) { Show(new PurchaseProblem(ex.Message, ProblemAction.None)); await nav.GoToAsync(Routes.Payment).ConfigureAwait(true); } // hay una compra sin resolver: se verifica en Pago
        catch (InvalidPurchaseTransitionException) { Show(new PurchaseProblem("Esta compra ya no se puede continuar. Vuelve a buscar.", ProblemAction.Search)); }
        catch (StaleOperationException) { /* otra sesión: se descarta */ }
        finally { Busy = false; }
    }

    private void Show(PurchaseProblem problem) { ProblemMessage = problem.Message; ProblemAction = problem.Action; }

    [RelayCommand]
    public async Task ChangeAsync()
    {
        Busy = true;
        try { await purchase.ReleaseAsync().ConfigureAwait(true); Locked = false; ProblemMessage = null; refresh++; loadedFor = null; await LoadAsync().ConfigureAwait(true); }
        finally { Busy = false; }
    }

    [RelayCommand]
    private async Task RefreshSeatsAsync()
    {
        ProblemMessage = null; ProblemAction = ProblemAction.None;
        foreach (var segment in Segments) Array.Clear(S.Seats[segment.SegmentId]);
        if (S.Hold is not null) await ChangeAsync().ConfigureAwait(true); else { await LoadMapsAsync().ConfigureAwait(true); RefreshSummary(); }
    }

    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task BackToResultsAsync() => nav.BackAsync();

    [RelayCommand]
    private async Task SearchAgainAsync() { await purchase.ReleaseAsync().ConfigureAwait(true); purchase.Session.Reset(); loadedFor = null; await nav.GoToAsync(Routes.Search).ConfigureAwait(true); }
}
