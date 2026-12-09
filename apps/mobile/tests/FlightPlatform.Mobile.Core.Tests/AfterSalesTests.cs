using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>M3 — postventa en el núcleo de la app: intención con clave persistente SIN datos personales, época de la sesión, consulta de estado antes de reintentar y máquina de estados.</summary>
public class AfterSalesTests
{
    internal const string Booking = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

    internal sealed class FakeAfterSales : IAfterSalesClient
    {
        public List<(string Op, string? Key, string? Correlation)> Calls { get; } = [];
        public Func<int, AddBaggageResponse> OnBaggage { get; set; } = _ => new AddBaggageResponse("COMPLETED", "p1", "i1", 2);
        public Func<int, ChangeSeatsResponse> OnSeats { get; set; } = _ => new ChangeSeatsResponse(Booking, [new ChangedSeat("p1", "s1", "14C", "TICKETED", "12A")]);
        public Func<int, BookingResponse> OnDateChange { get; set; } = _ => AfterSalesTests.Changed("COMPLETED");
        public Func<int, CancelBookingResponse> OnCancel { get; set; } = _ => new CancelBookingResponse(Booking, "XK7P2Q", "CANCELLED", T.Now, new CancelRefund("90.00", "30.00", "USD", "CALCULATED"));
        public Func<int, CheckInResponse> OnCheckIn { get; set; } = _ => new CheckInResponse(new CheckInData(new CheckInResult(Booking, "COMPLETED", []), [Pass()]), []);
        public Func<BaggageOptionsResponse> OnOptions { get; set; } = () => new BaggageOptionsResponse([new BaggageOption("p1", "i1", new Money("USD", "35.00"), 3, 1)]);
        public Func<BookingDetailResponse> OnDetail { get; set; } = () => Detail();
        public Func<BoardingPassesResponse> OnPasses { get; set; } = () => new BoardingPassesResponse([]);
        public int Count(string op) => Calls.Count(c => c.Op == op);
        private static Task<R> Run<R>(Func<R> f) { try { return Task.FromResult(f()); } catch (Exception ex) { return Task.FromException<R>(ex); } }

        public Task<AddBaggageResponse> AddBaggageAsync(string bookingId, AddBaggageRequest request, string key, string? correlation = null, CancellationToken ct = default) { Calls.Add(("baggage", key, correlation)); return Run(() => OnBaggage(Count("baggage"))); }
        public Task<ChangeSeatsResponse> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, string key, string? correlation = null, CancellationToken ct = default) { Calls.Add(("seats", key, correlation)); return Run(() => OnSeats(Count("seats"))); }
        public Task<BookingResponse> ConfirmDateChangeAsync(string bookingId, ConfirmDateChangeRequest request, string key, string? correlation = null, CancellationToken ct = default) { Calls.Add(("datechange", key, correlation)); return Run(() => OnDateChange(Count("datechange"))); }
        public Task<CancelBookingResponse> CancelBookingAsync(string bookingId, CancelBookingRequest request, string key, string? correlation = null, CancellationToken ct = default) { Calls.Add(("cancel", key, correlation)); return Run(() => OnCancel(Count("cancel"))); }
        public Task<CheckInResponse> CheckInAsync(string bookingId, string key, string? correlation = null, CancellationToken ct = default) { Calls.Add(("checkin", key, correlation)); return Run(() => OnCheckIn(Count("checkin"))); }
        public Task<BaggageOptionsResponse> BaggageOptionsAsync(string bookingId, CancellationToken ct = default) { Calls.Add(("options", null, null)); return Run(OnOptions); }
        public Task<BookingDetailResponse> BookingDetailAsync(string bookingId, CancellationToken ct = default) { Calls.Add(("detail", null, null)); return Run(OnDetail); }
        public Task<BoardingPassesResponse> BoardingPassesAsync(string bookingId, CancellationToken ct = default) { Calls.Add(("passes", null, null)); return Run(OnPasses); }
        public Func<HomeResponse> OnHome { get; set; } = () => throw new NotSupportedException();
        public Task<HomeResponse> HomeAsync(CancellationToken ct = default) { Calls.Add(("home", null, null)); return Run(OnHome); }
        public Func<BookingListResponse> OnList { get; set; } = () => throw new NotSupportedException();
        public List<(string Scope, string? Pnr, string? Cursor, int? Limit)> Lists { get; } = [];
        public Task<BookingListResponse> ListBookingsAsync(string scope, string? pnr = null, string? cursor = null, int? limit = null, CancellationToken ct = default) { Calls.Add(("list", null, null)); Lists.Add((scope, pnr, cursor, limit)); return Run(OnList); }
        public Func<DateChangeQuotesResponse> OnQuoteDate { get; set; } = () => throw new NotSupportedException();
        public Task<DateChangeQuotesResponse> QuoteDateChangeAsync(string bookingId, DateChangeQuotesRequest request, CancellationToken ct = default) { Calls.Add(("quotedate", null, null)); return Run(OnQuoteDate); }
        public Func<CancellationQuote> OnCancelQuote { get; set; } = () => throw new NotSupportedException();
        public Task<CancellationQuote> CancellationQuoteAsync(string bookingId, CancellationToken ct = default) { Calls.Add(("cancelquote", null, null)); return Run(OnCancelQuote); }
    }

    internal static BoardingPass Pass() => new("p1", "s1", "12A", "M1PEREZ/ANA            EXK7P2Q UIOGYEGA 0101", "QR", "B", "14", "A4");
    internal static BookingResponse Changed(string outcome) => PurchaseTests.Booked(outcome);
    internal static BookingSegment Segment(string at = "2027-01-10T15:00:00Z") => new("s1", "GA101", new("UIO", DateTimeOffset.Parse(at)), new("GYE", DateTimeOffset.Parse(at).AddMinutes(55)));
    internal static BookingDetailResponse Detail(string status = "CONFIRMED", string seat = "12A", string at = "2027-01-10T15:00:00Z", string? hold = null)
        => new(new BookingDetailData(new BookingDetail(Booking, "XK7P2Q", status, new Money("USD", "120.00"), T.Now, [new BookingDetailItinerary("i1", [Segment(at)])],
            [new BookingDetailPassenger("p1", "ADULT", "Ana", "Pérez", "*******678", [new SeatAssignment("s1", seat)], [])], [], [], null, hold), null, []), []);
    internal static DateChangeOffer Offer(DateTimeOffset expires, string total = "36.20") => new("co-1", expires, [Segment("2027-01-12T15:00:00Z")], new PriceDifference("10.00", "1.20", "25.00", total));
    internal static CancellationQuote Quote(DateTimeOffset expires) => new("q-1", true, "90.00", "30.00", "USD", expires);

    private sealed class Fixture
    {
        public FakeTimeProvider Time = T.Time();
        public MemoryStore Store = new();
        public FakeAfterSales Api = new();
        public TestUser User = new("user-1");
        public int Ids;
        public PurchaseIntents Intents;
        public AfterSalesService Service;
        public Fixture(AfterSalesRules? rules = null) { Intents = new PurchaseIntents(Store, () => $"id-{++Ids}"); Service = Make(rules); }
        public AfterSalesService Make(AfterSalesRules? rules = null) => new(Api, Intents, Time, User, rules);
    }
    private static readonly AddBaggageRequest Bag = new("p1", "i1", 1);
    private static BffException Err(string code, string category, bool retryable = false, int? retryAfter = null, bool warming = false) => PurchaseTests.Err(code, category, retryable, retryAfter, warming);

    // ---- Claves ----
    [Fact]
    public async Task TheKeyIsSavedBeforeSendingAndReusedByTheRetryAfterAnUncertainResult()
    {
        var f = new Fixture(); string? savedWhenSent = null;
        f.Api.OnBaggage = n => { savedWhenSent = f.Store.Values.Values.FirstOrDefault(v => v.Contains("id-1")); if (n == 1) throw PurchaseTests.Net(); return new AddBaggageResponse("COMPLETED", "p1", "i1", 2); };
        var first = await f.Service.AddBaggageAsync(Booking, Bag, 1);
        Assert.Equal(EffectKind.Unconfirmed, first.Kind); Assert.NotNull(savedWhenSent);
        var verify = await f.Service.VerifyAsync(AfterSalesKind.Baggage, Booking);
        Assert.Equal(EffectKind.NotApplied, verify.Kind);   // E14: alreadyPurchased sigue en 1
        var retry = await f.Service.AddBaggageAsync(Booking, Bag, 1);
        Assert.Equal(EffectKind.Completed, retry.Kind);
        Assert.Equal(f.Api.Calls.First(c => c.Op == "baggage").Key, f.Api.Calls.Last(c => c.Op == "baggage").Key);
        Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Baggage, Booking));
    }

    [Fact]
    public async Task ADefinitiveRejectionClosesTheIntentAndTheNextAttemptUsesANewKey()
    {
        var f = new Fixture(); f.Api.OnBaggage = n => n == 1 ? throw Err("BAGGAGE_LIMIT_EXCEEDED", "UNPROCESSABLE") : new AddBaggageResponse("COMPLETED", "p1", "i1", 2);
        var first = await f.Service.AddBaggageAsync(Booking, Bag, 1);
        Assert.Equal(EffectKind.Rejected, first.Kind); Assert.Equal("BAGGAGE_LIMIT_EXCEEDED", first.Error!.Code); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Baggage, Booking));
        await f.Service.AddBaggageAsync(Booking, Bag, 1);
        Assert.NotEqual(f.Api.Calls[0].Key, f.Api.Calls[1].Key);
    }

    [Fact]
    public async Task WithAnUnconfirmedOperationAnotherRequestForTheSameActionIsNotSentUntilVerified()
    {
        var f = new Fixture(); f.Api.OnBaggage = _ => throw PurchaseTests.Net();
        await f.Service.AddBaggageAsync(Booking, Bag, 1);
        var other = await f.Service.AddBaggageAsync(Booking, new AddBaggageRequest("p1", "i1", 2), 1);
        Assert.Equal(EffectKind.NotAllowed, other.Kind); Assert.Equal(AfterSalesService.BlockedText, other.Message); Assert.Equal(1, f.Api.Count("baggage"));
    }

    [Fact]
    public async Task TheIntentStoredHasNoPersonalDataNorTheBookingContents()
    {
        var f = new Fixture(); f.Api.OnSeats = _ => throw PurchaseTests.Net();
        await f.Service.ChangeSeatsAsync(Booking, new ChangeSeatsRequest([new SeatChange("p1", "s1", "14C")]));
        var stored = string.Join('\n', f.Store.Values.Values);
        foreach (var forbidden in new[] { "Ana", "Pérez", "ana@", "1712345678", "XK7P2Q", "pay_" }) Assert.DoesNotContain(forbidden, stored);
        Assert.Contains("id-1", stored);
    }

    // ---- Consulta de estado antes de reintentar ----
    [Fact]
    public async Task VerifyBaggageSaysAppliedWhenTheServerAlreadyCountsTheBag()
    {
        var f = new Fixture(); f.Api.OnBaggage = _ => throw PurchaseTests.Net();
        await f.Service.AddBaggageAsync(Booking, Bag, 1);
        f.Api.OnOptions = () => new BaggageOptionsResponse([new BaggageOption("p1", "i1", new Money("USD", "35.00"), 3, 2)]);
        var result = await f.Service.VerifyAsync(AfterSalesKind.Baggage, Booking);
        Assert.Equal(EffectKind.Completed, result.Kind); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Baggage, Booking));
        Assert.Equal(1, f.Api.Count("baggage")); // NUNCA se vuelve a enviar
    }

    [Fact]
    public async Task VerifySeatsComparesWithTheAssignedSeatsOfTheBooking()
    {
        var f = new Fixture(); f.Api.OnSeats = _ => throw PurchaseTests.Net();
        var request = new ChangeSeatsRequest([new SeatChange("p1", "s1", "14C")]);
        await f.Service.ChangeSeatsAsync(Booking, request);
        Assert.Equal(EffectKind.NotApplied, (await f.Service.VerifyAsync(AfterSalesKind.Seats, Booking)).Kind);
        f.Api.OnDetail = () => Detail(seat: "14C");
        Assert.Equal(EffectKind.Completed, (await f.Service.VerifyAsync(AfterSalesKind.Seats, Booking)).Kind);
    }

    [Fact]
    public async Task VerifyCancelUsesTheBookingStatusAndCheckInUsesThePasses()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => throw PurchaseTests.Net();
        await f.Service.CancelAsync(Booking, Quote(T.Now.AddMinutes(10)), "CUSTOMER_REQUEST", null);
        Assert.Equal(EffectKind.NotApplied, (await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking)).Kind);
        f.Api.OnDetail = () => Detail("CANCELLATION_PENDING"); // intermedio: sigue en proceso
        Assert.Equal(EffectKind.StillProcessing, (await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking)).Kind);
        f.Api.OnDetail = () => Detail("CANCELLED");
        Assert.Equal(EffectKind.Completed, (await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking)).Kind);
        Assert.Equal(1, f.Api.Count("cancel"));
        var g = new Fixture(); g.Api.OnCheckIn = _ => throw PurchaseTests.Net();
        await g.Service.CheckInAsync(Booking);
        Assert.Equal(EffectKind.NotApplied, (await g.Service.VerifyAsync(AfterSalesKind.CheckIn, Booking)).Kind);
        g.Api.OnPasses = () => new BoardingPassesResponse([Pass()]);
        Assert.Equal(EffectKind.Completed, (await g.Service.VerifyAsync(AfterSalesKind.CheckIn, Booking)).Kind);
        Assert.Equal(1, g.Api.Count("checkin"));
    }

    [Fact]
    public async Task VerifyDateChangeLooksAtTheFirstSegmentOfTheOffer()
    {
        var f = new Fixture(); f.Api.OnDateChange = _ => throw PurchaseTests.Net();
        await f.Service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(10)));
        Assert.Equal(EffectKind.NotApplied, (await f.Service.VerifyAsync(AfterSalesKind.DateChange, Booking)).Kind);
        f.Api.OnDetail = () => Detail(at: "2027-01-12T15:00:00Z");
        Assert.Equal(EffectKind.Completed, (await f.Service.VerifyAsync(AfterSalesKind.DateChange, Booking)).Kind);
    }

    [Fact]
    public async Task IfTheStateQueryFailsTheOperationStaysUnconfirmedAndNothingIsResent()
    {
        var f = new Fixture(); f.Api.OnCheckIn = _ => throw PurchaseTests.Net(); f.Api.OnPasses = () => throw PurchaseTests.Net();
        await f.Service.CheckInAsync(Booking);
        Assert.Equal(EffectKind.Unconfirmed, (await f.Service.VerifyAsync(AfterSalesKind.CheckIn, Booking)).Kind);
        Assert.True(f.Service.HasUnconfirmed(AfterSalesKind.CheckIn, Booking)); Assert.Equal(1, f.Api.Count("checkin"));
    }

    // ---- En curso (409 con Retry-After): ni «no se realizó» ni otra clave ----
    [Fact]
    public async Task AStillRunningOriginalIsNeverReportedAsNotDoneAndIsNotRetriedWithAnotherKey()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2);
        var run = T.Drive(f.Service.CancelAsync(Booking, Quote(T.Now.AddMinutes(10)), "OTHER", null), f.Time, TimeSpan.FromSeconds(1));
        var result = await run;
        Assert.Equal(EffectKind.Unconfirmed, result.Kind); Assert.Equal(AfterSalesService.StillProcessingText, result.Message);
        Assert.Equal(1, f.Api.Count("cancel")); Assert.Equal(AfterSalesService.InProgressAttempts, f.Api.Count("detail")); // espera y CONSULTA (E13); NUNCA reenvía a ciegas (H2)
        var verify = await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking); // el servidor aún no cambió el estado
        Assert.Equal(EffectKind.StillProcessing, verify.Kind); Assert.NotEqual(EffectKind.NotApplied, verify.Kind);
        Assert.True(f.Service.HasUnconfirmed(AfterSalesKind.Cancel, Booking));
    }

    [Fact]
    public async Task TheKeyConflictWithoutRetryAfterIsUnconfirmedAndKeepsTheKey()
    {
        var f = new Fixture(); f.Api.OnCheckIn = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT");
        var result = await f.Service.CheckInAsync(Booking);
        Assert.Equal(EffectKind.Unconfirmed, result.Kind); Assert.True(f.Service.HasUnconfirmed(AfterSalesKind.CheckIn, Booking));
    }

    // ---- Cotizaciones ----
    [Fact]
    public async Task AnExpiredQuoteByTheClockIsNeverConfirmed()
    {
        var f = new Fixture();
        var cancel = await f.Service.CancelAsync(Booking, Quote(T.Now.AddSeconds(-1)), "OTHER", null);
        var date = await f.Service.ConfirmDateChangeAsync(Booking, Offer(T.Now));
        Assert.Equal(EffectKind.QuoteExpired, cancel.Kind); Assert.Equal(EffectKind.QuoteExpired, date.Kind);
        Assert.Equal(0, f.Api.Count("cancel") + f.Api.Count("datechange")); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Cancel, Booking));
    }

    [Theory]
    [InlineData("QUOTE_EXPIRED", "cancel")]
    [InlineData("CHANGE_OFFER_EXPIRED", "datechange")]
    public async Task TheServerSayingTheQuoteExpiredAsksToQuoteAgainAndClosesTheIntent(string code, string op)
    {
        var f = new Fixture(); f.Api.OnCancel = _ => throw Err(code, "GONE"); f.Api.OnDateChange = _ => throw Err(code, "GONE");
        var result = op == "cancel" ? await f.Service.CancelAsync(Booking, Quote(T.Now.AddMinutes(5)), "OTHER", null) : await f.Service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(5)));
        Assert.Equal(EffectKind.QuoteExpired, result.Kind); Assert.Equal(AfterSalesService.QuoteExpiredText, result.Message);
        Assert.False(f.Service.HasUnconfirmed(op == "cancel" ? AfterSalesKind.Cancel : AfterSalesKind.DateChange, Booking));
    }

    [Fact]
    public async Task ARetryNeverResendsAnExpiredQuoteEvenIfItsIntentWasAlreadySent()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => throw PurchaseTests.Net();
        var quote = Quote(T.Now.AddMinutes(1));
        await f.Service.CancelAsync(Booking, quote, "OTHER", null);
        f.Time.Advance(TimeSpan.FromMinutes(5));
        var retry = await f.Service.CancelAsync(Booking, quote, "OTHER", null); // la consulta dice «no se aplicó» y la cotización venció: hay que cotizar de nuevo
        Assert.Equal(EffectKind.QuoteExpired, retry.Kind); Assert.Equal(1, f.Api.Count("cancel")); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Cancel, Booking));
    }

    [Fact]
    public async Task ARetryAfterALostResponseQueriesFirstAndDoesNotResendWhenItWasApplied()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => throw PurchaseTests.Net();
        var quote = Quote(T.Now.AddMinutes(30));
        await f.Service.CancelAsync(Booking, quote, "OTHER", null);
        f.Api.OnDetail = () => Detail("CANCELLED");
        var retry = await f.Service.CancelAsync(Booking, quote, "OTHER", null);
        Assert.Equal(EffectKind.Completed, retry.Kind); Assert.Equal(1, f.Api.Count("cancel")); Assert.Equal(1, f.Api.Count("detail"));
    }

    [Fact]
    public async Task ARetryAfterALostResponseResendsWithTheSameKeyOnlyAfterTheQueryConfirmedItWasNotApplied()
    {
        var f = new Fixture(); f.Api.OnCancel = n => n == 1 ? throw PurchaseTests.Net() : new CancelBookingResponse(Booking, "XK7P2Q", "CANCELLED");
        var quote = Quote(T.Now.AddMinutes(30));
        await f.Service.CancelAsync(Booking, quote, "OTHER", null);
        var retry = await f.Service.CancelAsync(Booking, quote, "OTHER", null);
        Assert.Equal(EffectKind.Completed, retry.Kind); Assert.Equal(f.Api.Calls[0].Key, f.Api.Calls.Last(c => c.Op == "cancel").Key);
        var order = f.Api.Calls.Select(c => c.Op).ToList(); Assert.True(order.IndexOf("detail") > order.IndexOf("cancel") && order.IndexOf("detail") < order.LastIndexOf("cancel"));
    }

    // ---- Auditoría MOVIL #17: H1, H2, H3 ----
    [Fact]
    public async Task H1_WithALostBaggageResponseNoOtherActionOnTheSameBookingIsSent()
    {
        var f = new Fixture(); f.Api.OnBaggage = _ => throw PurchaseTests.Net();
        await f.Service.AddBaggageAsync(Booking, Bag, 1);
        var cancel = await f.Service.CancelAsync(Booking, Quote(T.Now.AddMinutes(10)), "OTHER", null);
        var seats = await f.Service.ChangeSeatsAsync(Booking, new ChangeSeatsRequest([new SeatChange("p1", "s1", "14C")]));
        var date = await f.Service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(10)));
        var checkin = await f.Service.CheckInAsync(Booking);
        foreach (var r in new[] { cancel, seats, date, checkin }) { Assert.Equal(EffectKind.NotAllowed, r.Kind); Assert.Equal(AfterSalesService.BlockedText, r.Message); }
        Assert.Equal(0, f.Api.Count("cancel") + f.Api.Count("seats") + f.Api.Count("datechange") + f.Api.Count("checkin"));
        Assert.True(f.Service.AnyUnconfirmed(Booking));
        // otra reserva no queda bloqueada
        Assert.Equal(EffectKind.Completed, (await f.Service.CheckInAsync("other-booking")).Kind);
    }

    [Fact]
    public async Task H2_After409WithRetryAfterItWaitsQueriesAndNeverResendsBlindly()
    {
        var f = new Fixture(); f.Api.OnSeats = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2);
        var request = new ChangeSeatsRequest([new SeatChange("p1", "s1", "14C")]);
        var result = await T.Drive(f.Service.ChangeSeatsAsync(Booking, request), f.Time, TimeSpan.FromSeconds(1));
        Assert.Equal(EffectKind.Unconfirmed, result.Kind); Assert.Equal(1, f.Api.Count("seats")); Assert.True(f.Api.Count("detail") >= 1);
        // la consulta ve el asiento aplicado: se cierra sin enviar nada más
        f.Api.OnDetail = () => Detail(seat: "14C");
        var again = await T.Drive(f.Service.ChangeSeatsAsync(Booking, request), f.Time, TimeSpan.FromSeconds(1));
        Assert.Equal(EffectKind.Completed, again.Kind); Assert.Equal(1, f.Api.Count("seats")); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Seats, Booking));
    }

    [Fact]
    public async Task H2_After409WithRetryAfterAndTheQueryShowingItApplied_NoSecondSend()
    {
        var f = new Fixture(); f.Api.OnBaggage = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 1);
        f.Api.OnOptions = () => new BaggageOptionsResponse([new BaggageOption("p1", "i1", new Money("USD", "35.00"), 3, 2)]);
        var result = await T.Drive(f.Service.AddBaggageAsync(Booking, Bag, 1), f.Time, TimeSpan.FromSeconds(1));
        Assert.Equal(EffectKind.Completed, result.Kind); Assert.Equal(1, f.Api.Count("baggage"));
    }

    [Fact]
    public async Task H3_AQuoteThatExpiresDuringA503IsNotSentAndAsksToQuoteAgain()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => { f.Time.Advance(TimeSpan.FromSeconds(30)); throw Err("GATEWAY_UNAVAILABLE", "UNAVAILABLE", true, warming: true); };
        var quote = Quote(T.Now.AddSeconds(20));
        var result = await T.Drive(f.Service.CancelAsync(Booking, quote, "OTHER", null), f.Time, TimeSpan.FromSeconds(1));
        Assert.Equal(EffectKind.QuoteExpired, result.Kind); Assert.Equal(1, f.Api.Count("cancel")); // el 2.º intento ya no se envió
        Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Cancel, Booking));
    }

    [Fact]
    public async Task ChangeDateSendsWithPaymentOnlyWhenTheServerQuotedSomethingToPay()
    {
        var f = new Fixture(); var seen = new List<bool>();
        var api = new Capture(f.Api, seen); var service = new AfterSalesService(api, f.Intents, f.Time, f.User);
        await service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(5), "36.20"));
        await service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(5), "0.00"));
        await service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(5), "-5.00"));
        Assert.Equal([true, false, false], seen);
    }
    private sealed class Capture(FakeAfterSales inner, List<bool> seen) : IAfterSalesClient
    {
        public Task<BookingResponse> ConfirmDateChangeAsync(string bookingId, ConfirmDateChangeRequest request, string key, string? correlation = null, CancellationToken ct = default) { seen.Add(request.WithPayment); return inner.ConfirmDateChangeAsync(bookingId, request, key, correlation, ct); }
        public Task<AddBaggageResponse> AddBaggageAsync(string bookingId, AddBaggageRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.AddBaggageAsync(bookingId, request, key, correlation, ct);
        public Task<ChangeSeatsResponse> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.ChangeSeatsAsync(bookingId, request, key, correlation, ct);
        public Task<CancelBookingResponse> CancelBookingAsync(string bookingId, CancelBookingRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.CancelBookingAsync(bookingId, request, key, correlation, ct);
        public Task<CheckInResponse> CheckInAsync(string bookingId, string key, string? correlation = null, CancellationToken ct = default) => inner.CheckInAsync(bookingId, key, correlation, ct);
        public Task<BaggageOptionsResponse> BaggageOptionsAsync(string bookingId, CancellationToken ct = default) => inner.BaggageOptionsAsync(bookingId, ct);
        public Task<BookingDetailResponse> BookingDetailAsync(string bookingId, CancellationToken ct = default) => inner.BookingDetailAsync(bookingId, ct);
        public Task<BoardingPassesResponse> BoardingPassesAsync(string bookingId, CancellationToken ct = default) => inner.BoardingPassesAsync(bookingId, ct);
        public Task<HomeResponse> HomeAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<BookingListResponse> ListBookingsAsync(string scope, string? pnr = null, string? cursor = null, int? limit = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<DateChangeQuotesResponse> QuoteDateChangeAsync(string bookingId, DateChangeQuotesRequest request, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<CancellationQuote> CancellationQuoteAsync(string bookingId, CancellationToken ct = default) => throw new NotSupportedException();
    }

    // ---- Estados ----
    [Fact]
    public async Task OutcomePendingIsReportedAndTheIntentStaysUnresolvedUntilAFinalState()
    {
        var f = new Fixture(); f.Api.OnDateChange = _ => AfterSalesTests.Changed("PENDING");
        var result = await f.Service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(5)));
        Assert.Equal(EffectKind.Pending, result.Kind); Assert.True(f.Service.HasUnconfirmed(AfterSalesKind.DateChange, Booking)); // MOVIL #18 H1
    }

    // ---- Auditoría MOVIL #18 ----
    [Fact]
    public async Task M18H1_ACancellationPendingKeepsTheIntentUnresolvedAndBlocksOtherWritesUntilAFinalState()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => new CancelBookingResponse(Booking, "XK7P2Q", "CANCELLATION_PENDING");
        var cancel = await f.Service.CancelAsync(Booking, Quote(T.Now.AddMinutes(5)), "OTHER", null);
        Assert.Equal(EffectKind.Pending, cancel.Kind); Assert.True(f.Service.HasUnconfirmed(AfterSalesKind.Cancel, Booking));
        var seats = await f.Service.ChangeSeatsAsync(Booking, new ChangeSeatsRequest([new SeatChange("p1", "s1", "14C")]));
        Assert.Equal(EffectKind.NotAllowed, seats.Kind); Assert.Equal(0, f.Api.Count("seats"));
        f.Api.OnDetail = () => Detail("CANCELLATION_PENDING"); // intermedio: sigue bloqueado
        Assert.Equal(EffectKind.StillProcessing, (await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking)).Kind);
        Assert.Equal(EffectKind.NotAllowed, (await f.Service.ChangeSeatsAsync(Booking, new ChangeSeatsRequest([new SeatChange("p1", "s1", "14C")]))).Kind);
        f.Api.OnDetail = () => Detail("CANCELLED"); // final
        Assert.Equal(EffectKind.Completed, (await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking)).Kind);
        Assert.False(f.Service.AnyUnconfirmed(Booking)); Assert.Equal(0, f.Api.Count("cancel") - 1);
    }

    [Theory]
    [InlineData("baggage")] [InlineData("seats")] [InlineData("datechange")] [InlineData("checkin")]
    public async Task M18H1_EveryIntermediateStateOfTheContractLeavesTheIntentUnresolved(string op)
    {
        var f = new Fixture();
        f.Api.OnBaggage = _ => new AddBaggageResponse("PENDING", "p1", "i1");                                        // 202
        f.Api.OnSeats = _ => new ChangeSeatsResponse(Booking, [new ChangedSeat("p1", "s1", "14C", "PENDING")]);     // boleto PENDING
        f.Api.OnDateChange = _ => AfterSalesTests.Changed("PENDING");                                                // 202 CHANGE_PENDING
        f.Api.OnCheckIn = _ => new CheckInResponse(new CheckInData(new CheckInResult(Booking, "IN_PROGRESS", []), []), []); // IN_PROGRESS
        var kind = op switch { "baggage" => AfterSalesKind.Baggage, "seats" => AfterSalesKind.Seats, "datechange" => AfterSalesKind.DateChange, _ => AfterSalesKind.CheckIn };
        var result = op switch
        {
            "baggage" => await f.Service.AddBaggageAsync(Booking, Bag, 1),
            "seats" => await f.Service.ChangeSeatsAsync(Booking, new ChangeSeatsRequest([new SeatChange("p1", "s1", "14C")])),
            "datechange" => await f.Service.ConfirmDateChangeAsync(Booking, Offer(T.Now.AddMinutes(5))),
            _ => await f.Service.CheckInAsync(Booking)
        };
        Assert.Equal(EffectKind.Pending, result.Kind); Assert.True(f.Service.HasUnconfirmed(kind, Booking));
        var other = op == "checkin" ? await f.Service.CancelAsync(Booking, Quote(T.Now.AddMinutes(5)), "OTHER", null) : await f.Service.CheckInAsync(Booking);
        Assert.Equal(EffectKind.NotAllowed, other.Kind);
    }

    [Fact]
    public async Task M18H1_ABaggageAcceptedButNotYetCountedIsNeverReportedAsNotDoneNorResent()
    {
        var f = new Fixture(); f.Api.OnBaggage = _ => new AddBaggageResponse("PENDING", "p1", "i1");
        await f.Service.AddBaggageAsync(Booking, Bag, 1);
        Assert.Equal(EffectKind.StillProcessing, (await f.Service.VerifyAsync(AfterSalesKind.Baggage, Booking)).Kind); // alreadyPurchased aún 1
        Assert.Equal(EffectKind.StillProcessing, (await f.Service.AddBaggageAsync(Booking, Bag, 1)).Kind); Assert.Equal(1, f.Api.Count("baggage"));
    }

    [Fact]
    public async Task M18H2_AFailedQueryAfter409KeepsTheInProgressMarkAndNeverResends()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 1);
        f.Api.OnDetail = () => throw PurchaseTests.Net(); // la consulta falla
        var quote = Quote(T.Now.AddMinutes(30));
        var first = await T.Drive(f.Service.CancelAsync(Booking, quote, "OTHER", null), f.Time, TimeSpan.FromSeconds(1));
        Assert.Equal(EffectKind.Unconfirmed, first.Kind); Assert.Equal(AfterSalesService.StillProcessingText, first.Message);
        f.Api.OnDetail = () => Detail("CONFIRMED"); // ahora la consulta responde, pero NO es un estado final
        var retry = await f.Service.CancelAsync(Booking, quote, "OTHER", null);
        Assert.Equal(EffectKind.StillProcessing, retry.Kind); Assert.Equal(1, f.Api.Count("cancel")); // no hubo otro POST
        Assert.Equal(EffectKind.StillProcessing, (await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking)).Kind);
        f.Api.OnDetail = () => Detail("CANCELLED");
        Assert.Equal(EffectKind.Completed, (await f.Service.VerifyAsync(AfterSalesKind.Cancel, Booking)).Kind);
    }


    [Fact]
    public async Task AWarmingServerIsRetriedWithTheSameKeyWithoutDuplicating()
    {
        var f = new Fixture(); f.Api.OnCheckIn = n => n < 3 ? throw Err("GATEWAY_UNAVAILABLE", "UNAVAILABLE", true, warming: true) : new CheckInResponse(new CheckInData(new CheckInResult(Booking, "COMPLETED", []), []), []);
        var result = await T.Drive(f.Service.CheckInAsync(Booking), f.Time, TimeSpan.FromSeconds(1));
        Assert.Equal(EffectKind.Completed, result.Kind); Assert.Equal(3, f.Api.Count("checkin")); Assert.Single(f.Api.Calls.Select(c => c.Key).Distinct());
    }

    [Fact]
    public async Task TwoTapsDoNotSendTwice()
    {
        var f = new Fixture(); var gate = new TaskCompletionSource<CheckInResponse>();
        var slow = new SlowCheckIn(f.Api, gate.Task); var service = new AfterSalesService(slow, f.Intents, f.Time, f.User);
        var first = service.CheckInAsync(Booking); var second = await service.CheckInAsync(Booking);
        Assert.Equal(EffectKind.NotAllowed, second.Kind);
        gate.SetResult(new CheckInResponse(new CheckInData(new CheckInResult(Booking, "COMPLETED", []), []), []));
        Assert.Equal(EffectKind.Completed, (await first).Kind); Assert.Equal(1, slow.Sent);
    }
    private sealed class SlowCheckIn(FakeAfterSales inner, Task<CheckInResponse> gate) : IAfterSalesClient
    {
        public int Sent;
        public Task<CheckInResponse> CheckInAsync(string bookingId, string key, string? correlation = null, CancellationToken ct = default) { Sent++; return gate; }
        public Task<AddBaggageResponse> AddBaggageAsync(string bookingId, AddBaggageRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.AddBaggageAsync(bookingId, request, key, correlation, ct);
        public Task<ChangeSeatsResponse> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.ChangeSeatsAsync(bookingId, request, key, correlation, ct);
        public Task<BookingResponse> ConfirmDateChangeAsync(string bookingId, ConfirmDateChangeRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.ConfirmDateChangeAsync(bookingId, request, key, correlation, ct);
        public Task<CancelBookingResponse> CancelBookingAsync(string bookingId, CancelBookingRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.CancelBookingAsync(bookingId, request, key, correlation, ct);
        public Task<BaggageOptionsResponse> BaggageOptionsAsync(string bookingId, CancellationToken ct = default) => inner.BaggageOptionsAsync(bookingId, ct);
        public Task<BookingDetailResponse> BookingDetailAsync(string bookingId, CancellationToken ct = default) => inner.BookingDetailAsync(bookingId, ct);
        public Task<BoardingPassesResponse> BoardingPassesAsync(string bookingId, CancellationToken ct = default) => inner.BoardingPassesAsync(bookingId, ct);
        public Task<HomeResponse> HomeAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<BookingListResponse> ListBookingsAsync(string scope, string? pnr = null, string? cursor = null, int? limit = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<DateChangeQuotesResponse> QuoteDateChangeAsync(string bookingId, DateChangeQuotesRequest request, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<CancellationQuote> CancellationQuoteAsync(string bookingId, CancellationToken ct = default) => throw new NotSupportedException();
    }

    // ---- Sesión: época ----
    [Fact]
    public async Task AResponseFromAFormerSessionIsDiscardedWithoutTouchingAnything()
    {
        var f = new Fixture(); var gate = new TaskCompletionSource<CheckInResponse>();
        var slow = new SlowCheckIn(f.Api, gate.Task); var service = new AfterSalesService(slow, f.Intents, f.Time, f.User);
        var pending = service.CheckInAsync(Booking);
        f.User.SignIn("user-2"); // otra cuenta: otra época
        gate.SetResult(new CheckInResponse(new CheckInData(new CheckInResult(Booking, "COMPLETED", []), []), []));
        var result = await pending;
        Assert.Equal(EffectKind.Discarded, result.Kind); Assert.Null(result.Payload);
        Assert.False(service.HasUnconfirmed(AfterSalesKind.CheckIn, Booking)); // la otra cuenta no ve la intención de la primera
    }

    [Fact]
    public async Task AnUnconfirmedOperationBelongsToItsAccountAndSurvivesARestart()
    {
        var f = new Fixture(); f.Api.OnCancel = _ => throw PurchaseTests.Net();
        await f.Service.CancelAsync(Booking, Quote(T.Now.AddMinutes(5)), "OTHER", null);
        var restarted = f.Make(); // la app se cerró y volvió a abrir: la misma ranura persistente
        Assert.True(restarted.HasUnconfirmed(AfterSalesKind.Cancel, Booking)); Assert.Equal(OperationState.Unconfirmed, restarted.MachineFor(AfterSalesKind.Cancel, Booking).State);
        f.User.SignIn("user-2");
        Assert.False(restarted.HasUnconfirmed(AfterSalesKind.Cancel, Booking)); // otra cuenta del mismo teléfono: nada
        f.User.SignIn("user-1");
        Assert.True(restarted.AnyUnconfirmed(Booking));
    }

    [Fact]
    public async Task WithoutASessionNothingIsSent()
    {
        var f = new Fixture(); f.User.SignOut();
        Assert.Equal(EffectKind.NotAllowed, (await f.Service.CheckInAsync(Booking)).Kind); Assert.Empty(f.Api.Calls);
    }

    // ---- La máquina ----
    [Fact]
    public void TheMachineOnlyAllowsTheDocumentedTransitions()
    {
        var all = Enum.GetValues<OperationState>().SelectMany(s => Enum.GetValues<OperationTrigger>().Select(t => (s, t))).ToList();
        var allowed = new HashSet<(OperationState, OperationTrigger)>
        {
            (OperationState.Idle, OperationTrigger.Send), (OperationState.Sending, OperationTrigger.Applied), (OperationState.Sending, OperationTrigger.Rejected), (OperationState.Sending, OperationTrigger.Uncertain),
            (OperationState.Unconfirmed, OperationTrigger.Send), (OperationState.Unconfirmed, OperationTrigger.Applied), (OperationState.Unconfirmed, OperationTrigger.Rejected), (OperationState.Unconfirmed, OperationTrigger.Uncertain)
        };
        foreach (var (state, trigger) in all)
        {
            var machine = new OperationMachine(state);
            Assert.Equal(allowed.Contains((state, trigger)), machine.Can(trigger));
            if (!allowed.Contains((state, trigger))) Assert.Throws<InvalidOperationTransitionException>(() => machine.Fire(trigger));
        }
    }
}
