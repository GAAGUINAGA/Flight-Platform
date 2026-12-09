using System.Collections.ObjectModel;
using System.Text.RegularExpressions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Passes;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Una reserva de la lista, lista para dibujar. Las acciones salen SOLO de lo que el servidor ofrece.</summary>
public sealed record TripRow(string BookingId, string Pnr, string Route, string Date, string Status, string Total, bool IsCancelled, IReadOnlyList<string> Actions)
{
    public static TripRow From(BookingListItem item) => new(item.BookingId, item.Pnr, TripFormat.Route(item), TripFormat.Date(item.DepartureDate), TripFormat.StatusLabel(item.Status), TripFormat.Money(item.GrandTotal),
        item.Status is BookingStatuses.Cancelled or BookingStatuses.CancellationPending, item.AvailableActions);
    public bool CanCheckIn => Actions.Contains(BookingActions.CheckIn);
    public string AccessibleName => $"Reserva {Pnr}, {Route}, {Date}, {Status}";
}

public sealed record TripCard(TripRow Row, string Flight, string Departure, string Arrival, string? FlightStatus) { public bool HasFlightStatus => FlightStatus is not null; }

/// <summary>Inicio (E07): el próximo viaje y las reservas activas. Si una parte opcional falla (p. ej. el estado del vuelo) se muestra el resto con un aviso.</summary>
public sealed partial class HomeViewModel(IAfterSalesClient api, SessionReads reads, INavigator nav, OfflinePassStore? offline = null) : Loadable(reads)
{
    /// <summary>Sin conexión: los pases guardados en este teléfono (D13).</summary>
    public SavedPassesViewModel Saved { get; } = new(offline, reads, nav);
    public ObservableCollection<TripRow> Bookings { get; } = [];
    [ObservableProperty] private TripCard? nextTrip;
    public bool HasNextTrip => NextTrip is not null;
    public bool HasBookings => Bookings.Count > 0;
    public bool IsEmpty => !IsLoading && !HasError && !NeedsLogin && Bookings.Count == 0 && NextTrip is null && loaded;
    private bool loaded;
    partial void OnNextTripChanged(TripCard? value) { OnPropertyChanged(nameof(HasNextTrip)); OnPropertyChanged(nameof(IsEmpty)); }

    public override void Reset() { Saved.Clear(); Bookings.Clear(); OnPropertyChanged(nameof(HasBookings)); NextTrip = null; Notice = null; ErrorMessage = null; loaded = false; OnPropertyChanged(nameof(IsEmpty)); }

    [RelayCommand]
    public async Task LoadAsync()
    {
        Reset();
        var response = await LoadAsync(ct => api.HomeAsync(ct)).ConfigureAwait(true);
        if (response is null) { OnPropertyChanged(nameof(IsEmpty)); if (HasError) await Saved.RefreshAsync().ConfigureAwait(true); return; }
        foreach (var item in response.Data.Bookings) Bookings.Add(TripRow.From(item));
        OnPropertyChanged(nameof(HasBookings));
        if (response.Data.NextTrip is { } trip)
            NextTrip = new TripCard(TripRow.From(trip.Booking), trip.FlightNumber ?? "", trip.Departure is { } d ? $"{d.IataCode} · {TripFormat.Time(d.At)}" : "", trip.Arrival is { } a ? $"{a.IataCode} · {TripFormat.Time(a.At)}" : "",
                trip.FlightStatus is { } fs ? TripFormat.FlightStatusLabel(fs.Status) : null);
        Notice = TripFormat.DegradedNotice(response.Degraded);
        loaded = true; OnPropertyChanged(nameof(IsEmpty));
    }

    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task OpenAsync(string bookingId) => nav.GoToAsync(TripRoutes.Detail(bookingId));
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task SearchAsync() => nav.GoToAsync(Routes.Search);
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task AllTripsAsync() => nav.GoToAsync(TripRoutes.Trips);
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task SignInAsync() => nav.GoToAsync(Routes.Login);
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task StatusAsync() => nav.GoToAsync(TripRoutes.FlightStatus);
}

/// <summary>Las rutas de «Mis viajes» (se apilan sobre la pantalla desde la que se abren).</summary>
public static class TripRoutes
{
    public const string Trips = "//trips", Home = "//home", FlightStatus = "//status";
    public const string DetailPage = "booking/detail", ManagePage = "booking/manage", CheckInPage = "booking/checkin";
    /// <summary>Tras una compra recuperada: el detalle de la reserva encontrada, o la confirmación si el resultado sigue en memoria.</summary>
    public static string AfterPurchase(string? bookingId) => string.IsNullOrEmpty(bookingId) ? Routes.Confirmation : Detail(bookingId);
    public static string Detail(string bookingId) => $"{DetailPage}?bookingId={Uri.EscapeDataString(bookingId)}";
    public static string Manage(string bookingId, string? section = null) => $"{ManagePage}?bookingId={Uri.EscapeDataString(bookingId)}" + (section is null ? "" : $"&section={section}");
    public static string CheckIn(string bookingId) => $"{CheckInPage}?bookingId={Uri.EscapeDataString(bookingId)}";
    public static string FlightStatusFor(string flightNumber, string date) => $"{FlightStatus}?flight={Uri.EscapeDataString(flightNumber)}&date={Uri.EscapeDataString(date)}";
}

public sealed partial class ScopeOption(string value, string label) : ObservableObject
{
    public string Value { get; } = value; public string Label { get; } = label;
    /// <summary>La pestaña elegida se resalta (como en la web).</summary>
    [ObservableProperty] private bool isActive;
    public override string ToString() => Label;
}

/// <summary>Mis viajes (E12), paginado: Próximas / Pasadas / Canceladas y búsqueda por código de reserva.</summary>
public sealed partial class TripsViewModel(IAfterSalesClient api, SessionReads reads, INavigator nav, OfflinePassStore? passes = null) : Loadable(reads)
{
    /// <summary>Sin conexión: los pases guardados en este teléfono (D13).</summary>
    public SavedPassesViewModel Saved { get; } = new(passes, reads, nav);
    public const int PageSize = 10;
    public static readonly IReadOnlyList<ScopeOption> Scopes = [new("upcoming", "Próximas") { IsActive = true }, new("past", "Pasadas"), new("cancelled", "Canceladas")];
    private static readonly Regex PnrPattern = new("^[A-Za-z0-9]{4,12}$", RegexOptions.Compiled);

    public ObservableCollection<TripRow> Items { get; } = [];
    [ObservableProperty] private ScopeOption scope = Scopes[0];
    [ObservableProperty] private string pnr = "";
    [ObservableProperty] private string? pnrError;
    [ObservableProperty] private bool hasMore;
    [ObservableProperty] private bool loadingMore;
    private string? cursor; private bool loaded;
    public bool IsEmpty => loaded && !IsLoading && !HasError && Items.Count == 0;
    public string EmptyText => Pnr.Trim().Length > 0 ? "No encontramos reservas con ese código." : Scope.Value switch { "past" => "Aún no tienes viajes pasados.", "cancelled" => "No tienes reservas canceladas.", _ => "No tienes viajes próximos." };
    partial void OnScopeChanged(ScopeOption value) { foreach (var s in Scopes) s.IsActive = ReferenceEquals(s, value); }
    public bool HasPnrError => !string.IsNullOrEmpty(PnrError);
    partial void OnPnrErrorChanged(string? value) => OnPropertyChanged(nameof(HasPnrError));

    public override void Reset() { Saved.Clear(); Items.Clear(); cursor = null; HasMore = false; loaded = false; ErrorMessage = null; Notice = null; OnPropertyChanged(nameof(IsEmpty)); }

    [RelayCommand]
    public async Task LoadAsync()
    {
        var query = Pnr.Trim();
        PnrError = query.Length > 0 && !PnrPattern.IsMatch(query) ? "El código debe tener entre 4 y 12 letras o números." : null;
        if (PnrError is not null) return; // no se llama al servidor con algo que no puede ser un código
        Reset();
        if (passes is not null) await passes.PurgeExpiredAsync().ConfigureAwait(true);
        var page = await LoadAsync(ct => api.ListBookingsAsync(Scope.Value, query.Length == 0 ? null : query, null, PageSize, ct)).ConfigureAwait(true);
        if (page is null) { OnPropertyChanged(nameof(IsEmpty)); if (HasError) await Saved.RefreshAsync().ConfigureAwait(true); return; }
        Apply(page); loaded = true; OnPropertyChanged(nameof(IsEmpty)); OnPropertyChanged(nameof(EmptyText));
    }

    private void Apply(BookingListResponse page) { foreach (var item in page.Items) Items.Add(TripRow.From(item)); cursor = page.NextCursor; HasMore = cursor is not null; }

    [RelayCommand]
    public async Task LoadMoreAsync()
    {
        if (cursor is null || LoadingMore || IsLoading) return;
        LoadingMore = true; var query = Pnr.Trim(); var at = cursor; var scopeNow = Scope.Value;
        try
        {
            var page = await LoadAsync(ct => api.ListBookingsAsync(scopeNow, query.Length == 0 ? null : query, at, PageSize, ct)).ConfigureAwait(true);
            if (page is null || scopeNow != Scope.Value) return;
            foreach (var item in page.Items) if (Items.All(i => i.BookingId != item.BookingId)) Items.Add(TripRow.From(item)); // sin repetir
            cursor = page.NextCursor; HasMore = cursor is not null;
        }
        finally { LoadingMore = false; }
    }

    [RelayCommand]
    private async Task PickScopeAsync(ScopeOption option) { if (option.Value == Scope.Value) return; Scope = option; await LoadAsync().ConfigureAwait(true); OnPropertyChanged(nameof(EmptyText)); }
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task OpenAsync(string bookingId) => nav.GoToAsync(TripRoutes.Detail(bookingId));
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task SignInAsync() => nav.GoToAsync(Routes.Login);
}

public sealed record PassengerLine(string Name, string DocumentMasked, string Seats, string Baggage);
public sealed record SegmentLine(string SegmentId, string Flight, string Route, string Times, string? Status, string FlightNumber, string Date) { public bool HasStatus => Status is not null; }
public sealed record ItineraryLine(string Title, IReadOnlyList<SegmentLine> Segments);
public sealed record PassLine(string Passenger, string Flight, string Seat, string? Group, string? Gate, BoardingPass Pass);

/// <summary>Detalle de la reserva (E13): la reserva, sus pases y el estado de cada vuelo. Solo ofrece las acciones que el servidor devuelve; sin pases en línea muestra los guardados (D13).</summary>
public sealed partial class TripDetailViewModel(IAfterSalesClient api, SessionReads reads, INavigator nav, OfflinePassStore? offline = null) : Loadable(reads)
{
    /// <summary>Sin conexión: el pase guardado de ESTA reserva, si lo hay (D13).</summary>
    public SavedPassesViewModel Saved { get; } = new(offline, reads, nav);
    public string BookingId { get; private set; } = "";
    public ObservableCollection<ItineraryLine> Itineraries { get; } = [];
    public ObservableCollection<PassengerLine> Passengers { get; } = [];
    public ObservableCollection<PassLine> Passes { get; } = [];
    [ObservableProperty] private string pnr = "";
    [ObservableProperty] private string statusText = "";
    [ObservableProperty] private string total = "";
    [ObservableProperty] private bool hasBooking;
    [ObservableProperty] private bool canCheckIn;
    [ObservableProperty] private bool canManage;
    [ObservableProperty] private bool canChangeSeats;
    [ObservableProperty] private bool canAddBaggage;
    [ObservableProperty] private bool canChangeDate;
    [ObservableProperty] private bool canCancel;
    [ObservableProperty] private bool hasPasses;
    /// <summary>Los pases mostrados vienen del teléfono (sin conexión), no del servidor.</summary>
    [ObservableProperty] private bool passesAreOffline;
    private IReadOnlyList<BoardingPass>? lastServerPasses;
    public bool IsCancelled { get; private set; }
    public bool ShowCheckInButton => CanCheckIn || HasPasses;
    partial void OnCanCheckInChanged(bool value) => OnPropertyChanged(nameof(ShowCheckInButton));
    partial void OnHasPassesChanged(bool value) => OnPropertyChanged(nameof(ShowCheckInButton));

    public override void Reset()
    {
        Saved.Clear(); Itineraries.Clear(); Passengers.Clear(); Passes.Clear(); Pnr = ""; StatusText = ""; Total = ""; HasBooking = false; HasPasses = false; PassesAreOffline = false; Notice = null; ErrorMessage = null;
        CanCheckIn = CanManage = CanChangeSeats = CanAddBaggage = CanChangeDate = CanCancel = false; IsCancelled = false;
    }

    public async Task LoadAsync(string bookingId)
    {
        BookingId = bookingId; Reset();
        var stamp = Reads.Epoch;
        var response = await LoadAsync(ct => api.BookingDetailAsync(bookingId, ct)).ConfigureAwait(true);
        if (response is null) { if (HasError) await Saved.RefreshAsync(bookingId).ConfigureAwait(true); return; }
        var booking = response.Data.Booking;
        Pnr = booking.Pnr; StatusText = TripFormat.StatusLabel(booking.Status); Total = TripFormat.Money(booking.GrandTotal); HasBooking = true;
        IsCancelled = booking.Status is BookingStatuses.Cancelled;
        // Las acciones son las que el servidor ofrece hoy; la app no deduce reglas de negocio (ni la ventana de check-in).
        CanCheckIn = booking.Offers(BookingActions.CheckIn); CanChangeSeats = booking.Offers(BookingActions.ChangeSeats); CanAddBaggage = booking.Offers(BookingActions.AddBaggage);
        CanChangeDate = booking.Offers(BookingActions.ChangeDate); CanCancel = booking.Offers(BookingActions.Cancel);
        CanManage = CanChangeSeats || CanAddBaggage || CanChangeDate || CanCancel;
        var flights = response.Data.Flights.ToDictionary(f => f.SegmentId);
        var number = 0;
        foreach (var itinerary in booking.Itineraries)
        {
            number++;
            Itineraries.Add(new ItineraryLine(booking.Itineraries.Count > 1 ? (number == 1 ? "Ida" : number == 2 ? "Vuelta" : $"Tramo {number}") : "Itinerario",
                itinerary.Segments.Select(s => new SegmentLine(s.SegmentId, s.FlightNumber, TripFormat.SegmentRoute(s), $"{TripFormat.Time(s.Departure.At)} → {TripFormat.Time(s.Arrival.At)}",
                    flights.TryGetValue(s.SegmentId, out var f) && f.FlightStatus is { } fs ? TripFormat.FlightStatusLabel(fs.Status) : null, s.FlightNumber, s.Departure.At.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture))).ToList()));
        }
        foreach (var p in booking.Passengers)
            Passengers.Add(new PassengerLine($"{p.FirstName} {p.LastName}", p.DocumentNumberMasked, p.AssignedSeats.Count == 0 ? "Sin asiento" : string.Join(", ", p.AssignedSeats.Select(s => s.SeatNumber)),
                p.ExtraBaggage.Sum(b => b.Quantity) is var n and > 0 ? $"{n} maleta(s) extra" : "Sin equipaje extra"));
        Notice = TripFormat.DegradedNotice(response.Degraded);
        lastServerPasses = response.Data.Passes;
        var segments = booking.Itineraries.SelectMany(i => i.Segments).ToList();
        var departure = segments.Count == 0 ? DateTimeOffset.MinValue : segments.Min(s => s.Departure.At); var arrival = segments.Count == 0 ? DateTimeOffset.MinValue : segments.Max(s => s.Arrival.At);
        var sub = Reads.Sub ?? "";
        if (offline is not null && sub.Length > 0)
        {
            var active = booking.Status is BookingStatuses.Confirmed or BookingStatuses.ChangePending; // cancelada o fallida: el servidor invalida los pases guardados
            await offline.ReconcileAsync(sub, bookingId, response.Data.Passes, departure, arrival, active, booking.Pnr).ConfigureAwait(true);
            if (Reads.Epoch != stamp) return;
            IReadOnlyList<BoardingPass>? saved = response.Data.Passes is null ? await offline.LoadAsync(sub, bookingId).ConfigureAwait(true) : null;
            if (Reads.Epoch != stamp || Reads.Sub != sub) return; // la lectura del almacén terminó con OTRA sesión: se descarta
            if (saved is not null) { ShowPasses(booking, segments, saved); PassesAreOffline = true; Notice = "Sin conexión con los pases: se muestran los guardados en este teléfono."; return; }
        }
        ShowPasses(booking, segments, response.Data.Passes ?? []);
    }

    private void ShowPasses(BookingDetail booking, List<BookingSegment> segments, IReadOnlyList<BoardingPass> passes)
    {
        Passes.Clear();
        foreach (var pass in passes)
        {
            var who = booking.Passengers.FirstOrDefault(p => p.PassengerId == pass.PassengerId); var segment = segments.FirstOrDefault(s => s.SegmentId == pass.SegmentId);
            Passes.Add(new PassLine(who is null ? "" : $"{who.FirstName} {who.LastName}", segment is null ? "" : $"{segment.FlightNumber} · {TripFormat.SegmentRoute(segment)}", pass.Seat, pass.BoardingGroup, pass.Gate, pass));
        }
        HasPasses = Passes.Count > 0; PassesAreOffline = false;
    }

    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task CheckInAsync() => nav.GoToAsync(TripRoutes.CheckIn(BookingId));
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task ManageAsync(string? section) => nav.GoToAsync(TripRoutes.Manage(BookingId, section));
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task BackAsync() => nav.BackAsync();
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task StatusAsync(SegmentLine line) => nav.GoToAsync(TripRoutes.FlightStatusFor(line.FlightNumber, line.Date));
    [RelayCommand] private async Task RefreshAsync() => await LoadAsync(BookingId).ConfigureAwait(true);
}
