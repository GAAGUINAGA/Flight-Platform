using System.Net;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;
using FlightPlatform.Mobile.Core.Purchase;
using FlightPlatform.Mobile.Core.ViewModels;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>M2 — la compra en el núcleo de la app: intenciones (claves), recuperación, forma de lo que se envía, reloj de la retención y pantallas (modelos de vista).</summary>
public partial class PurchaseTests
{
    internal const string HoldId = "8d0c6f4e-2b1a-4c3d-9e7f-5a6b7c8d9e0f";

    internal sealed class FakeBff : IBffClient
    {
        public List<(string Op, string? Key, string? Correlation, string? Body)> Calls { get; } = [];
        public Func<int, HoldResponse> OnHold { get; set; } = _ => new HoldResponse(HoldId, "HELD", T.Now.AddMinutes(15), 15, new Money("USD", "120.00"));
        public Func<int, HoldStatusResponse> OnStatus { get; set; } = _ => new HoldStatusResponse(HoldId, "HELD", 540, new Money("USD", "120.00"));
        public Func<int, BookingResponse> OnBooking { get; set; } = _ => Booked("COMPLETED");
        /// <summary>Una respuesta que el prueba controla (lenta, perdida): si está, sustituye a <see cref="OnBooking"/>.</summary>
        public Func<Task<BookingResponse>>? OnBookingAsync { get; set; }
        public Func<SeatMapsResponse> OnSeats { get; set; } = () => SeatMaps();
        public Func<ValidatePassengersRequest, ValidatePassengersResponse> OnValidate { get; set; } = _ => new ValidatePassengersResponse(true, []);
        public int Count(string op) => Calls.Count(c => c.Op == op);
        private static string J(object o) => JsonSerializer.Serialize(o, BffClient.Json);

        public Task<HoldResponse> CreateHoldAsync(HoldRequest request, string key, string? correlation = null, CancellationToken ct = default) { Calls.Add(("hold", key, correlation, J(request))); return Run(() => OnHold(Count("hold"))); }
        public Task<HoldStatusResponse> GetHoldAsync(string holdId, string? correlation = null, CancellationToken ct = default) { Calls.Add(("status", null, correlation, holdId)); return Run(() => OnStatus(Count("status"))); }
        public Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? correlation = null, CancellationToken ct = default) { Calls.Add(("release", null, correlation, holdId)); return Task.FromResult(new ReleaseHoldResponse(holdId, true)); }
        public Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string key, string? correlation = null, CancellationToken ct = default) { Calls.Add(("booking", key, correlation, J(request))); return OnBookingAsync is { } slow ? slow() : Run(() => OnBooking(Count("booking"))); }
        public Task<SeatMapsResponse> SeatMapsAsync(string offerId, IReadOnlyList<string> segmentIds, CancellationToken ct = default) { Calls.Add(("seatmaps", null, null, string.Join(',', segmentIds))); return Run(() => OnSeats()); }
        public Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest request, CancellationToken ct = default) { Calls.Add(("validate", null, null, J(request))); return Run(() => OnValidate(request)); }
        public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => Task.FromResult(new PublicConfig("0.1.0", "test", new CheckInWindow(48, 60), false));
        public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<AirportsResponse> AirportsAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<MeResponse> MeAsync(CancellationToken ct = default) => throw new NotSupportedException();
        private static Task<TResult> Run<TResult>(Func<TResult> f) { try { return Task.FromResult(f()); } catch (Exception ex) { return Task.FromException<TResult>(ex); } }
    }

    internal static BffException Err(string code, string category, bool retryable = false, int? retryAfter = null, bool warming = false, IReadOnlyList<FieldError>? fields = null)
        => new(code, category, "mensaje del servidor", retryable, retryAfter, warming, "corr-1", fields);
    internal static BffException Net() => BffException.Network();

    internal static BookingResponse Booked(string outcome, string pnr = "XK7P2Q")
        => new(outcome, new BookingSummary("7c9e6679-7425-40de-944b-e07fc1f90ae7", pnr, outcome == "COMPLETED" ? "CONFIRMED" : "TICKET_ISSUING", new Money("USD", "120.00"), T.Now, HoldId,
            [new BookingItinerary([new BookingSegment("s1", "GA101", new("UIO", DateTimeOffset.Parse("2027-01-10T15:00:00Z")), new("GYE", DateTimeOffset.Parse("2027-01-10T15:55:00Z")))], "i1")], [new BookingPassenger("p1", "ADULT", "Ana", "Pérez", "*******678")]));

    internal static SeatMapsResponse SeatMaps(bool segmentMissing = false)
        => new(new SeatMapsData([new SeatMapEntry("s1", segmentMissing ? null : new SeatMap("s1", [new SeatCabin("ECONOMY", [new SeatRow(12, [new("12A", "AVAILABLE", ["WINDOW"]), new("12B", "AVAILABLE", ["AISLE"]), new("12C", "AVAILABLE", ["AISLE"]), new("12D", "HELD", [])])])]))]),
            segmentMissing ? [new DegradedPart("s1", "GATEWAY_UNAVAILABLE", true)] : []);

    internal static Offer SampleOffer() => new("o1", new Airline("GA", "GabatAIR"),
        [new ItineraryOption("i1", 55, 0, [new FlightSegment("s1", "GA101", new("UIO", DateTimeOffset.Parse("2027-01-10T10:00:00-05:00"), null), new("GYE", DateTimeOffset.Parse("2027-01-10T10:55:00-05:00"), null), null, "GA", "GA", null, 55, null)],
            [new CabinPricing("ECONOMY", "BASIC", 5, new FareRules(true, false), new BaggageAllowance(null, 1, 1), [new PassengerPrice("ADULT", new Money("USD", "60.00")), new PassengerPrice("INFANT", new Money("USD", "0.00"))]),
             new CabinPricing("BUSINESS", "FLEX", 3, new FareRules(true, true), null, [new PassengerPrice("ADULT", new Money("USD", "150.00"))])])], new Money("USD", "60.00"));

    internal sealed class FakeNav : INavigator
    {
        public List<string> Routes { get; } = [];
        public int Backs;
        public Task GoToAsync(string route) { Routes.Add(route); return Task.CompletedTask; }
        public Task BackAsync() { Backs++; return Task.CompletedTask; }
    }

    private sealed class Fixture
    {
        public FakeTimeProvider Time = T.Time();
        public MemoryStore Store = new();
        public FakeBff Bff = new();
        public PurchaseSession Session = new();
        public PurchaseIntents Intents;
        public PurchaseService Service;
        public int Ids;
        public string Sub => "";
        public Fixture(PassengerCounts? counts = null, bool fill = true)
        {
            Intents = new PurchaseIntents(Store, () => $"id-{++Ids}");
            Service = Make(Bff);
            Session.Begin(SampleOffer(), counts ?? new PassengerCounts(1));
            if (fill) foreach (var d in Session.Drafts) Fill(d);
        }
        public PurchaseService Make(IBffClient bff) => new(bff, Session, Intents, Runner(), Time);
        public ReadRunner Runner() { var tracker = new FirstContactTracker(Time); tracker.MarkOk(); return new ReadRunner(Time, tracker, jitter: () => 0.5); }
        public HoldBannerViewModel Banner() => new(Service, Time);
        public PaymentViewModel Payment(PurchaseService? service = null, INavigator? nav = null) => new(service ?? Service, nav ?? new FakeNav(), new HoldBannerViewModel(service ?? Service, Time), Bff, Runner());
        public static void Fill(PassengerDraft d)
        {
            d.FirstName = "  Ana  "; d.LastName = "Pérez"; d.DocumentNumber = "171234567-8"; d.BirthDate = "1990-05-20"; d.Gender = "F"; d.Email = " ana@example.com "; d.PhoneNational = "0987654321";
        }
        public Task<HoldResponse> HoldAsync() => Service.HoldAsync();
        public Task<TResult> Drive<TResult>(Task<TResult> task) => T.Drive(task, Time, TimeSpan.FromSeconds(1));
    }

    // ---- Intenciones: la clave se guarda ANTES de enviar y se reutiliza en el reintento de ESE intento ----
    [Fact]
    public async Task TheKeyIsSavedBeforeSendingAndReusedByTheRetryOfThatAttempt()
    {
        var f = new Fixture();
        string? savedWhenSent = null;
        f.Bff.OnHold = n => { savedWhenSent = f.Store.Values.Values.FirstOrDefault(v => v.Contains("id-1")); if (n == 1) throw Net(); return new HoldResponse(HoldId, "HELD", T.Now, 15, new Money("USD", "120.00")); };
        await Assert.ThrowsAsync<BffException>(() => f.Service.HoldAsync());
        Assert.NotNull(savedWhenSent); // estaba guardada cuando salió la petición
        await f.Service.HoldAsync();
        Assert.Equal(2, f.Bff.Count("hold"));
        Assert.Equal(f.Bff.Calls[0].Key, f.Bff.Calls[1].Key);
        Assert.Equal("id-1", f.Bff.Calls[0].Key);
    }

    [Fact]
    public async Task ADefinitiveRejectionClosesTheIntentSoTheNextAttemptUsesANewKey()
    {
        var f = new Fixture();
        f.Bff.OnHold = n => n == 1 ? throw Err("SEAT_TAKEN", "UNPROCESSABLE") : new HoldResponse(HoldId, "HELD", T.Now, 15, new Money("USD", "120.00"));
        await Assert.ThrowsAsync<BffException>(() => f.Service.HoldAsync());
        await f.Service.HoldAsync();
        Assert.NotEqual(f.Bff.Calls[0].Key, f.Bff.Calls[1].Key);
    }

    [Fact]
    public async Task TheSameKeyIsNeverReusedWithOtherData()
    {
        var f = new Fixture();
        f.Bff.OnHold = _ => throw Net();
        await Assert.ThrowsAsync<BffException>(() => f.Service.HoldAsync());
        f.Session.Selections["i1"] = new FareChoice("BUSINESS", "FLEX"); // otra selección = otra firma
        await Assert.ThrowsAsync<BffException>(() => f.Service.HoldAsync());
        Assert.NotEqual(f.Bff.Calls[0].Key, f.Bff.Calls[1].Key);
    }

    [Fact]
    public async Task HoldAndBookingShareTheCorrelationOfThePurchaseButNotTheKey()
    {
        var f = new Fixture();
        await f.HoldAsync(); await f.Service.BuyAsync();
        var hold = f.Bff.Calls.First(c => c.Op == "hold"); var booking = f.Bff.Calls.First(c => c.Op == "booking");
        Assert.Equal(hold.Correlation, booking.Correlation);
        Assert.NotEqual(hold.Key, booking.Key);
    }

    [Fact]
    public void TheDefaultKeysAreUuidV4()
    {
        var intent = new PurchaseIntents(new MemoryStore()).Begin("booking", "x", "sub-1");
        Assert.True(Guid.TryParse(intent.IdempotencyKey, out var guid)); Assert.Equal(4, guid.Version);
    }

    [Fact]
    public async Task AWarmingServerIsRetriedWithTheSameKeyWithoutDuplicating()
    {
        var f = new Fixture();
        f.Bff.OnHold = n => n < 3 ? throw Err("GATEWAY_UNAVAILABLE", "UNAVAILABLE", true, warming: true) : new HoldResponse(HoldId, "HELD", T.Now, 15, new Money("USD", "120.00"));
        var hold = await f.Drive(f.Service.HoldAsync());
        Assert.Equal(HoldId, hold.HoldId);
        Assert.Equal(3, f.Bff.Count("hold"));
        Assert.Single(f.Bff.Calls.Select(c => c.Key).Distinct());
    }

    // ---- Compra: resultado y recuperación ----
    [Theory]
    [InlineData("COMPLETED", BuyKind.Completed)]
    [InlineData("PENDING", BuyKind.Pending)]
    public async Task ABookingIsCompletedOrPending(string outcome, BuyKind kind)
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => Booked(outcome);
        var result = await f.Service.BuyAsync();
        Assert.Equal(kind, result.Kind); Assert.Equal("XK7P2Q", result.Booking!.Booking.Pnr);
        Assert.False(f.Intents.Has("booking", f.Sub)); // intención cerrada tras un resultado definitivo
    }

    [Fact]
    public async Task InProgress409WithRetryAfterWaitsAndConsultsTheHoldBeforeAnotherBookingRequest()
    {
        // H2 (rama con Retry-After): después del 409 se espera y se consulta E09; E11 NO se reenvía a ciegas mientras la retención siga HELD.
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 5) : Booked("COMPLETED", "ORIGINAL1");
        f.Bff.OnStatus = n => new HoldStatusResponse(HoldId, n < 3 ? "HELD" : "CONSUMED", 0, new Money("USD", "120.00"));
        var result = await f.Drive(f.Service.BuyAsync());
        Assert.Equal(BuyKind.Completed, result.Kind); Assert.Equal("ORIGINAL1", result.Booking!.Booking.Pnr);
        Assert.Equal(["booking", "status", "status", "status", "booking"], f.Bff.Calls.Where(c => c.Op is "booking" or "status").Select(c => c.Op).ToArray());
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct()); // una sola clave en toda su vida
    }

    [Fact]
    public async Task InProgress409ThatNeverFinishesEndsAsUnconfirmedKeepingTheKeyWithoutResendingTheBooking()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2);
        var result = await f.Drive(f.Service.BuyAsync());
        Assert.Equal(BuyKind.StillProcessing, result.Kind);
        Assert.Equal(1, f.Bff.Count("booking")); Assert.Equal(PurchaseService.InProgressAttempts, f.Bff.Count("status"));
        Assert.True(f.Service.HasPendingPurchase);
    }

    [Fact]
    public async Task Reused409WithoutRetryAfterIsUnconfirmedKeepsTheIntentAndItsKeyAndNeverSendsANewKey()
    {
        // H2 (rama sin Retry-After): «no confirmada»; la intención y su clave se conservan; el pago queda deshabilitado; nunca una clave nueva con los mismos datos.
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT");
        var result = await f.Service.BuyAsync();
        Assert.Equal(BuyKind.Unconfirmed, result.Kind); Assert.Equal(1, f.Bff.Count("booking")); Assert.Equal(0, f.Bff.Count("status"));
        Assert.True(f.Intents.Has("booking", f.Sub)); Assert.True(f.Service.HasPendingPurchase);

        var vm = f.Payment(); await vm.LoadAsync();
        Assert.True(vm.Unconfirmed); Assert.False(vm.CanPay); Assert.True(vm.CanVerify);
        await vm.PayCommand.ExecuteAsync(null); // un segundo toque no hace nada
        Assert.Equal(1, f.Bff.Count("booking"));
        await f.Service.BuyAsync(); // y aunque se llame de nuevo con los mismos datos, la clave es la misma
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
    }

    [Fact]
    public async Task TheVerifyCommandBoundToTheButtonQueriesE09AndConfirmsTheOriginalBooking()
    {
        // H1: el comando REAL del botón (VerifyCommand), no PayCommand.
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Net() : Booked("COMPLETED", "ORIGINAL1");
        var nav = new FakeNav(); var vm = f.Payment(nav: nav); await vm.LoadAsync();
        var calls = 0; f.Bff.OnStatus = _ => ++calls == 1 ? throw Net() : new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        await vm.PayCommand.ExecuteAsync(null);
        Assert.True(vm.Unconfirmed); Assert.False(vm.CanPay); Assert.True(vm.VerifyCommand.CanExecute(null));
        var before = f.Bff.Count("status");
        await vm.VerifyCommand.ExecuteAsync(null);
        Assert.Equal(before + 1, f.Bff.Count("status")); // consultó E09 otra vez
        Assert.Equal(Routes.Confirmation, nav.Routes.Last()); Assert.Equal("ORIGINAL1", f.Session.Completed!.Booking.Pnr);
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
    }

    [Fact]
    public async Task VerifyOffersRetryWithTheSameKeyWhenTheHoldIsStillHeld()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Net() : Booked("COMPLETED");
        f.Bff.OnStatus = _ => throw Net();
        var vm = f.Payment(); await vm.LoadAsync();
        await vm.PayCommand.ExecuteAsync(null);                 // E11 cae y E09 cae: «no confirmada»
        Assert.True(vm.Unconfirmed);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "HELD", 500, new Money("USD", "120.00"));
        await vm.VerifyCommand.ExecuteAsync(null);              // E09 confirma que no se aplicó y la retención sigue viva
        Assert.False(vm.Unconfirmed); Assert.True(vm.ProblemCanRetry); Assert.True(vm.CanPay);
        await vm.PayCommand.ExecuteAsync(null);                 // «Reintentar»: la MISMA clave
        Assert.Equal(2, f.Bff.Count("booking")); Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
    }

    [Fact]
    public async Task VerifyWithAnExpiredHoldSaysTheSelectionExpiredAndDisablesPayment()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = _ => throw Net();
        var vm = f.Payment(); await vm.LoadAsync(); await vm.PayCommand.ExecuteAsync(null);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "EXPIRED", 0, new Money("USD", "120.00"));
        await vm.VerifyCommand.ExecuteAsync(null);
        Assert.True(vm.ProblemCanSearch); Assert.False(vm.CanPay); Assert.False(vm.Unconfirmed); Assert.False(f.Intents.Has("booking", f.Sub));
    }

    [Fact]
    public async Task APaymentRejectedForAnExpiredHoldIsShownWithoutLeavingTheScreenBroken()
    {
        // H3 (riesgo aceptado): aunque el cronómetro no haya podido confirmar el vencimiento, el servidor es la autoridad: E11 con una retención vencida devuelve HOLD_EXPIRED.
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("HOLD_EXPIRED", "GONE");
        f.Bff.OnStatus = _ => throw Net(); // E09 también falla: el cronómetro no pudo confirmar nada
        var vm = f.Payment(); await vm.LoadAsync();
        Assert.True(vm.CanPay);
        await vm.PayCommand.ExecuteAsync(null);
        Assert.True(vm.ProblemCanSearch); Assert.False(vm.CanPay); Assert.False(vm.Busy); Assert.False(vm.Unconfirmed);
        Assert.False(f.Intents.Has("booking", f.Sub)); Assert.Equal(1, f.Bff.Count("booking"));
    }

    [Fact]
    public async Task OneIntentHasOneKeyForItsWholeLifeAndAnotherHoldGetsAnotherKey()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n < 3 ? throw Net() : Booked("COMPLETED");
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "HELD", 500, new Money("USD", "120.00"));
        await f.Service.BuyAsync(); await f.Service.BuyAsync(); await f.Service.BuyAsync();
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
        var key = f.Bff.Calls.First(c => c.Op == "booking").Key;
        var other = f.Intents.Begin("booking", "otra compra", "sub-1", "otro-hold");
        Assert.NotEqual(key, other.IdempotencyKey);
    }

    [Fact]
    public async Task NoPassengerDataEverReachesTheUnencryptedStore()
    {
        // H6: tras todo el flujo (también el resultado incierto y la verificación), el almacén no contiene PII.
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Net() : Booked("COMPLETED"); f.Bff.OnStatus = _ => throw Net();
        await f.Service.ValidatePassengersAsync();
        await f.Service.BuyAsync();
        var snapshot = string.Join("\n", f.Store.Values.Select(kv => kv.Key + "=" + kv.Value));
        Assert.Contains("gabatair.purchase.intent.booking", snapshot);
        foreach (var marker in new[] { "Ana", "Pérez", "1712345678", "171234567-8", "ana@example.com", "987654321", "1990-05-20", "+593" }) Assert.DoesNotContain(marker, snapshot);
        // lo único que se guarda: clave, correlación, holdId, sub y hash
        using (var doc = System.Text.Json.JsonDocument.Parse(f.Store.Values.Values.First(v => v.Contains("requestHash"))))
            Assert.Equal(new[] { "sub", "holdId", "requestHash", "idempotencyKey", "correlationId" }.Order(), doc.RootElement.EnumerateObject().Select(p => p.Name).Order());
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        await f.Service.VerifyPurchaseAsync();
        snapshot = string.Join("\n", f.Store.Values.Select(kv => kv.Key + "=" + kv.Value));
        foreach (var marker in new[] { "Ana", "Pérez", "1712345678", "ana@example.com", "987654321", "1990-05-20" }) Assert.DoesNotContain(marker, snapshot);
    }

    [Fact]
    public async Task ReturningFromSignInWithAnotherAccountDiscardsThePurchaseWithoutShowingIt_ButTheSameAccountResumes()
    {
        // H5: el borrador lleva el sub del dueño.
        var f = new Fixture(); var user = new TestUser("sub-A");
        var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, user);
        await service.BeginAsync(SampleOffer(), new PassengerCounts(1)); foreach (var d in f.Session.Drafts) Fixture.Fill(d);
        await service.HoldAsync(); f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = _ => throw Net(); await service.BuyAsync();
        Assert.True(f.Intents.Has("booking", "sub-A"));

        Assert.True(service.ResumeAllowedFor("sub-A"));                       // la misma cuenta: se retoma, con sus datos
        Assert.Equal("  Ana  ", f.Session.Drafts[0].FirstName); Assert.True(f.Intents.Has("booking", "sub-A"));

        Assert.False(service.ResumeAllowedFor("sub-B"));                      // otra cuenta: todo se borra sin mostrarse
        Assert.False(f.Session.Active); Assert.Empty(f.Session.Drafts); Assert.Null(f.Session.Hold);
        Assert.False(f.Intents.Has("booking", "sub-B")); Assert.False(f.Intents.Has("hold", "sub-A")); // B no ve nada; lo de A (sin datos personales) espera su resolución con E09
        Assert.True(f.Intents.Has("booking", "sub-A"));
        Assert.All(f.Store.Values.Values, v => Assert.DoesNotContain("1712345678", v));
    }

    [Fact]
    public async Task APurchaseChosenWithoutASessionIsInheritedByWhoeverSignsIn()
    {
        var f = new Fixture(); var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, new TestUser(null));
        await service.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.True(service.ResumeAllowedFor("sub-A")); Assert.Equal("sub-A", f.Session.OwnerSub);
        Assert.False(service.ResumeAllowedFor("sub-B"));
    }

    [Fact]
    public async Task ALostAnswerWithTheHoldStillHeldMeansNotAppliedAndKeepsTheKey()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Net();
        var result = await f.Service.BuyAsync();
        Assert.Equal(BuyKind.NotApplied, result.Kind);
        Assert.True(f.Intents.Has("booking", f.Sub));
        f.Bff.OnBooking = _ => Booked("COMPLETED");
        var retry = await f.Service.BuyAsync(); // «Reintentar»: la MISMA clave
        Assert.Equal(BuyKind.Completed, retry.Kind);
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
    }

    [Fact]
    public async Task ALostAnswerWithTheHoldConsumedFetchesTheOriginalBookingWithTheSameKey()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Net() : Booked("COMPLETED", "ORIGINAL1");
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        var result = await f.Service.BuyAsync();
        Assert.Equal(BuyKind.Completed, result.Kind); Assert.Equal("ORIGINAL1", result.Booking!.Booking.Pnr);
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
    }

    [Fact]
    public async Task IfTheStatusCannotBeReadItSaysItCannotConfirmAndKeepsTheKey()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = _ => throw Net();
        var result = await f.Service.BuyAsync();
        Assert.Equal(BuyKind.Unconfirmed, result.Kind);
        Assert.True(f.Intents.Has("booking", f.Sub)); // la clave se conserva para «Verificar»
    }

    [Fact]
    public async Task AHoldThatNoLongerExistsWithoutABookingMeansChooseAgain()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "EXPIRED", 0, new Money("USD", "120.00"));
        Assert.Equal(BuyKind.HoldLost, (await f.Service.BuyAsync()).Kind);
    }

    [Fact]
    public async Task ABusinessRejectionIsDefinitiveAndClosesTheIntent()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("PAYMENT_NOT_AUTHORIZED", "UNPROCESSABLE");
        await Assert.ThrowsAsync<BffException>(() => f.Service.BuyAsync());
        Assert.False(f.Intents.Has("booking", f.Sub)); Assert.Equal(0, f.Bff.Count("status"));
    }

    // ---- Lo que se envía ----
    [Fact]
    public async Task TheAppNeverSendsAmountsOrPaymentReferences()
    {
        var f = new Fixture(); await f.HoldAsync(); await f.Service.BuyAsync(); await f.Service.ValidatePassengersAsync();
        foreach (var call in f.Bff.Calls.Where(c => c.Op is "hold" or "booking" or "validate"))
            Assert.DoesNotMatch("(?i)amount|price|total|paymentReference|paymentChannel|salesChannel|provider|ttl|extraBaggage", call.Body!);
    }

    [Fact]
    public void PassengersAreNormalizedAndSeatsGoInTheOrderOfTheHold()
    {
        var f = new Fixture(new PassengerCounts(2, Infants: 1));
        f.Session.Seats["s1"][0] = "12A"; f.Session.Seats["s1"][1] = "12B";
        var passengers = f.Service.BuildPassengers();
        Assert.Equal("Ana", passengers[0].FirstName); Assert.Equal("1712345678", passengers[0].DocumentNumber); Assert.Equal("ana@example.com", passengers[0].Contact.Email);
        Assert.Equal("+593987654321", passengers[0].Contact.Phone);
        Assert.Equal("12A", passengers[0].AssignedSeats![0].SeatNumber); Assert.Equal("12B", passengers[1].AssignedSeats![0].SeatNumber);
        Assert.Null(passengers[2].AssignedSeats); // el infante viaja en brazos: sin asiento
        Assert.Equal("p1", passengers[2].AssociatedAdultId);
        var hold = f.Service.BuildHoldRequest();
        Assert.Equal(["12A", "12B"], hold.Seats!.Select(s => s.SeatNumber));
        Assert.Equal(2, hold.Passengers.Adults); Assert.Equal(1, hold.Passengers.Infants);
    }

    [Fact]
    public void ThePhoneIsComposedAsE164AndEmptyWithoutANumber()
    {
        Assert.Equal("+593987654321", PurchaseService.ComposePhone("EC", "098 765-4321"));
        Assert.Equal("+34612345678", PurchaseService.ComposePhone("ES", "612345678"));
        Assert.Equal("", PurchaseService.ComposePhone("EC", " "));
        Assert.Equal("", PurchaseService.ComposePhone("ZZ", "123"));
    }

    [Fact]
    public async Task ReleasingClearsTheHoldAndTheIntents()
    {
        var f = new Fixture(); await f.HoldAsync();
        await f.Service.ReleaseAsync();
        Assert.Null(f.Session.Hold); Assert.False(f.Intents.Has("hold", f.Sub)); Assert.Equal(1, f.Bff.Count("release"));
    }

    [Fact]
    public async Task ChoosingAnotherSelectionReleasesTheOldHoldBeforeHoldingAgain()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Session.Selections["i1"] = new FareChoice("BUSINESS", "FLEX");
        await f.Service.HoldAsync();
        Assert.Equal(["hold", "release", "hold"], f.Bff.Calls.Select(c => c.Op));
    }

    // ---- Reloj de la retención ----
    [Fact]
    public void TheClockCountsDownFromTheServerAndConfirmsBeforeExpiring()
    {
        var time = T.Time(); var clock = new HoldClock(time);
        Assert.Equal(HoldPhase.Unknown, clock.Phase);
        clock.Set("HELD", 90);
        Assert.Equal("01:30", clock.Label); Assert.False(clock.IsLow);
        time.Advance(TimeSpan.FromSeconds(35)); Assert.Equal("00:55", clock.Label); Assert.True(clock.IsLow);
        time.Advance(TimeSpan.FromSeconds(55));
        Assert.Equal(0, clock.Remaining); Assert.True(clock.NeedsConfirmation); Assert.Equal(HoldPhase.Active, clock.Phase); // aún NO vencida: se pregunta al servidor
        clock.Set("HELD", 0); // el servidor, ya consultado al llegar a cero, sigue sin darle tiempo
        Assert.Equal(HoldPhase.Expired, clock.Phase);
    }

    [Fact]
    public void AServerThatSaysItIsNotHeldExpiresTheClockAndMoreTimeKeepsItAlive()
    {
        var time = T.Time(); var clock = new HoldClock(time);
        clock.Set("CONSUMED", 100); Assert.Equal(HoldPhase.Expired, clock.Phase);
        var other = new HoldClock(time); other.Set("HELD", 1); time.Advance(TimeSpan.FromSeconds(2));
        other.Set("HELD", 30); Assert.Equal(HoldPhase.Active, other.Phase); Assert.Equal(30, other.Remaining); // el servidor dio más tiempo: sigue vigente
    }

    [Fact]
    public async Task TheBannerExpiresWhenTheServerSays410()
    {
        var f = new Fixture(); await f.HoldAsync();
        var banner = f.Banner();
        await banner.RefreshAsync(); Assert.True(banner.IsActive); Assert.Equal("09:00", banner.Label);
        f.Bff.OnStatus = _ => throw Err("HOLD_EXPIRED", "GONE");
        await banner.RefreshAsync(); Assert.True(banner.IsExpired); Assert.False(banner.IsActive);
    }

    // ---- Precios ----
    [Fact]
    public void TheEstimateMultipliesThePriceOfEachTypeAndIsNullWhenAPriceIsMissing()
    {
        var offer = SampleOffer();
        var choice = new Dictionary<string, FareChoice> { ["i1"] = new("ECONOMY", "BASIC") };
        Assert.Equal("USD 120.00", Pricing.Format(Pricing.Estimate(offer, choice, new PassengerCounts(2, Infants: 1))!));
        Assert.Null(Pricing.Estimate(offer, choice, new PassengerCounts(1, Youths: 1))); // falta el precio de joven
        Assert.Null(Pricing.Estimate(offer, new Dictionary<string, FareChoice>(), new PassengerCounts(1)));
    }

    // ---- Pasajeros ----
    [Fact]
    public void DatesAreFormattedWhileTypingAndParsedStrictly()
    {
        Assert.Equal("1990-05-20", DateInput.Format("19900520")); Assert.Equal("1990-0", DateInput.Format("19900")); Assert.Equal("1990-05-20", DateInput.Format("1990-05-20xx"));
        Assert.True(DateInput.TryParse("1990-05-20", out _)); Assert.False(DateInput.TryParse("1990-02-30", out _)); Assert.False(DateInput.TryParse("20/05/1990", out _));
    }

    [Fact]
    public async Task ShapeValidationAsksForWhatIsMissingAndNothingMore()
    {
        var f = new Fixture(fill: false);
        var vm = new PassengerViewModel(f.Service, new FakeNav(), f.Banner(), f.Time);
        await f.HoldAsync(); await vm.LoadAsync(0);
        Assert.False(vm.ValidateShape());
        Assert.NotNull(vm.FirstNameError.Text); Assert.NotNull(vm.LastNameError.Text); Assert.NotNull(vm.BirthDateError.Text); Assert.NotNull(vm.GenderError.Text); Assert.NotNull(vm.DocumentNumberError.Text); Assert.NotNull(vm.EmailError.Text); Assert.NotNull(vm.PhoneError.Text);
        Assert.Null(vm.DocumentExpiryError.Text); // la cédula no pide vencimiento
        vm.FirstName = "Ana"; vm.LastName = "Pérez"; vm.BirthDate = "19900520"; vm.Gender = PassengerViewModel.Genders[0]; vm.DocumentNumber = "1712345678"; vm.Email = "ana@example.com"; vm.PhoneNational = "987654321";
        Assert.True(vm.ValidateShape());
        vm.DocumentType = PassengerViewModel.DocumentTypes[1]; Assert.True(vm.NeedsExpiry);
        Assert.False(vm.ValidateShape()); Assert.NotNull(vm.DocumentExpiryError.Text);
    }

    [Fact]
    public async Task ContinueGoesPassengerByPassengerAndRunsE24OnTheLastOne()
    {
        var f = new Fixture(new PassengerCounts(2), fill: false);
        var nav = new FakeNav(); var vm = new PassengerViewModel(f.Service, nav, f.Banner(), f.Time);
        await f.HoldAsync();
        async Task FillAndContinue(int i)
        {
            await vm.LoadAsync(i);
            vm.FirstName = "Ana"; vm.LastName = "Pérez"; vm.BirthDate = "19900520"; vm.Gender = PassengerViewModel.Genders[0]; vm.DocumentNumber = i == 0 ? "1712345678" : "0912345678"; vm.Email = "a@b.co"; vm.PhoneNational = "987654321";
            await vm.ContinueCommand.ExecuteAsync(null);
        }
        await FillAndContinue(0);
        Assert.Equal([Routes.PassengerAt(1)], nav.Routes); Assert.Equal(0, f.Bff.Count("validate"));
        await FillAndContinue(1);
        Assert.Equal(1, f.Bff.Count("validate")); Assert.Equal(Routes.Payment, nav.Routes.Last());
    }


    [Fact]
    public async Task ASessionLostBeforeE24SendsTheUserToSignInAndKeepsThePassengerDataAndTheRoute()
    {
        var f = new Fixture(new PassengerCounts(1));
        f.Bff.OnValidate = _ => throw new BffException("UNAUTHENTICATED", "UNAUTHENTICATED", "Inicia sesión para continuar.", false);
        var nav = new FakeNav(); var vm = new PassengerViewModel(f.Service, nav, f.Banner(), f.Time);
        await f.HoldAsync(); await vm.LoadAsync(0);
        var name = f.Session.Drafts[0].FirstName;
        await vm.ContinueCommand.ExecuteAsync(null);
        Assert.Equal([Routes.Login], nav.Routes);
        Assert.True(f.Session.AwaitingLogin); Assert.Equal(Routes.PassengerAt(0), f.Session.ResumeRoute);
        Assert.NotNull(f.Session.Hold); Assert.Equal(name, f.Session.Drafts[0].FirstName); Assert.NotEmpty(f.Session.Drafts[0].DocumentNumber);
        await f.Service.RequireLoginAsync(nav, Routes.Payment); // una segunda llamada no navega otra vez ni cambia la ruta
        Assert.Single(nav.Routes); Assert.Equal(Routes.PassengerAt(0), f.Session.ResumeRoute);
    }

    [Fact]
    public async Task ASessionLostAtPaymentAsksToSignInAndResumesAtPaymentWithoutDuplicating()
    {
        var f = new Fixture(new PassengerCounts(1));
        f.Bff.OnBooking = _ => throw new BffException("UNAUTHENTICATED", "UNAUTHENTICATED", "Inicia sesión para continuar.", false);
        var nav = new FakeNav();
        await f.HoldAsync();
        var vm = f.Payment(nav: nav);
        await vm.LoadAsync();
        await vm.PayCommand.ExecuteAsync(null);
        Assert.Contains(Routes.Login, nav.Routes); Assert.Equal(Routes.Payment, f.Session.ResumeRoute); Assert.True(f.Session.AwaitingLogin);
        Assert.False(vm.Unconfirmed); // 401 = el servidor no lo procesó: no es «incierto»
    }

    [Fact]
    public async Task ServerFieldErrorsGoBackToTheRightPassengerAndControl()
    {
        var f = new Fixture(new PassengerCounts(2));
        f.Bff.OnValidate = _ => new ValidatePassengersResponse(false, [new FieldError("passengers.0.documentNumber", "documentNumber", "documentNumber", 0, "p1", null, "INVALID_FORMAT", "Documento inválido."), new FieldError("passengers.1.contact.email", "contact.email", "email", 1, "p2", null, "REQUIRED", "Falta el correo.")]);
        var nav = new FakeNav(); var vm = new PassengerViewModel(f.Service, nav, f.Banner(), f.Time);
        await f.HoldAsync(); await vm.LoadAsync(1);
        await vm.ContinueCommand.ExecuteAsync(null);
        Assert.Equal([Routes.PassengerAt(0)], nav.Routes); // el primer pasajero con error
        await vm.LoadAsync(0); Assert.Equal("Documento inválido.", vm.DocumentNumberError.Text); Assert.Null(vm.EmailError.Text);
        await vm.LoadAsync(1); Assert.Equal("Falta el correo.", vm.EmailError.Text);
    }

    // ---- Pantallas ----
    [Fact]
    public async Task SeatsAreChosenPassengerByPassengerAndTheHoldIsCreatedWithThem()
    {
        var f = new Fixture(new PassengerCounts(2), fill: false);
        var nav = new FakeNav(); var vm = new OfferViewModel(f.Service, nav);
        await vm.LoadAsync();
        Assert.Single(vm.Fares); Assert.Equal(2, vm.Fares[0].Options.Count); Assert.True(vm.Fares[0].Options[0].IsSelected);
        Assert.Equal(2, vm.PaxTabs.Count); Assert.Single(vm.Rows);
        Assert.True(vm.Rows[0].Cells[1].GapAfter); // pasillo entre 12B y 12C
        await vm.ContinueCommand.ExecuteAsync(null);
        Assert.True(vm.Missing); Assert.Equal(0, f.Bff.Count("hold")); // faltan asientos

        vm.TapSeatCommand.Execute(vm.Rows[0].Cells[0]); // pasajero 1 → 12A
        vm.TapSeatCommand.Execute(vm.Rows[0].Cells[3]); // 12D está apartado por otro viajero: no se elige
        Assert.Equal("Asiento 12A", vm.PaxTabs[0].SeatText); Assert.Equal("Sin asiento", vm.PaxTabs[1].SeatText);
        vm.TapSeatCommand.Execute(vm.Rows[0].Cells[2]); // pasajero 2 → 12C
        Assert.Equal("2 de 2", vm.SeatsSummary);
        await vm.ContinueCommand.ExecuteAsync(null);
        Assert.False(vm.HasProblem); Assert.Equal([Routes.PassengerAt(0)], nav.Routes);
        var body = f.Bff.Calls.Single(c => c.Op == "hold").Body!;
        Assert.Contains("\"seatNumber\":\"12A\"", body); Assert.Contains("\"seatNumber\":\"12C\"", body);
        Assert.True(vm.Locked);
    }

    [Fact]
    public async Task SeatsAreOptionalWhenThereIsNoMapForTheSegment()
    {
        var f = new Fixture(fill: false);
        var vm = new OfferViewModel(f.Service, new FakeNav());
        f.Bff.OnSeats = () => SeatMaps(segmentMissing: true);
        await vm.LoadAsync();
        Assert.True(vm.HasMapNotice); Assert.False(vm.MapVisible);
        await vm.ContinueCommand.ExecuteAsync(null);
        Assert.False(vm.Missing); Assert.Equal(1, f.Bff.Count("hold")); Assert.DoesNotContain("seats", f.Bff.Calls.Single(c => c.Op == "hold").Body);
    }

    [Fact]
    public async Task ChangingTheCabinDropsTheSeatsChosenForAnotherMap()
    {
        var f = new Fixture(fill: false); var vm = new OfferViewModel(f.Service, new FakeNav());
        await vm.LoadAsync(); vm.TapSeatCommand.Execute(vm.Rows[0].Cells[0]);
        Assert.Equal("12A", f.Session.Seats["s1"][0]);
        vm.SelectFareCommand.Execute(vm.Fares[0].Options[1]); // Ejecutiva
        Assert.Null(f.Session.Seats["s1"][0]); Assert.Equal("BUSINESS", f.Session.Selections["i1"].CabinClass);
        Assert.False(vm.MapVisible); Assert.True(vm.HasMapNotice); // la Ejecutiva no tiene mapa en este ejemplo
    }

    [Fact]
    public async Task ASeatTakenByAnotherTravelerOffersToRefreshTheSeats()
    {
        var f = new Fixture(fill: false); var vm = new OfferViewModel(f.Service, new FakeNav());
        await vm.LoadAsync(); vm.TapSeatCommand.Execute(vm.Rows[0].Cells[0]);
        f.Bff.OnHold = _ => throw Err("SEAT_TAKEN", "UNPROCESSABLE");
        await vm.ContinueCommand.ExecuteAsync(null);
        Assert.True(vm.HasProblem); Assert.True(vm.ProblemCanRefreshSeats); Assert.False(vm.Locked);
    }

    [Fact]
    public async Task PayingNavigatesToTheConfirmationWithTheMaskedDocumentAndLocalTimes()
    {
        var f = new Fixture(); await f.HoldAsync();
        var nav = new FakeNav(); var pay = f.Payment(nav: nav);
        await pay.LoadAsync();
        Assert.Equal("USD 120.00", pay.TotalText); Assert.Equal("Pagar USD 120.00", pay.PayText); Assert.False(pay.ShowScenarios); Assert.Equal("Ana Pérez", pay.Holder);
        await pay.PayCommand.ExecuteAsync(null);
        Assert.Equal([Routes.Confirmation], nav.Routes);
        var confirmation = new ConfirmationViewModel(f.Session, nav); confirmation.Load();
        Assert.True(confirmation.HasBooking); Assert.Equal("XK7P2Q", confirmation.Pnr); Assert.Equal("¡Reserva confirmada!", confirmation.Heading);
        Assert.Equal("*******678", confirmation.Passengers[0].Document); Assert.DoesNotContain("1712345678", string.Join('|', confirmation.Passengers.Select(p => p.Document)));
        Assert.Contains("10:00", confirmation.Segments[0].Times); // la hora local de Ecuador (la de la oferta), no la UTC (15:00)
        Assert.DoesNotContain("15:00", confirmation.Segments[0].Times);
        Assert.Null(f.Session.Hold); // la retención ya se consumió
    }

    [Fact]
    public async Task ADoubleTapOnPayDoesNotBuyTwice()
    {
        var f = new Fixture(); await f.HoldAsync();
        var gate = new TaskCompletionSource<BookingResponse>();
        var slow = new SlowBff(f.Bff, gate.Task);
        var pay = f.Payment(f.Make(slow));
        await pay.LoadAsync();
        var first = pay.PayCommand.ExecuteAsync(null); var second = pay.PayCommand.ExecuteAsync(null);
        gate.SetResult(Booked("COMPLETED")); await Task.WhenAll(first, second);
        Assert.Equal(1, slow.Bookings);
    }

    private sealed class SlowBff(FakeBff inner, Task<BookingResponse> gate) : IBffClient
    {
        public int Bookings;
        public async Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string key, string? correlation = null, CancellationToken ct = default) { Bookings++; return await gate; }
        public Task<HoldResponse> CreateHoldAsync(HoldRequest request, string key, string? c = null, CancellationToken ct = default) => inner.CreateHoldAsync(request, key, c, ct);
        public Task<HoldStatusResponse> GetHoldAsync(string holdId, string? c = null, CancellationToken ct = default) => inner.GetHoldAsync(holdId, c, ct);
        public Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? c = null, CancellationToken ct = default) => inner.ReleaseHoldAsync(holdId, c, ct);
        public Task<SeatMapsResponse> SeatMapsAsync(string o, IReadOnlyList<string> s, CancellationToken ct = default) => inner.SeatMapsAsync(o, s, ct);
        public Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest r, CancellationToken ct = default) => inner.ValidatePassengersAsync(r, ct);
        public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => inner.GetConfigAsync(ct);
        public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => inner.HealthAsync(deep, ct);
        public Task<AirportsResponse> AirportsAsync(CancellationToken ct = default) => inner.AirportsAsync(ct);
        public Task<SearchResponse> SearchAsync(SearchRequest r, string? c = null, CancellationToken ct = default) => inner.SearchAsync(r, c, ct);
        public Task<FlightStatus> FlightStatusAsync(string n, DateOnly d, CancellationToken ct = default) => inner.FlightStatusAsync(n, d, ct);
        public Task<MeResponse> MeAsync(CancellationToken ct = default) => inner.MeAsync(ct);
    }

    [Fact]
    public async Task PaymentErrorsOfThePassengersGoBackToTheField()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("VALIDATION_FAILED", "VALIDATION", fields: [new FieldError("passengers.0.documentNumber", "documentNumber", "documentNumber", 0, "p1", null, "INVALID_FORMAT", "Documento inválido.")]);
        var nav = new FakeNav(); var pay = f.Payment(nav: nav);
        await pay.LoadAsync(); await pay.PayCommand.ExecuteAsync(null);
        Assert.Equal([Routes.PassengerAt(0)], nav.Routes); Assert.Equal("Documento inválido.", f.Session.FieldErrors["p1"]["documentNumber"]);
    }

    [Fact]
    public async Task AnExpiredHoldBlocksPayingAndOffersToSearchAgain()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "EXPIRED", 0, new Money("USD", "120.00"));
        var pay = f.Payment();
        await pay.LoadAsync();
        Assert.True(pay.Hold.IsExpired); Assert.False(pay.CanPay);
        await pay.PayCommand.ExecuteAsync(null); Assert.Equal(0, f.Bff.Count("booking"));
    }

    [Fact]
    public async Task AnUncertainPaymentOffersToVerifyAndNeverToPayAgain()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = n => n == 1 ? new HoldStatusResponse(HoldId, "HELD", 500, new Money("USD", "120.00")) : throw Net();
        var pay = f.Payment(); await pay.LoadAsync();
        await pay.PayCommand.ExecuteAsync(null);
        Assert.True(pay.Unconfirmed); Assert.False(pay.CanPay); Assert.True(pay.CanVerify);
    }

    // ---- Elegir una oferta: la compra exige sesión; buscar sigue siendo público ----
    [Fact]
    public async Task ChoosingAnOfferWithoutASessionAsksToSignInAndRemembersTheOffer()
    {
        var f = new Fixture(); var nav = new FakeNav();
        var handler = new ScriptedHandler((_, _) => T.Json(HttpStatusCode.OK, "{}"));
        var signedOut = new SessionManager(new SupabaseAuthClient(new HttpClient(handler), T.Config(), f.Time), new MemoryStore(), f.Time);
        var search = new SearchViewModel(f.Bff, f.Runner(), f.Time, f.Service, signedOut, nav);
        await search.ChooseOfferCommand.ExecuteAsync(OfferFormatter.Row(SampleOffer()));
        Assert.Equal([Routes.Login], nav.Routes); Assert.True(f.Session.AwaitingLogin); Assert.Equal("o1", f.Session.Offer!.OfferId);

        var store = new MemoryStore(); await store.SetAsync(SessionManager.StoreKey, JsonSerializer.Serialize(T.SessionAt(f.Time, 600)));
        var signedIn = new SessionManager(new SupabaseAuthClient(new HttpClient(handler), T.Config(), f.Time), store, f.Time); await signedIn.RestoreAsync();
        var nav2 = new FakeNav(); var search2 = new SearchViewModel(f.Bff, f.Runner(), f.Time, f.Service, signedIn, nav2);
        await search2.ChooseOfferCommand.ExecuteAsync(OfferFormatter.Row(SampleOffer()));
        Assert.Equal([Routes.Offer], nav2.Routes); Assert.False(f.Session.AwaitingLogin);
    }

    // ---- Mensajes ----
    [Theory]
    [InlineData("HOLD_EXPIRED", "GONE", ProblemAction.Search)]
    [InlineData("SEAT_TAKEN", "UNPROCESSABLE", ProblemAction.ChooseSeats)]
    [InlineData("DOCUMENT_EXPIRED", "UNPROCESSABLE", ProblemAction.FixPassengers)]
    [InlineData("UNAUTHENTICATED", "UNAUTHENTICATED", ProblemAction.SignIn)]
    [InlineData("PAYMENT_NOT_AUTHORIZED", "UNPROCESSABLE", ProblemAction.None)]
    public void ProblemsMapToWhatTheUserCanDo(string code, string category, ProblemAction action)
        => Assert.Equal(action, PurchaseProblem.From(Err(code, category)).Action);
    // ---- Auditoría MOVIL #11: casos del auditor reproducidos (deben FALLAR en 0f09461 y PASAR después) ----
    private static string XamlBoundCommandOfVerifyButton()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json"))) dir = dir.Parent;
        var xaml = File.ReadAllText(Path.Combine(dir!.FullName, "src", "FlightPlatform.Mobile", "Pages", "PaymentPage.xaml"));
        var match = System.Text.RegularExpressions.Regex.Match(xaml, @"<Button Text=""Verificar mi compra"" Command=""[{]Binding ([A-Za-z]+)[}]""");
        Assert.True(match.Success, "no se encontró el botón «Verificar mi compra» en PaymentPage.xaml");
        return match.Groups[1].Value;
    }

    [Fact]
    public async Task Audit11_H1_TheVerifyButtonCommandReallyChecksTheStatusAfterTheNetworkReturns()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Net() : Booked("COMPLETED");
        var vm = f.Payment(); await vm.LoadAsync();
        f.Bff.OnStatus = _ => throw Net();
        await vm.PayCommand.ExecuteAsync(null);                       // E11 y E09 caen: «no confirmada»
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        var before = f.Bff.Count("status");
        var command = (System.Windows.Input.ICommand)typeof(PaymentViewModel).GetProperty(XamlBoundCommandOfVerifyButton())!.GetValue(vm)!;
        await ((CommunityToolkit.Mvvm.Input.IAsyncRelayCommand)command).ExecuteAsync(null);
        Assert.True(f.Bff.Count("status") > before, "el botón «Verificar mi compra» no consultó E09");
    }

    [Fact]
    public async Task Audit11_H2_InProgressChecksTheHoldBeforeAnotherBookingPost()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 5) : Booked("COMPLETED");
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        await f.Drive(f.Service.BuyAsync());
        var ops = f.Bff.Calls.Where(c => c.Op is "booking" or "status").Select(c => c.Op).ToList();
        Assert.True(ops.IndexOf("status") is >= 0 && ops.IndexOf("status") < ops.LastIndexOf("booking"), "E11 se reenvió sin consultar E09: " + string.Join(",", ops));
    }

    [Fact]
    public async Task Audit11_H2_ConflictWithoutRetryAfterDoesNotEnableAnotherPostWithANewKey()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT");
        var vm = f.Payment(); await vm.LoadAsync();
        await vm.PayCommand.ExecuteAsync(null);
        await vm.PayCommand.ExecuteAsync(null);                       // el segundo toque
        Assert.Equal(1, f.Bff.Count("booking"));
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
    }

    [Fact]
    public async Task Audit11_H6_TheIntentStoreHasNoPassengerDetailsBeforeSending()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = _ => throw Net();
        await f.Service.BuyAsync();
        var snapshot = string.Join("\n", f.Store.Values.Values);
        foreach (var marker in new[] { "1712345678", "ana@example.com", "Pérez", "1990-05-20" }) Assert.DoesNotContain(marker, snapshot);
    }

}
