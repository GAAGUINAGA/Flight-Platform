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

/// <summary>Origen del selector «Destinos destacados desde»; el selector muestra <c>ToString()</c>.</summary>
public sealed record OriginOption(string Iata, string City)
{
    public override string ToString() => City;
}

/// <summary>Tarjeta de «Destinos destacados»: foto, etiqueta, ciudad, texto y el enlace «Buscar desde …», que rellena el buscador.</summary>
public sealed partial class FeaturedCard(BrandRoute route, string originCity, Action<BrandRoute> pick) : ObservableObject
{
    public string Photo => $"photo_{route.PhotoKey}.jpg";
    public string Tag => route.Tag;
    public string City => route.City;
    public string Blurb => route.Blurb;
    public string ActionText => $"Buscar desde {originCity}";
    /// <summary>El nombre accesible contiene el texto visible y añade el destino (los cuatro enlaces no se llaman igual), como en la web.</summary>
    public string AccessibleName => $"Buscar desde {originCity} a {route.City}";
    public string PhotoDescription => BrandContent.Photos.First(p => p.Key == route.PhotoKey).Alt;
    /// <summary>Alto de la foto: 3/4 del ancho de la tarjeta (la web usa aspect-ratio 4/3 con recorte).</summary>
    [ObservableProperty] private double imageHeight = 240;
    [RelayCommand] private void Pick() => pick(route);
}

public static class Texts
{
    public const string Waking = "Estamos despertando el servicio. La primera vez puede tardar hasta un minuto.";
    public const string NoResults = "No encontramos vuelos para esa fecha. Prueba con otra.";
    /// <summary>Mensaje cuando el servidor pide esperar más que la ventana de reintento automático (90 s): la app no reintenta sola.</summary>
    public static string WaitBeforeRetrying(int seconds) => seconds >= 120 ? $"El servicio está muy ocupado. Vuelve a intentarlo en unos {(seconds + 59) / 60} minutos." : $"El servicio está ocupado. Vuelve a intentarlo en unos {seconds} segundos.";
    public static bool AsksForLongWait(BffException ex, TimeSpan window) => ex.RetryAfterSeconds is { } seconds && TimeSpan.FromSeconds(seconds) > window;
    /// <summary>Un importe que no se puede interpretar nunca se muestra: la oferta se omite y, si no queda ninguna, la búsqueda falla con este mensaje.</summary>
    public const string UnreadablePrice = "Recibimos una respuesta que no pudimos leer. Inténtalo de nuevo en unos segundos.";
}

/// <summary>
/// Buscador de vuelos con las MISMAS reglas que el de la web (§1.1 «se conserva el flujo»): origen y destino de la lista de aeropuertos del BFF (E25),
/// solo ida / ida y vuelta / multidestino, adultos-jóvenes-niños-infantes, cabina, y fechas con mínimo «hoy en la zona del aeropuerto de origen».
/// El BFF vuelve a validar (E03) y es la autoridad. La búsqueda usa la espera por arranque en frío (§2.8) en lugar de un error.
/// </summary>
public sealed partial class SearchViewModel(IBffClient bff, ReadRunner runner, TimeProvider time, Purchase.PurchaseService? purchase = null, Auth.SessionManager? sessions = null, Purchase.INavigator? nav = null) : ObservableObject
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

    [NotifyPropertyChangedFor(nameof(ShowSkeleton))] [NotifyPropertyChangedFor(nameof(ShowWakingMessage))] [NotifyPropertyChangedFor(nameof(IsLoading))] [NotifyPropertyChangedFor(nameof(IsIdle))] [NotifyPropertyChangedFor(nameof(IsSearching))]
    [ObservableProperty] private LoadStage stage = LoadStage.Idle;
    [NotifyPropertyChangedFor(nameof(HasError))] [NotifyPropertyChangedFor(nameof(HasOutcome))]
    [ObservableProperty] private string? errorMessage;
    [NotifyPropertyChangedFor(nameof(HasOutcome))]
    [ObservableProperty] private bool canRetry;
    [NotifyPropertyChangedFor(nameof(HasValidationMessage))]
    [ObservableProperty] private string? validationMessage;
    [NotifyPropertyChangedFor(nameof(HasEmpty))] [NotifyPropertyChangedFor(nameof(HasOutcome))]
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
    /// <summary>Hay algo que mostrar tras buscar (error, aviso de sin vuelos, reintento o ofertas): la sección aparece solo entonces.</summary>
    public bool HasOutcome => HasError || HasEmpty || CanRetry || Results.Count > 0;
    public bool IsSearching => ShowSkeleton || ShowWakingMessage;
    public string WakingText => Texts.Waking;
    public string PassengersSummary => PassengersLabel(Adults, Youths, Children, Infants);

    private CancellationTokenSource? cancel;
    private bool updating;

    partial void OnAdultsChanged(int value) { RefreshPassengers(); SyncText(ref adultsText, value, nameof(AdultsText)); }
    partial void OnYouthsChanged(int value) { RefreshPassengers(); SyncText(ref youthsText, value, nameof(YouthsText)); }
    partial void OnChildrenChanged(int value) { RefreshPassengers(); SyncText(ref childrenText, value, nameof(ChildrenText)); }
    partial void OnInfantsChanged(int value) { RefreshPassengers(); SyncText(ref infantsText, value, nameof(InfantsText)); }
    private void RefreshPassengers() { PassengersError = SearchRules.PassengersError(Adults, Youths, Children, Infants); OnPropertyChanged(nameof(PassengersLine)); }
    /// <summary>«1 pasajero · Las fechas son las del aeropuerto de salida.» (el total cuenta a los infantes, como en la web).</summary>
    public string PassengersLine => $"{Adults + Youths + Children + Infants} {(Adults + Youths + Children + Infants == 1 ? "pasajero" : "pasajeros")} · Las fechas son las del aeropuerto de salida.";

    // Los recuadros numéricos de la web (adultos, jóvenes, niños, infantes) son campos de texto: lo escrito se convierte con las reglas de la web y el recuadro se
    // normaliza al salir de él. El texto no se reescribe mientras se escribe (borrar el 0 para teclear otro número debe poder hacerse).
    private string adultsText = "1", youthsText = "0", childrenText = "0", infantsText = "0";
    public string AdultsText { get => adultsText; set { if (SetProperty(ref adultsText, value)) Adults = SearchRules.ParseCount(value); } }
    public string YouthsText { get => youthsText; set { if (SetProperty(ref youthsText, value)) Youths = SearchRules.ParseCount(value); } }
    public string ChildrenText { get => childrenText; set { if (SetProperty(ref childrenText, value)) Children = SearchRules.ParseCount(value); } }
    public string InfantsText { get => infantsText; set { if (SetProperty(ref infantsText, value)) Infants = SearchRules.ParseCount(value); } }
    private void SyncText(ref string field, int value, string property)
    {
        if (SearchRules.ParseCount(field) == value) return;
        field = value.ToString(CultureInfo.InvariantCulture);
        OnPropertyChanged(property);
    }
    /// <summary>Al salir de un recuadro numérico: «», «007» o «2,5» pasan a ser lo que la web mostraría (0, 7, 2).</summary>
    public void NormalizeCounts()
    {
        AdultsText = Adults.ToString(CultureInfo.InvariantCulture); YouthsText = Youths.ToString(CultureInfo.InvariantCulture);
        ChildrenText = Children.ToString(CultureInfo.InvariantCulture); InfantsText = Infants.ToString(CultureInfo.InvariantCulture);
    }

    // ---- Destinos destacados (la fila de la web: rutas por origen, sin precios) ----

    private static readonly IReadOnlyList<OriginOption> origins = BrandContent.FeaturedOrigins.Select(iata => new OriginOption(iata, BrandContent.OriginCities[iata])).ToList();
    private readonly Dictionary<string, IReadOnlyList<FeaturedCard>> featuredByOrigin = [];
    [NotifyPropertyChangedFor(nameof(FeaturedCards))]
    [ObservableProperty] private OriginOption selectedFeaturedOrigin = origins[0];
    public IReadOnlyList<OriginOption> FeaturedOrigins => origins;
    public IReadOnlyList<FeaturedCard> FeaturedCards
    {
        get
        {
            var origin = SelectedFeaturedOrigin ?? origins[0];
            if (!featuredByOrigin.TryGetValue(origin.Iata, out var cards))
                featuredByOrigin[origin.Iata] = cards = BrandContent.FeaturedRoutes[origin.Iata].Select(route => new FeaturedCard(route, origin.City, r => Prefill(origin.Iata, r.Destination)) { ImageHeight = featuredImageHeight }).ToList();
            return cards;
        }
    }
    private double featuredImageHeight = 240;
    /// <summary>La pantalla informa el ancho útil de una tarjeta: la foto mide 3/4 de él.</summary>
    public void SetFeaturedCardWidth(double width)
    {
        if (width <= 0) return;
        featuredImageHeight = Math.Round(width * 3 / 4);
        foreach (var card in featuredByOrigin.Values.SelectMany(list => list)) card.ImageHeight = featuredImageHeight;
    }
    /// <summary>La nota bajo las tarjetas, igual que en la web (con el crédito de la foto del encabezado).</summary>
    public string FeaturedHint { get; } = $"Cada tarjeta abre el buscador con la ruta elegida; elige la fecha para ver vuelos y precios. Foto del encabezado: {BrandContent.Photos.First(p => p.Key == BrandContent.HeroPhoto).Author}, {BrandContent.Photos.First(p => p.Key == BrandContent.HeroPhoto).License}.";

    /// <summary>La pantalla debe llevar al buscador (la tarjeta ya rellenó origen y destino).</summary>
    public event Action? PrefillApplied;
    private (string Origin, string Destination)? pendingPrefill;

    /// <summary>
    /// «Buscar desde …» de una tarjeta: pone origen y destino en el primer tramo (en ida y vuelta el regreso se invierte solo) y conserva las fechas, como en la web.
    /// No lanza la búsqueda. Si los aeropuertos aún no llegaron, se aplica en cuanto lleguen.
    /// </summary>
    public void Prefill(string origin, string destination)
    {
        pendingPrefill = (origin, destination);
        if (!AirportsReady || Legs.Count == 0) { _ = LoadAirportsAsync(); return; }
        ApplyPrefill();
    }

    private void ApplyPrefill()
    {
        if (pendingPrefill is not { } wanted) return;
        pendingPrefill = null;
        var from = Airports.FirstOrDefault(a => a.Iata == wanted.Origin); var to = Airports.FirstOrDefault(a => a.Iata == wanted.Destination);
        if (from is null || to is null || Legs.Count == 0) return;
        ValidationMessage = null;
        var first = Legs[0];
        first.Origin = from; first.Destination = to; // OnLegChanged invierte el regreso en ida y vuelta y recalcula los mínimos
        PrefillApplied?.Invoke();
    }

    /// <summary>«2 adultos, 1 niño» (igual que la web).</summary>
    public static string PassengersLabel(int adults, int youths, int children, int infants)
    {
        static string? Part(int count, string one, string many) => count > 0 ? $"{count} {(count == 1 ? one : many)}" : null;
        return string.Join(", ", new[] { Part(adults, "adulto", "adultos"), Part(youths, "joven", "jóvenes"), Part(children, "niño", "niños"), Part(infants, "infante", "infantes") }.Where(p => p is not null));
    }

    // ---- Aeropuertos (E25) ----

    private Task? airportsLoad;

    /// <summary>
    /// Carga la lista de aeropuertos del BFF (la misma tabla de la web). Es una lectura: usa la espera por arranque en frío.
    /// De un solo vuelo: si ya hay una carga en curso (la pantalla se abre y una tarjeta se toca a la vez), todos esperan la misma.
    /// </summary>
    [RelayCommand]
    public Task LoadAirportsAsync() => AirportsReady ? Task.CompletedTask : airportsLoad is { IsCompleted: false } running ? running : airportsLoad = LoadAirportsCoreAsync();

    private async Task LoadAirportsCoreAsync()
    {
        AirportsRequested = true; AirportsError = null;
        try
        {
            var response = await runner.RunAsync(ct => bff.AirportsAsync(ct), progress: null, CancellationToken.None).ConfigureAwait(true);
            Airports = response.Airports;
            if (Legs.Count == 0) StartDefaultLegs();
            ApplyPrefill();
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
            leg.DateLabel = Trip == TripType.MultiCity ? "Fecha" : leg.Title;
            leg.Grouped = Trip == TripType.MultiCity;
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

    private PassengerCounts searchedCounts = new(1);

    // ---- Comprar: elegir una oferta ----
    /// <summary>La compra exige sesión; buscar sigue siendo público. Sin sesión se abre el acceso y, al entrar, se vuelve a la oferta elegida.</summary>
    [RelayCommand]
    private async Task ChooseOfferAsync(OfferRow row)
    {
        if (purchase is null || nav is null) return;
        Purchase.BeginResult begun;
        try { begun = await purchase.BeginAsync(row.Offer, searchedCounts).ConfigureAwait(true); }
        catch (Purchase.StaleOperationException) { return; }
        // Una compra anterior sin resolver se resuelve ANTES de empezar otra (E09 con el hold original): nunca se retiene otra ni se manda otro pago a ciegas.
        if (!begun.Started)
        {
            ErrorMessage = begun.Message; Stage = LoadStage.Failed; CanRetry = false;
            if (begun.Kind == Purchase.BeginKind.PreviousConfirmed) await nav.GoToAsync(Purchase.Routes.Confirmation).ConfigureAwait(true);
            else if (begun.Kind == Purchase.BeginKind.Blocked && purchase.Session.Machine.Unresolved) await nav.GoToAsync(Purchase.Routes.Payment).ConfigureAwait(true);
            return;
        }
        if (sessions is { IsSignedIn: false }) { purchase.Session.AwaitingLogin = true; await nav.GoToAsync(Purchase.Routes.Login).ConfigureAwait(true); return; }
        purchase.Session.AwaitingLogin = false;
        await nav.GoToAsync(Purchase.Routes.Offer).ConfigureAwait(true);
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
        ErrorMessage = null; EmptyMessage = null; CanRetry = false; Results.Clear(); OnPropertyChanged(nameof(HasOutcome));
        var itineraries = Legs.Select(leg => new ItineraryQuery(leg.Origin!.Iata, leg.Destination!.Iata, DateOnly.FromDateTime(leg.Date).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))).ToList();
        var request = new SearchRequest(itineraries, new PassengerCounts(Adults, Youths == 0 ? null : Youths, Children == 0 ? null : Children, Infants == 0 ? null : Infants));
        var correlation = Guid.NewGuid().ToString(); // una búsqueda = una intención de negocio
        var counts = request.Passengers; // con estos pasajeros se calcularon los precios de lo que se muestra
        var progress = new Progress<LoadStage>(value => { if (!token.IsCancellationRequested) Stage = value; });
        try
        {
            var response = await runner.RunAsync(ct => bff.SearchAsync(request, correlation, ct), progress, token).ConfigureAwait(true);
            // La cabina solo filtra lo que se muestra (el servicio no busca por cabina): una oferta sirve si TODOS sus tramos tienen tarifa en esa cabina.
            var shown = response.Offers.Where(o => SelectedCabin.Value is null || HasCabin(o, SelectedCabin.Value)).ToList();
            searchedCounts = counts;
            foreach (var offer in shown.Where(OfferFormatter.IsReadable)) Results.Add(OfferFormatter.Row(offer));
            if (shown.Count > 0 && Results.Count == 0) { Stage = LoadStage.Failed; CanRetry = true; ErrorMessage = Texts.UnreadablePrice; return; }
            if (Results.Count == 0) EmptyMessage = Texts.NoResults;
            OnPropertyChanged(nameof(HasOutcome));
            Stage = LoadStage.Idle;
        }
        catch (OperationCanceledException) { Stage = LoadStage.Idle; }
        catch (BffException ex)
        {
            Stage = LoadStage.Failed;
            CanRetry = ex.Retryable || ex.Warming;
            // El servidor es la autoridad: si rechaza el formulario, se muestra el mensaje de su campo (en español, sin repetir lo escrito).
            var fieldMessage = ex.Fields.Select(f => f.Message).FirstOrDefault(m => !string.IsNullOrEmpty(m));
            ErrorMessage = Texts.AsksForLongWait(ex, runner.Options.ColdRetryBudget) ? Texts.WaitBeforeRetrying(ex.RetryAfterSeconds!.Value)
                : ex.Warming ? "El servicio sigue despertando. Intenta de nuevo en unos segundos." : fieldMessage ?? ex.Message;
        }
    }

    public static bool HasCabin(Offer offer, string cabin) => offer.Itineraries.All(i => i.PricingOptions.Any(p => p.CabinClass == cabin));

    [RelayCommand] private void Cancel() { cancel?.Cancel(); Stage = LoadStage.Idle; }
}

public static class OfferFormatter
{
    /// <summary>Una oferta solo se muestra si todos sus importes se pueden interpretar (MOVIL #6, H6.4).</summary>
    public static bool IsReadable(Offer offer) => offer.GrandTotal.TryAmount(out _)
        && offer.Itineraries.SelectMany(i => i.PricingOptions).All(p => (p.ExtraCheckedBaggagePrice?.TryAmount(out _) ?? true) && (p.PricePerPassengerType?.All(t => t.Price.TryAmount(out _)) ?? true));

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
