using System.Collections.ObjectModel;
using System.Globalization;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Una oferta lista para dibujar (solo texto; los ids para reservar quedan en <see cref="Offer"/>).</summary>
public sealed record OfferRow(string OfferId, string Route, string Times, string Details, string Price, Offer Offer);

public sealed record CabinOption(string? Value, string Label)
{
    /// <summary>El selector de MAUI muestra <c>ToString()</c>.</summary>
    public override string ToString() => Label;
}

public static class Texts
{
    public const string Waking = "Estamos despertando el servicio. La primera vez puede tardar hasta un minuto.";
    public const string NoResults = "No encontramos vuelos para esa fecha. Prueba con otra.";
}

/// <summary>
/// Buscador de vuelos con las MISMAS reglas que el de la web (§1.1 «se conserva el flujo»): origen y destino de la lista de aeropuertos del BFF (E25),
/// solo ida / ida y vuelta / multidestino, adultos-jóvenes-niños-infantes, cabina, y fechas con mínimo «hoy en la zona del aeropuerto de origen».
/// El BFF vuelve a validar (E03) y es la autoridad. La búsqueda usa la espera por arranque en frío (§2.8) en lugar de un error.
/// </summary>
public sealed partial class SearchViewModel(IBffClient bff, ReadRunner runner, TimeProvider time) : ObservableObject
{
    public static readonly IReadOnlyList<CabinOption> Cabins =
    [
        new(null, "Cualquiera"), new("ECONOMY", "Economy"), new("PREMIUM_ECONOMY", "Premium Economy"), new("BUSINESS", "Business"), new("FIRST", "Primera")
    ];

    [NotifyPropertyChangedFor(nameof(IsRoundTrip))] [NotifyPropertyChangedFor(nameof(IsOneWay))] [NotifyPropertyChangedFor(nameof(IsMultiCity))] [NotifyPropertyChangedFor(nameof(CanAddLeg))]
    [ObservableProperty] private TripType trip = TripType.RoundTrip;
    [NotifyPropertyChangedFor(nameof(AirportsReady))] [NotifyPropertyChangedFor(nameof(AirportsLoading))]
    [ObservableProperty] private IReadOnlyList<AirportInfo> airports = [];
    [NotifyPropertyChangedFor(nameof(AirportsLoading))] [NotifyPropertyChangedFor(nameof(HasAirportsError))]
    [ObservableProperty] private string? airportsError;
    [NotifyPropertyChangedFor(nameof(AirportsLoading))]
    [ObservableProperty] private bool airportsRequested;

    [NotifyPropertyChangedFor(nameof(PassengersSummary))] [ObservableProperty] private int adults = 1;
    [NotifyPropertyChangedFor(nameof(PassengersSummary))] [ObservableProperty] private int youths;
    [NotifyPropertyChangedFor(nameof(PassengersSummary))] [ObservableProperty] private int children;
    [NotifyPropertyChangedFor(nameof(PassengersSummary))] [ObservableProperty] private int infants;
    [NotifyPropertyChangedFor(nameof(HasPassengersError))]
    [ObservableProperty] private string? passengersError;
    [ObservableProperty] private CabinOption selectedCabin = Cabins[0];

    [NotifyPropertyChangedFor(nameof(ShowSkeleton))] [NotifyPropertyChangedFor(nameof(ShowWakingMessage))] [NotifyPropertyChangedFor(nameof(IsLoading))] [NotifyPropertyChangedFor(nameof(IsIdle))]
    [ObservableProperty] private LoadStage stage = LoadStage.Idle;
    [NotifyPropertyChangedFor(nameof(HasError))]
    [ObservableProperty] private string? errorMessage;
    [ObservableProperty] private bool canRetry;
    [NotifyPropertyChangedFor(nameof(HasValidationMessage))]
    [ObservableProperty] private string? validationMessage;
    [NotifyPropertyChangedFor(nameof(HasEmpty))]
    [ObservableProperty] private string? emptyMessage;

    public ObservableCollection<LegViewModel> Legs { get; } = [];
    public ObservableCollection<OfferRow> Results { get; } = [];

    public bool IsRoundTrip => Trip == TripType.RoundTrip;
    public bool IsOneWay => Trip == TripType.OneWay;
    public bool IsMultiCity => Trip == TripType.MultiCity;
    public bool CanAddLeg => IsMultiCity && Legs.Count < SearchRules.MaxLegs;
    public bool AirportsReady => Airports.Count > 0;
    public bool AirportsLoading => AirportsRequested && !AirportsReady && !HasAirportsError;
    public bool HasAirportsError => !string.IsNullOrEmpty(AirportsError);
    public bool HasPassengersError => !string.IsNullOrEmpty(PassengersError);
    public bool IsLoading => Stage is LoadStage.Loading or LoadStage.Skeleton or LoadStage.WakingMessage or LoadStage.Retrying;
    public bool IsIdle => !IsLoading;
    public bool ShowSkeleton => Stage is LoadStage.Skeleton or LoadStage.WakingMessage or LoadStage.Retrying;
    public bool ShowWakingMessage => Stage is LoadStage.WakingMessage or LoadStage.Retrying;
    public bool HasError => !string.IsNullOrEmpty(ErrorMessage);
    public bool HasValidationMessage => !string.IsNullOrEmpty(ValidationMessage);
    public bool HasEmpty => !string.IsNullOrEmpty(EmptyMessage);
    public string WakingText => Texts.Waking;
    public string PassengersSummary => PassengersLabel(Adults, Youths, Children, Infants);

    private CancellationTokenSource? cancel;
    private bool updating;

    partial void OnAdultsChanged(int value) => RefreshPassengers();
    partial void OnYouthsChanged(int value) => RefreshPassengers();
    partial void OnChildrenChanged(int value) => RefreshPassengers();
    partial void OnInfantsChanged(int value) => RefreshPassengers();
    private void RefreshPassengers() => PassengersError = SearchRules.PassengersError(Adults, Youths, Children, Infants);

    /// <summary>«2 adultos, 1 niño» (igual que la web).</summary>
    public static string PassengersLabel(int adults, int youths, int children, int infants)
    {
        static string? Part(int count, string one, string many) => count > 0 ? $"{count} {(count == 1 ? one : many)}" : null;
        return string.Join(", ", new[] { Part(adults, "adulto", "adultos"), Part(youths, "joven", "jóvenes"), Part(children, "niño", "niños"), Part(infants, "infante", "infantes") }.Where(p => p is not null));
    }

    // ---- Aeropuertos (E25) ----

    /// <summary>Carga la lista de aeropuertos del BFF (la misma tabla de la web). Es una lectura: usa la espera por arranque en frío.</summary>
    [RelayCommand]
    public async Task LoadAirportsAsync()
    {
        if (AirportsReady) return;
        AirportsRequested = true; AirportsError = null;
        try
        {
            var response = await runner.RunAsync(ct => bff.AirportsAsync(ct), progress: null, CancellationToken.None).ConfigureAwait(true);
            Airports = response.Airports;
            if (Legs.Count == 0) StartDefaultLegs();
        }
        catch (BffException ex) { AirportsError = ex.Warming ? "El servicio sigue despertando. Intenta de nuevo en unos segundos." : ex.Message; }
    }

    /// <summary>Los mismos valores iniciales de la web: ida y vuelta Quito → Baltra, a 14 días con regreso a los 7 días.</summary>
    private void StartDefaultLegs()
    {
        var from = Airports.FirstOrDefault(a => a.Iata == "UIO"); var to = Airports.FirstOrDefault(a => a.Iata == "GPS");
        var today = SearchRules.TodayAt(from?.Zone, time.GetUtcNow());
        Trip = TripType.RoundTrip;
        updating = true;
        try
        {
            Legs.Clear();
            Legs.Add(NewLeg(from, to, today.AddDays(14)));
            Legs.Add(NewLeg(to, from, today.AddDays(21)));
        }
        finally { updating = false; }
        Present(); RecomputeMinimums(coerce: false);
    }

    private LegViewModel NewLeg(AirportInfo? origin, AirportInfo? destination, DateOnly date)
    {
        var leg = new LegViewModel(Airports, OnLegChanged, l => RemoveLeg(l));
        leg.Origin = origin; leg.Destination = destination; leg.Date = date.ToDateTime(TimeOnly.MinValue);
        return leg;
    }

    // ---- Tipo de viaje y tramos ----

    [RelayCommand] private void SelectRoundTrip() => SetTrip(TripType.RoundTrip);
    [RelayCommand] private void SelectOneWay() => SetTrip(TripType.OneWay);
    [RelayCommand] private void SelectMultiCity() => SetTrip(TripType.MultiCity);

    /// <summary>Ajusta los tramos al cambiar el tipo de viaje conservando lo elegido (igual que <c>legsForTrip</c> de la web).</summary>
    public void SetTrip(TripType value)
    {
        ValidationMessage = null;
        if (Legs.Count == 0) { Trip = value; return; }
        updating = true;
        try
        {
            var first = Legs[0];
            if (value == TripType.OneWay) { while (Legs.Count > 1) Legs.RemoveAt(Legs.Count - 1); }
            else if (value == TripType.RoundTrip)
            {
                var returnDate = Legs.Count > 1 ? DateOnly.FromDateTime(Legs[1].Date) : DateOnly.FromDateTime(first.Date).AddDays(7);
                while (Legs.Count > 1) Legs.RemoveAt(Legs.Count - 1);
                Legs.Add(NewLeg(first.Destination, first.Origin, returnDate));
            }
            else if (Legs.Count < 2) Legs.Add(NewLeg(first.Destination, null, DateOnly.FromDateTime(first.Date)));
            foreach (var leg in Legs) leg.Error = null;
            Trip = value;
        }
        finally { updating = false; }
        Present(); RecomputeMinimums(coerce: true);
    }

    [RelayCommand]
    private void AddLeg()
    {
        if (!CanAddLeg) return;
        var last = Legs[^1];
        updating = true;
        try { Legs.Add(NewLeg(last.Destination, null, DateOnly.FromDateTime(last.Date))); }
        finally { updating = false; }
        Present(); RecomputeMinimums(coerce: true);
    }

    [RelayCommand]
    private void RemoveLeg(LegViewModel? leg)
    {
        if (leg is null || !IsMultiCity || Legs.Count <= 2) return;
        Legs.Remove(leg);
        Present(); RecomputeMinimums(coerce: true);
    }

    /// <summary>Títulos y controles de cada tramo según el tipo de viaje.</summary>
    private void Present()
    {
        for (var i = 0; i < Legs.Count; i++)
        {
            var leg = Legs[i];
            leg.Title = Trip switch { TripType.MultiCity => $"Tramo {i + 1}", TripType.RoundTrip => i == 0 ? "Ida" : "Vuelta", _ => "Ida" };
            leg.ShowRoute = !(Trip == TripType.RoundTrip && i == 1);
            leg.ShowSwap = Trip != TripType.MultiCity && leg.ShowRoute;
            leg.CanRemove = Trip == TripType.MultiCity && Legs.Count > 2;
        }
        OnPropertyChanged(nameof(CanAddLeg));
    }

    private void OnLegChanged(LegViewModel leg)
    {
        if (updating) return;
        updating = true;
        try
        {
            leg.Error = null;
            // En ida y vuelta el regreso es siempre el tramo inverso.
            if (Trip == TripType.RoundTrip && Legs.Count > 1 && ReferenceEquals(leg, Legs[0])) { Legs[1].Origin = leg.Destination; Legs[1].Destination = leg.Origin; }
        }
        finally { updating = false; }
        RecomputeMinimums(coerce: true);
    }

    /// <summary>
    /// Fecha mínima de cada tramo: hoy en la zona del aeropuerto de ORIGEN (no la del teléfono) y, desde el segundo, no anterior al tramo previo.
    /// Con <paramref name="coerce"/> sube la fecha que quedó por debajo del mínimo (así el selector nunca muestra una fecha imposible).
    /// </summary>
    private void RecomputeMinimums(bool coerce)
    {
        var wasUpdating = updating; updating = true;
        try
        {
            DateOnly? previous = null;
            foreach (var leg in Legs)
            {
                var today = SearchRules.TodayAt(leg.Origin?.Zone, time.GetUtcNow());
                var min = previous is { } p && p > today ? p : today;
                leg.MinimumDate = min.ToDateTime(TimeOnly.MinValue);
                if (coerce && DateOnly.FromDateTime(leg.Date) < min) leg.Date = min.ToDateTime(TimeOnly.MinValue);
                previous = DateOnly.FromDateTime(leg.Date);
            }
        }
        finally { updating = wasUpdating; }
    }

    // ---- Validación (las reglas de la web) ----

    /// <summary>Valida como la web (<c>validateSearch</c>). Deja el error en cada tramo y devuelve el primero, o null si todo está bien.</summary>
    public string? Validate()
    {
        string? first = null;
        var now = time.GetUtcNow();
        foreach (var leg in Legs) leg.Error = null;
        for (var i = 0; i < Legs.Count; i++)
        {
            var leg = Legs[i];
            var message = LegError(i, leg, now);
            if (message is not null) { leg.Error = message; first ??= message; }
        }
        PassengersError = SearchRules.PassengersError(Adults, Youths, Children, Infants);
        return first ?? PassengersError;
    }

    private string? LegError(int index, LegViewModel leg, DateTimeOffset now)
    {
        if (leg.Origin is null) return "Elige el aeropuerto de origen.";
        if (leg.Destination is null) return "Elige el aeropuerto de destino.";
        if (leg.Origin.Iata == leg.Destination.Iata) return "El destino debe ser distinto del origen.";
        var date = DateOnly.FromDateTime(leg.Date);
        if (date < SearchRules.TodayAt(leg.Origin.Zone, now)) return "La fecha ya pasó en el aeropuerto de origen.";
        if (index > 0 && date < DateOnly.FromDateTime(Legs[index - 1].Date)) return Trip == TripType.RoundTrip ? "La vuelta no puede ser anterior a la ida." : "Este tramo no puede ser anterior al tramo previo.";
        return null;
    }

    // ---- Búsqueda (E03) ----

    [RelayCommand]
    private async Task SearchAsync()
    {
        ValidationMessage = Validate();
        if (ValidationMessage is not null || Legs.Count == 0) return;
        cancel?.Cancel();
        cancel = new CancellationTokenSource();
        var token = cancel.Token;
        ErrorMessage = null; EmptyMessage = null; CanRetry = false; Results.Clear();
        var itineraries = Legs.Select(leg => new ItineraryQuery(leg.Origin!.Iata, leg.Destination!.Iata, DateOnly.FromDateTime(leg.Date).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))).ToList();
        var request = new SearchRequest(itineraries, new PassengerCounts(Adults, Youths == 0 ? null : Youths, Children == 0 ? null : Children, Infants == 0 ? null : Infants));
        var correlation = Guid.NewGuid().ToString(); // una búsqueda = una intención de negocio
        var progress = new Progress<LoadStage>(value => { if (!token.IsCancellationRequested) Stage = value; });
        try
        {
            var response = await runner.RunAsync(ct => bff.SearchAsync(request, correlation, ct), progress, token).ConfigureAwait(true);
            // La cabina solo filtra lo que se muestra (el servicio no busca por cabina): una oferta sirve si TODOS sus tramos tienen tarifa en esa cabina.
            foreach (var offer in response.Offers.Where(o => SelectedCabin.Value is null || HasCabin(o, SelectedCabin.Value))) Results.Add(OfferFormatter.Row(offer));
            if (Results.Count == 0) EmptyMessage = Texts.NoResults;
            Stage = LoadStage.Idle;
        }
        catch (OperationCanceledException) { Stage = LoadStage.Idle; }
        catch (BffException ex)
        {
            Stage = LoadStage.Failed;
            CanRetry = ex.Retryable || ex.Warming;
            // El servidor es la autoridad: si rechaza el formulario, se muestra el mensaje de su campo (en español, sin repetir lo escrito).
            var fieldMessage = ex.Fields.Select(f => f.Message).FirstOrDefault(m => !string.IsNullOrEmpty(m));
            ErrorMessage = ex.Warming ? "El servicio sigue despertando. Intenta de nuevo en unos segundos." : fieldMessage ?? ex.Message;
        }
    }

    public static bool HasCabin(Offer offer, string cabin) => offer.Itineraries.All(i => i.PricingOptions.Any(p => p.CabinClass == cabin));

    [RelayCommand] private void Cancel() { cancel?.Cancel(); Stage = LoadStage.Idle; }
}

public static class OfferFormatter
{
    public static OfferRow Row(Offer offer)
    {
        var itinerary = offer.Itineraries.FirstOrDefault();
        var first = itinerary?.Segments.FirstOrDefault();
        var last = itinerary?.Segments.LastOrDefault();
        var route = first is null || last is null ? offer.OfferId : $"{first.Departure.IataCode} → {last.Arrival.IataCode}";
        // La hora se muestra con el desfase que trae el propio dato (la hora del aeropuerto), no el del teléfono.
        var times = first is null || last is null ? string.Empty : $"{first.Departure.At:HH:mm} → {last.Arrival.At:HH:mm}";
        var stops = itinerary is null ? string.Empty : itinerary.StopsCount == 0 ? "Directo" : itinerary.StopsCount == 1 ? "1 escala" : $"{itinerary.StopsCount} escalas";
        var airline = offer.Airline?.Name is { } name ? $" · {name}" : string.Empty;
        var details = itinerary is null ? string.Empty : $"{Duration(itinerary.TotalDurationMinutes)} · {stops}{airline}";
        return new OfferRow(offer.OfferId, route, times, details, $"{offer.GrandTotal.Currency} {offer.GrandTotal.Total}", offer);
    }

    public static string Duration(int minutes) => minutes >= 60 ? $"{minutes / 60} h {minutes % 60:00} min" : $"{minutes} min";
}
