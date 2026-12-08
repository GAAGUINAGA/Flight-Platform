using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;
using FlightPlatform.Mobile.Core.ViewModels;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

public class SearchRulesTests
{
    [Theory]
    [InlineData("America/Guayaquil", "2026-12-02T03:00:00Z", "2026-12-01")] // Quito: UTC-5
    [InlineData("Europe/Madrid", "2026-12-02T03:00:00Z", "2026-12-02")] // Madrid: UTC+1
    [InlineData("Pacific/Galapagos", "2026-12-02T04:30:00Z", "2026-12-01")] // Galápagos: UTC-6
    [InlineData("America/New_York", "2026-12-02T04:30:00Z", "2026-12-01")]
    [InlineData(null, "2026-12-02T04:59:00Z", "2026-12-01")] // sin origen elegido: Quito, como la web
    [InlineData("Zona/Inexistente", "2026-12-02T03:00:00Z", "2026-12-02")] // zona desconocida: UTC (igual que el backend)
    public void TodayIsTheDateInTheAirportZoneNotThePhones(string? zone, string instant, string expected) =>
        Assert.Equal(DateOnly.Parse(expected), SearchRules.TodayAt(zone, DateTimeOffset.Parse(instant)));

    [Theory]
    [InlineData(1, 0, 0, 0, null)]
    [InlineData(4, 2, 1, 2, null)] // 9 con los infantes: es el máximo (la web los cuenta en el total)
    [InlineData(0, 0, 0, 0, "Debe viajar al menos un adulto.")]
    [InlineData(1, 0, 0, 2, "Cada infante debe viajar con un adulto.")]
    [InlineData(5, 2, 1, 2, "Puedes buscar hasta 9 pasajeros.")]
    [InlineData(1, -1, 0, 0, "Revisa la cantidad de pasajeros.")]
    public void PassengerCountsFollowTheWebRules(int adults, int youths, int children, int infants, string? expected) =>
        Assert.Equal(expected, SearchRules.PassengersError(adults, youths, children, infants));

    [Theory]
    [InlineData("", 0)] [InlineData(null, 0)] [InlineData("abc", 0)] [InlineData("0", 0)] [InlineData("007", 7)] [InlineData("2,5", 0)] [InlineData("2.5", 2)] [InlineData("-3", 0)] [InlineData("9", 9)] [InlineData("1000", 99)]
    public void TheCountBoxesParseLikeTheWebDoes(string? text, int expected) => Assert.Equal(expected, SearchRules.ParseCount(text)); // Math.max(0, Math.trunc(Number(v) || 0)): «2,5» no es número en JS

    [Fact]
    public void ThereIsNoMaximumDateLikeTheWeb() => Assert.Equal(6, SearchRules.MaxLegs); // el máximo es de tramos y pasajeros; las fechas no tienen tope
}

public class SearchViewModelTests
{
    private static readonly AirportInfo Uio = new("UIO", "Quito", "Mariscal Sucre", "Ecuador", "America/Guayaquil");
    private static readonly AirportInfo Gye = new("GYE", "Guayaquil", "José Joaquín de Olmedo", "Ecuador", "America/Guayaquil");
    private static readonly AirportInfo Cue = new("CUE", "Cuenca", "Mariscal La Mar", "Ecuador", "America/Guayaquil");
    private static readonly AirportInfo Gps = new("GPS", "Baltra (Galápagos)", "Seymour", "Ecuador", "Pacific/Galapagos");
    private static readonly AirportInfo Mad = new("MAD", "Madrid", "Adolfo Suárez Madrid-Barajas", "España", "Europe/Madrid");
    private static readonly AirportInfo[] All = [Cue, Gps, Gye, Mad, Uio];

    private sealed class FakeBff(Func<SearchRequest, Task<SearchResponse>> search, Func<Task<AirportsResponse>>? airports = null) : IBffClient
    {
        public List<(SearchRequest Request, string? Correlation)> Searches { get; } = [];
        public int AirportCalls { get; private set; }
        public Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default) { Searches.Add((request, correlationId)); return search(request); }
        public Task<AirportsResponse> AirportsAsync(CancellationToken ct = default) { AirportCalls++; return (airports ?? (() => Task.FromResult(new AirportsResponse(All))))(); }
        public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<MeResponse> MeAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest request, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<SeatMapsResponse> SeatMapsAsync(string offerId, IReadOnlyList<string> segmentIds, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<HoldResponse> CreateHoldAsync(HoldRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<HoldStatusResponse> GetHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
    }

    private static Offer SampleOffer(params string[] cabins) => new("o1", new Airline("GA", "GabatAIR"),
        [new ItineraryOption("i1", 95, 0, [new FlightSegment("s1", "GA101", new("UIO", DateTimeOffset.Parse("2027-01-10T10:00:00-05:00"), null), new("GYE", DateTimeOffset.Parse("2027-01-10T11:35:00-05:00"), null), null, "GA", "GA", null, 95, null)],
            cabins.Select(c => new CabinPricing(c, "Basic", 5, new FareRules(true, false), null, null)).ToList())],
        new Money("USD", "120.00"));

    private static async Task<(SearchViewModel Vm, FakeBff Bff, FakeTimeProvider Time)> MakeAsync(Func<SearchRequest, Task<SearchResponse>>? search = null, Func<Task<AirportsResponse>>? airports = null)
    {
        var time = T.Time(); var tracker = new FirstContactTracker(time); tracker.MarkOk();
        var bff = new FakeBff(search ?? (_ => Task.FromResult(new SearchResponse(0, []))), airports);
        var vm = new SearchViewModel(bff, new ReadRunner(time, tracker, jitter: () => 0.5), time);
        await vm.LoadAirportsAsync();
        return (vm, bff, time);
    }

    private static DateOnly D(LegViewModel leg) => DateOnly.FromDateTime(leg.Date);

    // ---- Aeropuertos y valores iniciales ----

    [Fact]
    public async Task AirportsComeFromTheBffAndTheFormStartsLikeTheWeb()
    {
        var (vm, bff, _) = await MakeAsync();
        Assert.Equal(1, bff.AirportCalls); Assert.True(vm.AirportsReady); Assert.Equal(5, vm.Airports.Count);
        Assert.Equal(TripType.RoundTrip, vm.Trip); Assert.Equal(2, vm.Legs.Count);
        Assert.Equal("UIO", vm.Legs[0].Origin!.Iata); Assert.Equal("GPS", vm.Legs[0].Destination!.Iata);
        Assert.Equal("GPS", vm.Legs[1].Origin!.Iata); Assert.Equal("UIO", vm.Legs[1].Destination!.Iata);
        Assert.Equal(new DateOnly(2026, 12, 15), D(vm.Legs[0])); Assert.Equal(new DateOnly(2026, 12, 22), D(vm.Legs[1])); // hoy (1 dic) + 14 y + 21
        Assert.Equal("Quito (UIO)", vm.Legs[0].Origin!.Label);
        Assert.Equal(1, vm.Adults); Assert.Null(vm.SelectedCabin.Value);
        await vm.LoadAirportsAsync(); Assert.Equal(1, bff.AirportCalls); // ya cargada: no vuelve a pedirla
    }

    [Fact]
    public async Task IfTheAirportsCannotBeLoadedTheFormIsNotUsableAndRetryWorks()
    {
        var fail = true;
        var (vm, _, _) = await MakeAsync(airports: () => fail ? throw new BffException("INTERNAL", "INTERNAL", "Ocurrió un error inesperado. Inténtalo de nuevo.", false) : Task.FromResult(new AirportsResponse(All)));
        Assert.False(vm.AirportsReady); Assert.True(vm.HasAirportsError); Assert.Empty(vm.Legs);
        await vm.SearchCommand.ExecuteAsync(null); Assert.Empty(vm.Results); // sin aeropuertos no hay búsqueda
        fail = false; await vm.LoadAirportsAsync();
        Assert.True(vm.AirportsReady); Assert.False(vm.HasAirportsError); Assert.Equal(2, vm.Legs.Count);
    }

    // ---- Tipo de viaje y tramos ----

    [Fact]
    public async Task RoundTripReturnIsAlwaysTheInverseLeg()
    {
        var (vm, _, _) = await MakeAsync();
        vm.Legs[0].Origin = Gye; vm.Legs[0].Destination = Cue;
        Assert.Equal("CUE", vm.Legs[1].Origin!.Iata); Assert.Equal("GYE", vm.Legs[1].Destination!.Iata);
        Assert.False(vm.Legs[1].ShowRoute); Assert.True(vm.Legs[0].ShowRoute);
        Assert.Equal(["Ida", "Vuelta"], vm.Legs.Select(l => l.Title));
    }

    [Fact]
    public async Task OneWayKeepsTheFirstLegAndGoingBackBuildsTheInverseReturn()
    {
        var (vm, _, _) = await MakeAsync();
        vm.SelectOneWayCommand.Execute(null);
        Assert.Equal(TripType.OneWay, vm.Trip); Assert.Single(vm.Legs); Assert.Equal("UIO", vm.Legs[0].Origin!.Iata);
        vm.SelectRoundTripCommand.Execute(null);
        Assert.Equal(2, vm.Legs.Count); Assert.Equal("GPS", vm.Legs[1].Origin!.Iata); Assert.Equal("UIO", vm.Legs[1].Destination!.Iata);
    }

    [Fact]
    public async Task MultiCityAllowsTwoToSixLegsAndNoMore()
    {
        var (vm, _, _) = await MakeAsync();
        vm.SelectMultiCityCommand.Execute(null);
        Assert.Equal(2, vm.Legs.Count); Assert.Equal(["Tramo 1", "Tramo 2"], vm.Legs.Select(l => l.Title));
        Assert.True(vm.Legs.All(l => l.ShowRoute)); Assert.Equal("GPS", vm.Legs[1].Origin!.Iata);
        Assert.False(vm.Legs[0].CanRemove); // con dos tramos no se puede quitar ninguno
        while (vm.CanAddLeg) vm.AddLegCommand.Execute(null);
        Assert.Equal(SearchRules.MaxLegs, vm.Legs.Count); Assert.False(vm.CanAddLeg);
        vm.AddLegCommand.Execute(null); Assert.Equal(SearchRules.MaxLegs, vm.Legs.Count);
        vm.RemoveLegCommand.Execute(vm.Legs[2]); Assert.Equal(5, vm.Legs.Count); Assert.Equal("Tramo 3", vm.Legs[2].Title);
        while (vm.Legs.Count > 2) vm.RemoveLegCommand.Execute(vm.Legs[1]);
        vm.RemoveLegCommand.Execute(vm.Legs[1]); Assert.Equal(2, vm.Legs.Count);
    }

    // ---- Fechas ----

    [Fact]
    public async Task MinimumDateIsTodayInTheOriginAirportZone()
    {
        var (vm, _, time) = await MakeAsync();
        time.SetUtcNow(DateTimeOffset.Parse("2026-12-02T03:00:00Z")); // en Quito aún es 1 dic; en Madrid ya es 2 dic
        vm.Legs[0].Origin = Mad;
        Assert.Equal(new DateOnly(2026, 12, 2), DateOnly.FromDateTime(vm.Legs[0].MinimumDate));
        vm.Legs[0].Origin = Uio;
        Assert.Equal(new DateOnly(2026, 12, 1), DateOnly.FromDateTime(vm.Legs[0].MinimumDate));
    }

    [Fact]
    public async Task TheReturnCannotBeBeforeTheOutboundAndItsMinimumFollowsIt()
    {
        var (vm, _, _) = await MakeAsync();
        vm.Legs[0].Date = new DateTime(2026, 12, 30);
        Assert.Equal(new DateTime(2026, 12, 30), vm.Legs[1].MinimumDate); Assert.Equal(new DateTime(2026, 12, 30), vm.Legs[1].Date); // la vuelta sube con la ida
        vm.Legs[1].Date = new DateTime(2026, 12, 20); // intento de poner la vuelta antes de la ida
        Assert.Equal(new DateTime(2026, 12, 30), vm.Legs[1].Date);
    }

    [Fact]
    public async Task APastDateFromAStaleFormIsRejectedBeforeCallingTheBff()
    {
        var (vm, bff, time) = await MakeAsync();
        time.Advance(TimeSpan.FromDays(30)); // la app quedó abierta: las fechas ya pasaron
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal("La fecha ya pasó en el aeropuerto de origen.", vm.ValidationMessage); Assert.Equal("La fecha ya pasó en el aeropuerto de origen.", vm.Legs[0].Error);
        Assert.Empty(bff.Searches);
    }

    [Fact]
    public async Task NoMaximumDateIsEnforced()
    {
        var (vm, bff, _) = await MakeAsync(_ => Task.FromResult(new SearchResponse(0, [])));
        vm.SelectOneWayCommand.Execute(null);
        vm.Legs[0].Date = new DateTime(2031, 6, 1);
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Null(vm.ValidationMessage); Assert.Equal("2031-06-01", Assert.Single(bff.Searches).Request.Itineraries[0].DepartureDate);
    }

    // ---- Auditoría MOVIL #6: lo que la app nunca muestra y la espera acotada ----

    [Fact]
    public async Task AnOfferWhosePriceCannotBeInterpretedIsNeverShown()
    {
        var bad = SampleOffer("ECONOMY") with { OfferId = "malo", GrandTotal = new Money("USD", "abc") };
        var (vm, _, _) = await MakeAsync(_ => Task.FromResult(new SearchResponse(2, [bad, SampleOffer("ECONOMY")])));
        await vm.SearchCommand.ExecuteAsync(null);
        var row = Assert.Single(vm.Results); Assert.Equal("USD 120.00", row.Price); Assert.DoesNotContain(vm.Results, r => r.Price.Contains("abc"));
    }

    [Fact]
    public async Task IfNoPriceCanBeInterpretedTheSearchFailsWithAMessageInsteadOfShowingGarbage()
    {
        var bad = SampleOffer("ECONOMY") with { GrandTotal = new Money("USD", "1e3") };
        var (vm, _, _) = await MakeAsync(_ => Task.FromResult(new SearchResponse(1, [bad])));
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Empty(vm.Results); Assert.Equal(LoadStage.Failed, vm.Stage); Assert.True(vm.CanRetry); Assert.Equal(Texts.UnreadablePrice, vm.ErrorMessage);
    }

    [Theory]
    [InlineData(3600, "El servicio está muy ocupado. Vuelve a intentarlo en unos 60 minutos.")]
    [InlineData(91, "El servicio está ocupado. Vuelve a intentarlo en unos 91 segundos.")]
    public async Task ARetryAfterBeyondTheWindowShowsTheWaitMessageAndDoesNotRetryByItself(int seconds, string message)
    {
        var calls = 0;
        var (vm, _, _) = await MakeAsync(_ => { calls++; throw new BffException("RATE_LIMIT_EXCEEDED", "RATE_LIMITED", "Hiciste demasiadas solicitudes.", true, seconds); });
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(1, calls); Assert.Equal(LoadStage.Failed, vm.Stage); Assert.Equal(message, vm.ErrorMessage); Assert.True(vm.CanRetry);
    }

    // ---- Validación ----

    [Fact]
    public async Task MissingOrEqualAirportsAreRejectedPerLeg()
    {
        var (vm, bff, _) = await MakeAsync();
        vm.SelectMultiCityCommand.Execute(null);
        vm.Legs[0].Origin = null; vm.Legs[1].Destination = vm.Legs[1].Origin;
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal("Elige el aeropuerto de origen.", vm.Legs[0].Error); Assert.Equal("El destino debe ser distinto del origen.", vm.Legs[1].Error);
        Assert.Equal("Elige el aeropuerto de origen.", vm.ValidationMessage); Assert.Empty(bff.Searches);
    }

    [Theory]
    [InlineData(0, 0, 0, 0, "Debe viajar al menos un adulto.")]
    [InlineData(1, 0, 0, 2, "Cada infante debe viajar con un adulto.")]
    [InlineData(5, 2, 1, 2, "Puedes buscar hasta 9 pasajeros.")]
    public async Task PassengerRulesBlockTheSearchWithTheWebMessages(int adults, int youths, int children, int infants, string message)
    {
        var (vm, bff, _) = await MakeAsync();
        (vm.Adults, vm.Youths, vm.Children, vm.Infants) = (adults, youths, children, infants);
        Assert.Equal(message, vm.PassengersError); Assert.True(vm.HasPassengersError);
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(message, vm.ValidationMessage); Assert.Empty(bff.Searches);
    }

    [Fact]
    public async Task PassengersSummaryReadsLikeTheWeb()
    {
        var (vm, _, _) = await MakeAsync();
        (vm.Adults, vm.Youths, vm.Children, vm.Infants) = (2, 1, 1, 1);
        Assert.Equal("2 adultos, 1 joven, 1 niño, 1 infante", vm.PassengersSummary);
    }

    // ---- Búsqueda ----

    [Fact]
    public async Task ARoundTripSearchSendsBothLegsWithIataCodesAndTheCounts()
    {
        var (vm, bff, _) = await MakeAsync(_ => Task.FromResult(new SearchResponse(1, [SampleOffer("ECONOMY")])));
        vm.Adults = 2; vm.Children = 1;
        await vm.SearchCommand.ExecuteAsync(null);
        var (request, correlation) = Assert.Single(bff.Searches);
        Assert.Equal(["UIO-GPS-2026-12-15", "GPS-UIO-2026-12-22"], request.Itineraries.Select(i => $"{i.Origin}-{i.Destination}-{i.DepartureDate}"));
        Assert.Equal(new PassengerCounts(2, null, 1, null), request.Passengers); Assert.False(string.IsNullOrEmpty(correlation));
        var json = System.Text.Json.JsonSerializer.Serialize(request, BffClient.Json);
        Assert.DoesNotContain("price", json, StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("amount", json, StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("youths", json);
        var row = Assert.Single(vm.Results);
        Assert.Equal("UIO → GYE", row.Route); Assert.Equal("10:00 → 11:35", row.Times); Assert.Equal("USD 120.00", row.Price);
        Assert.Contains("1 h 35 min", row.Details); Assert.Contains("Directo", row.Details); Assert.Equal(LoadStage.Idle, vm.Stage);
    }

    [Fact]
    public async Task TheCabinOnlyFiltersWhatIsShownAndAllLegsMustHaveIt()
    {
        var both = SampleOffer("ECONOMY", "BUSINESS"); var economyOnly = SampleOffer("ECONOMY") with { OfferId = "o2" };
        var (vm, bff, _) = await MakeAsync(_ => Task.FromResult(new SearchResponse(2, [both, economyOnly])));
        vm.SelectedCabin = SearchViewModel.Cabins.Single(c => c.Value == "BUSINESS");
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(["o1"], vm.Results.Select(r => r.OfferId));
        Assert.DoesNotContain("BUSINESS", System.Text.Json.JsonSerializer.Serialize(bff.Searches[0].Request, BffClient.Json)); // el servicio no busca por cabina
        vm.SelectedCabin = SearchViewModel.Cabins[0];
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(2, vm.Results.Count);
    }

    [Fact]
    public async Task NoResultsShowsAFriendlyMessageNotAnError()
    {
        var (vm, _, _) = await MakeAsync();
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(Texts.NoResults, vm.EmptyMessage); Assert.Null(vm.ErrorMessage);
    }

    [Fact]
    public async Task TheServerRemainsTheAuthorityAndItsFieldMessageIsShown()
    {
        var field = new FieldError("itineraries.0.departureDate", "itineraries.0.departureDate", "itineraries.0.departureDate", Reason: "OUT_OF_RANGE", Message: "La fecha ya pasó en el aeropuerto de origen.");
        var (vm, _, _) = await MakeAsync(_ => throw new BffException("VALIDATION_FAILED", "VALIDATION", "Revisa los datos ingresados.", false, fields: [field]));
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal(LoadStage.Failed, vm.Stage); Assert.Equal("La fecha ya pasó en el aeropuerto de origen.", vm.ErrorMessage); Assert.False(vm.CanRetry);
    }

    [Fact]
    public async Task AServerErrorOffersRetryOnlyWhenRetryable()
    {
        var (vm, _, _) = await MakeAsync(_ => throw new BffException("VALIDATION_FAILED", "VALIDATION", "Revisa los datos ingresados.", false));
        await vm.SearchCommand.ExecuteAsync(null);
        Assert.Equal("Revisa los datos ingresados.", vm.ErrorMessage); Assert.False(vm.CanRetry);

        var (vm2, _, time2) = await MakeAsync(_ => throw new BffException("RATE_LIMIT_EXCEEDED", "RATE_LIMITED", "Espera.", true, 1));
        var task = vm2.SearchCommand.ExecuteAsync(null);
        await T.Drive(task.ContinueWith(_ => 0), time2);
        Assert.True(vm2.CanRetry); Assert.Equal(LoadStage.Failed, vm2.Stage);
    }

    // ---- Recuadros numéricos, destinos destacados y relleno (la pantalla de inicio igual a la web) ----

    [Fact]
    public async Task TheCountBoxesAreTextLikeTheWebAndNormalizeWhenLeft()
    {
        var (vm, _, _) = await MakeAsync();
        vm.AdultsText = ""; Assert.Equal(0, vm.Adults); Assert.Equal("Debe viajar al menos un adulto.", vm.PassengersError); Assert.Equal("", vm.AdultsText); // no se reescribe mientras se teclea
        vm.AdultsText = "2"; vm.InfantsText = "3"; Assert.Equal("Cada infante debe viajar con un adulto.", vm.PassengersError);
        vm.InfantsText = "007"; vm.NormalizeCounts(); Assert.Equal("7", vm.InfantsText); Assert.Equal(7, vm.Infants);
        vm.AdultsText = "5"; vm.YouthsText = "2"; vm.ChildrenText = "1"; vm.InfantsText = "2"; Assert.Equal("Puedes buscar hasta 9 pasajeros.", vm.PassengersError); // 10 con los infantes
        Assert.Equal("10 pasajeros · Las fechas son las del aeropuerto de salida.", vm.PassengersLine);
    }

    [Fact]
    public async Task ChangingTheCountsInCodeUpdatesTheBoxesAndTheSummaryLine()
    {
        var (vm, _, _) = await MakeAsync();
        Assert.Equal("1 pasajero · Las fechas son las del aeropuerto de salida.", vm.PassengersLine);
        vm.Adults = 2; vm.Children = 1;
        Assert.Equal("2", vm.AdultsText); Assert.Equal("1", vm.ChildrenText); Assert.Equal("3 pasajeros · Las fechas son las del aeropuerto de salida.", vm.PassengersLine);
    }

    [Fact]
    public async Task FeaturedDestinationsAreTheWebsRoutesPerOriginWithoutPrices()
    {
        var (vm, _, _) = await MakeAsync();
        Assert.Equal(["Quito", "Guayaquil"], vm.FeaturedOrigins.Select(o => o.ToString()));
        Assert.Equal(["Baltra (Galápagos)", "Cuenca", "Guayaquil", "Lima"], vm.FeaturedCards.Select(c => c.City));
        Assert.All(vm.FeaturedCards, c => { Assert.Equal("Buscar desde Quito", c.ActionText); Assert.EndsWith(c.City, c.AccessibleName); Assert.StartsWith("photo_", c.Photo); });
        vm.SelectedFeaturedOrigin = vm.FeaturedOrigins[1];
        Assert.Equal(["Baltra (Galápagos)", "Quito", "Cuenca", "Bogotá"], vm.FeaturedCards.Select(c => c.City));
        Assert.Contains("Foto del encabezado: Rillke, CC BY-SA 3.0.", vm.FeaturedHint);
        vm.SetFeaturedCardWidth(352); Assert.All(vm.FeaturedCards, c => Assert.Equal(264, c.ImageHeight)); // 4:3
    }

    [Fact]
    public async Task ACardFillsTheFormKeepingTheDatesAndTheReturnLegFollows()
    {
        var (vm, _, _) = await MakeAsync();
        var ida = D(vm.Legs[0]); var vuelta = D(vm.Legs[1]); var applied = 0; vm.PrefillApplied += () => applied++;
        vm.FeaturedCards.First(c => c.City == "Cuenca").PickCommand.Execute(null);
        Assert.Equal("UIO", vm.Legs[0].Origin!.Iata); Assert.Equal("CUE", vm.Legs[0].Destination!.Iata);
        Assert.Equal("CUE", vm.Legs[1].Origin!.Iata); Assert.Equal("UIO", vm.Legs[1].Destination!.Iata); // el regreso es el tramo inverso
        Assert.Equal(ida, D(vm.Legs[0])); Assert.Equal(vuelta, D(vm.Legs[1])); Assert.Equal(1, applied);
        Assert.Empty(vm.Results); // rellena el buscador, no lanza la búsqueda
    }

    [Fact]
    public async Task ACardTappedBeforeTheAirportsArriveIsAppliedWhenTheyDo()
    {
        var gate = new TaskCompletionSource<AirportsResponse>();
        var time = T.Time(); var tracker = new FirstContactTracker(time); tracker.MarkOk();
        var bff = new FakeBff(_ => Task.FromResult(new SearchResponse(0, [])), () => gate.Task);
        var vm = new SearchViewModel(bff, new ReadRunner(time, tracker, jitter: () => 0.5), time);
        var loading = vm.LoadAirportsAsync();
        vm.Prefill("UIO", "LIM"); // aún no hay lista: queda pendiente
        Assert.Empty(vm.Legs);
        gate.SetResult(new AirportsResponse([.. All, new AirportInfo("LIM", "Lima", "Jorge Chávez", "Perú", "America/Lima")]));
        await loading;
        Assert.Equal(2, vm.Legs.Count); Assert.Equal(1, bff.AirportCalls); // una sola carga, aunque se pidió dos veces
        Assert.Equal("LIM", vm.Legs[0].Destination!.Iata); Assert.Equal("UIO", vm.Legs[0].Origin!.Iata);
    }

    [Fact]
    public async Task TheLegsLabelTheirDatesLikeTheWebAndGroupOnlyInMultiCity()
    {
        var (vm, _, _) = await MakeAsync();
        Assert.Equal(["Ida", "Vuelta"], vm.Legs.Select(l => l.DateLabel)); Assert.All(vm.Legs, l => Assert.False(l.Grouped));
        vm.SetTrip(TripType.OneWay); Assert.Equal(["Ida"], vm.Legs.Select(l => l.DateLabel));
        vm.SetTrip(TripType.MultiCity); Assert.All(vm.Legs, l => { Assert.Equal("Fecha", l.DateLabel); Assert.True(l.Grouped); });
        Assert.Equal(["Tramo 1", "Tramo 2"], vm.Legs.Select(l => l.Title));
    }
}
