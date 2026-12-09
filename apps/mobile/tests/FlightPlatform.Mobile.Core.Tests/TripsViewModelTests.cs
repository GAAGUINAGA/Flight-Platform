using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Passes;
using FlightPlatform.Mobile.Core.Purchase;
using FlightPlatform.Mobile.Core.ViewModels;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>M3 — las pantallas de «Mis viajes» (modelos de vista): lo que se muestra, lo que se ofrece, cada parte opcional caída y el aislamiento al cambiar de sesión.</summary>
public class TripsViewModelTests
{
    private const string B1 = AfterSalesTests.Booking; private const string B2 = "0b8a1c52-6d3e-4f70-9a14-2c5d7e9f1a33";

    private sealed class Fixture
    {
        public FakeTimeProvider Time = T.Time(); public MemoryStore Store = new(); public AfterSalesTests.FakeAfterSales Api = new(); public TestUser User = new("user-1"); public PurchaseTests.FakeNav Nav = new();
        public SessionReads Reads; public OfflinePassStore Offline; public PurchaseIntents Intents; public AfterSalesService Service; public PurchaseTests.FakeBff Bff = new();
        public Fixture()
        {
            var tracker = new FirstContactTracker(Time); tracker.MarkOk();
            Reads = new SessionReads(new ReadRunner(Time, tracker, jitter: () => 0.5), User); Offline = new OfflinePassStore(Store, Time);
            Intents = new PurchaseIntents(Store, () => Guid.NewGuid().ToString()); Service = new AfterSalesService(Api, Intents, Time, User);
        }
        public HomeViewModel Home() => new(Api, Reads, Nav, Offline);
        public TripsViewModel Trips() => new(Api, Reads, Nav, Offline);
        public TripDetailViewModel Detail() => new(Api, Reads, Nav, Offline);
        public ManageViewModel Manage() => new(Api, Service, Reads, Nav, Time);
        public CheckInViewModel CheckIn() => new(Api, Service, Reads, Nav, Offline);
    }

    private static BookingListItem Item(string id, string status = "CONFIRMED", string[]? actions = null, string pnr = "XK7P2Q") => new(id, pnr, status, new Money("USD", "120.00"), actions ?? [BookingActions.CheckIn], "UIO", "GYE", "2027-01-10");
    private static BookingDetailResponse DetailOf(string[] actions, IReadOnlyList<BoardingPass>? passes, string status = "CONFIRMED", IReadOnlyList<DegradedPart>? degraded = null, string at = "2027-01-10T15:00:00Z")
        => new(new BookingDetailData(AfterSalesTests.Detail(status, at: at).Data.Booking with { AvailableActions = actions }, passes, [new SegmentFlightStatus("s1", null)]), degraded ?? []);

    // ---- Inicio (E07) ----
    [Fact]
    public async Task HomeShowsTheNextTripAndTheActiveBookings()
    {
        var f = new Fixture();
        f.Api.OnHome = () => new HomeResponse(new HomeData([Item(B1), Item(B2, pnr: "ZZ9999")], new NextTrip(Item(B1), "s1", "GA101", new("UIO", DateTimeOffset.Parse("2027-01-10T15:00:00Z")), new("GYE", DateTimeOffset.Parse("2027-01-10T15:55:00Z")), AfterSalesTests.Detail().Data.Booking == null ? null : null)), []);
        var vm = f.Home(); await vm.LoadAsync();
        Assert.True(vm.HasNextTrip); Assert.Equal("GA101", vm.NextTrip!.Flight); Assert.Equal(2, vm.Bookings.Count); Assert.False(vm.HasNotice); Assert.False(vm.IsEmpty);
    }

    [Fact]
    public async Task HomeWithAFailedOptionalPartShowsTheRestWithANotice()
    {
        var f = new Fixture();
        f.Api.OnHome = () => new HomeResponse(new HomeData([Item(B1)], new NextTrip(Item(B1))), [new DegradedPart("flightStatus", "BAD_GATEWAY", true)]);
        var vm = f.Home(); await vm.LoadAsync();
        Assert.True(vm.HasNextTrip); Assert.Null(vm.NextTrip!.FlightStatus); Assert.Single(vm.Bookings); Assert.True(vm.HasNotice);
    }

    [Fact]
    public async Task HomeWithoutBookingsIsEmptyAndWithoutASessionOffersToSignIn()
    {
        var f = new Fixture(); f.Api.OnHome = () => new HomeResponse(new HomeData([]), []);
        var vm = f.Home(); await vm.LoadAsync(); Assert.True(vm.IsEmpty);
        f.User.SignOut(); await vm.LoadAsync(); Assert.True(vm.NeedsLogin); Assert.False(vm.IsEmpty); Assert.Equal(1, f.Api.Count("home"));
    }

    [Fact]
    public async Task HomeFailureShowsTheErrorWithRetry()
    {
        var f = new Fixture(); f.Api.OnHome = () => throw PurchaseTests.Err("GATEWAY_UNAVAILABLE", "UNAVAILABLE", true, warming: true);
        var vm = f.Home(); var run = T.Drive(vm.LoadAsync().ContinueWith(_ => 0), f.Time, TimeSpan.FromSeconds(10), 400);
        await run; Assert.True(vm.HasError); Assert.True(vm.CanRetry); Assert.False(vm.IsEmpty);
    }

    // ---- Mis viajes (E12) ----
    [Fact]
    public async Task TripsAsksTheServerForTheSelectedScopeAndPaginatesWithoutRepeating()
    {
        var f = new Fixture(); var pages = new Queue<BookingListResponse>([new([Item(B1)], "CUR1"), new([Item(B1), Item(B2, pnr: "ZZ9999")], null)]);
        f.Api.OnList = () => pages.Dequeue();
        var vm = f.Trips(); await vm.LoadAsync();
        Assert.Equal(("upcoming", null, null, 10), f.Api.Lists[0]); Assert.True(vm.HasMore); Assert.Single(vm.Items);
        await vm.LoadMoreCommand.ExecuteAsync(null);
        Assert.Equal("CUR1", f.Api.Lists[1].Cursor); Assert.Equal(2, vm.Items.Count); Assert.False(vm.HasMore); // el repetido no se duplica
        f.Api.OnList = () => new BookingListResponse([Item(B2, "CANCELLED", [])], null);
        await vm.PickScopeCommand.ExecuteAsync(TripsViewModel.Scopes[2]);
        Assert.Equal("cancelled", f.Api.Lists.Last().Scope); Assert.Single(vm.Items); Assert.True(vm.Items[0].IsCancelled);
    }

    [Theory]
    [InlineData("ab")]
    [InlineData("abc def")]
    [InlineData("ABCDEFGHIJKLM")]
    [InlineData("AB-CD1")]
    public async Task AnInvalidPnrIsRejectedWithoutCallingTheServer(string pnr)
    {
        var f = new Fixture(); var vm = f.Trips(); vm.Pnr = pnr; await vm.LoadAsync();
        Assert.True(vm.HasPnrError); Assert.Equal(0, f.Api.Count("list"));
    }

    [Fact]
    public async Task TheSearchByPnrIsSentAndEmptyResultsHaveTheirOwnMessage()
    {
        var f = new Fixture(); f.Api.OnList = () => new BookingListResponse([], null);
        var vm = f.Trips(); vm.Pnr = " xk7p2q "; await vm.LoadAsync();
        Assert.Equal("xk7p2q", f.Api.Lists[0].Pnr); Assert.True(vm.IsEmpty); Assert.Equal("No encontramos reservas con ese código.", vm.EmptyText);
    }

    [Fact]
    public async Task AccountSwitchWhileLoadingNeverShowsTheOtherAccountsTrips()
    {
        var f = new Fixture(); var gate = new TaskCompletionSource<BookingListResponse>();
        var slow = new SlowList(f.Api, gate.Task); var vm = new TripsViewModel(slow, f.Reads, f.Nav);
        var loading = vm.LoadAsync();
        f.User.SignIn("user-2"); // otra cuenta mientras la respuesta de la primera viaja
        gate.SetResult(new BookingListResponse([Item(B1)], null)); await loading;
        Assert.Empty(vm.Items); Assert.False(vm.HasError);
    }
    private sealed class SlowList(AfterSalesTests.FakeAfterSales inner, Task<BookingListResponse> gate) : IAfterSalesClient
    {
        public Task<BookingListResponse> ListBookingsAsync(string scope, string? pnr = null, string? cursor = null, int? limit = null, CancellationToken ct = default) => gate;
        public Task<HomeResponse> HomeAsync(CancellationToken ct = default) => inner.HomeAsync(ct);
        public Task<BookingDetailResponse> BookingDetailAsync(string bookingId, CancellationToken ct = default) => inner.BookingDetailAsync(bookingId, ct);
        public Task<BaggageOptionsResponse> BaggageOptionsAsync(string bookingId, CancellationToken ct = default) => inner.BaggageOptionsAsync(bookingId, ct);
        public Task<AddBaggageResponse> AddBaggageAsync(string bookingId, AddBaggageRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.AddBaggageAsync(bookingId, request, key, correlation, ct);
        public Task<ChangeSeatsResponse> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.ChangeSeatsAsync(bookingId, request, key, correlation, ct);
        public Task<DateChangeQuotesResponse> QuoteDateChangeAsync(string bookingId, DateChangeQuotesRequest request, CancellationToken ct = default) => inner.QuoteDateChangeAsync(bookingId, request, ct);
        public Task<BookingResponse> ConfirmDateChangeAsync(string bookingId, ConfirmDateChangeRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.ConfirmDateChangeAsync(bookingId, request, key, correlation, ct);
        public Task<CancellationQuote> CancellationQuoteAsync(string bookingId, CancellationToken ct = default) => inner.CancellationQuoteAsync(bookingId, ct);
        public Task<CancelBookingResponse> CancelBookingAsync(string bookingId, CancelBookingRequest request, string key, string? correlation = null, CancellationToken ct = default) => inner.CancelBookingAsync(bookingId, request, key, correlation, ct);
        public Task<CheckInResponse> CheckInAsync(string bookingId, string key, string? correlation = null, CancellationToken ct = default) => inner.CheckInAsync(bookingId, key, correlation, ct);
        public Task<BoardingPassesResponse> BoardingPassesAsync(string bookingId, CancellationToken ct = default) => inner.BoardingPassesAsync(bookingId, ct);
    }

    // ---- Detalle (E13) ----
    [Fact]
    public async Task DetailOffersOnlyTheActionsTheServerReturns()
    {
        var f = new Fixture();
        f.Api.OnDetail = () => DetailOf([BookingActions.Cancel, BookingActions.AddBaggage], []);
        var vm = f.Detail(); await vm.LoadAsync(B1);
        Assert.True(vm.CanCancel); Assert.True(vm.CanAddBaggage); Assert.False(vm.CanCheckIn); Assert.False(vm.CanChangeSeats); Assert.False(vm.CanChangeDate); Assert.True(vm.CanManage);
        f.Api.OnDetail = () => DetailOf([], []); await vm.LoadAsync(B1);
        Assert.False(vm.CanManage); Assert.False(vm.CanCancel);
    }

    [Fact]
    public async Task DetailWithNoPassesShowsNoPassSectionAndAFailedPassesPartShowsTheRestWithANotice()
    {
        var f = new Fixture();
        f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], [], "CONFIRMED");
        var vm = f.Detail(); await vm.LoadAsync(B1); Assert.False(vm.HasPasses); Assert.False(vm.HasNotice); Assert.Equal("XK7P2Q", vm.Pnr);
        f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], null, degraded: [new DegradedPart("passes", "GATEWAY_UNAVAILABLE", true)]);
        await vm.LoadAsync(B1); Assert.True(vm.HasNotice); Assert.Equal("XK7P2Q", vm.Pnr); Assert.False(vm.HasPasses); Assert.Single(vm.Passengers);
    }

    [Fact]
    public async Task APassSeenOnlineIsSavedForOfflineAndShownWhenThePassesPartFailsLater()
    {
        var f = new Fixture(); var pass = AfterSalesTests.Pass();
        f.Api.OnDetail = () => DetailOf([], [pass], at: T.Now.AddDays(3).ToString("O"));
        var vm = f.Detail(); await vm.LoadAsync(B1);
        Assert.True(vm.HasPasses); Assert.False(vm.PassesAreOffline);
        f.Api.OnDetail = () => DetailOf([], null, degraded: [new DegradedPart("passes", "GATEWAY_UNAVAILABLE", true)], at: T.Now.AddDays(3).ToString("O"));
        await vm.LoadAsync(B1);
        Assert.True(vm.HasPasses); Assert.True(vm.PassesAreOffline); Assert.Equal(pass.Barcode, vm.Passes[0].Pass.Barcode);
        f.User.SignIn("user-2"); await vm.LoadAsync(B1); // otra cuenta: no ve los pases guardados de la primera
        Assert.False(vm.HasPasses);
    }

    [Fact]
    public async Task APassForAPastFlightIsNeverSavedAndACancelledBookingDeletesTheSavedOne()
    {
        var f = new Fixture(); var pass = AfterSalesTests.Pass();
        f.Api.OnDetail = () => DetailOf([], [pass], at: T.Now.AddDays(-2).ToString("O"));
        var vm = f.Detail(); await vm.LoadAsync(B1); Assert.Null(await f.Offline.LoadAsync("user-1", B1));
        f.Api.OnDetail = () => DetailOf([], [pass], at: T.Now.AddDays(3).ToString("O")); await vm.LoadAsync(B1); Assert.NotNull(await f.Offline.LoadAsync("user-1", B1));
        f.Api.OnDetail = () => DetailOf([], [pass], "CANCELLED", at: T.Now.AddDays(3).ToString("O")); await vm.LoadAsync(B1);
        Assert.Null(await f.Offline.LoadAsync("user-1", B1)); // el servidor la invalidó
    }

    [Fact]
    public async Task ABookingOfAnotherUserIsNotFoundAndShowsNothing()
    {
        var f = new Fixture(); f.Api.OnDetail = () => throw PurchaseTests.Err("NOT_FOUND", "NOT_FOUND");
        var vm = f.Detail(); await vm.LoadAsync(B2);
        Assert.True(vm.NotFound); Assert.False(vm.HasBooking); Assert.Equal("", vm.Pnr); Assert.False(vm.CanRetry);
    }

    // ---- Gestionar ----
    [Fact]
    public async Task ManageOnlyShowsTheSectionsTheServerOffers()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.Cancel], []);
        var vm = f.Manage(); await vm.LoadAsync(B1);
        Assert.True(vm.CanCancel); Assert.False(vm.CanAddBaggage); Assert.False(vm.CanChangeSeats); Assert.False(vm.CanChangeDate); Assert.Empty(vm.Baggage); Assert.Empty(vm.Seats); Assert.Equal(0, f.Api.Count("options"));
    }

    [Fact]
    public async Task ManageSeatsAreTypedValidatedLocallyAndSentOnlyWhenChanged()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.ChangeSeats], []);
        var vm = f.Manage(); await vm.LoadAsync(B1);
        Assert.NotEmpty(vm.Seats); Assert.Equal(0, f.Api.Count("seats"));
        vm.Seats[0].Selected = "1x"; await vm.ChangeSeatsCommand.ExecuteAsync(null); Assert.True(vm.SeatsPanel.IsError); Assert.Equal(0, f.Api.Count("seats"));
        vm.Seats[0].Selected = " 12b "; Assert.Equal("12B", vm.Seats[0].Selected); Assert.True(vm.Seats[0].Changed);
        await vm.ChangeSeatsCommand.ExecuteAsync(null); Assert.Equal(1, f.Api.Count("seats")); Assert.Equal("Asientos cambiados.", vm.SeatsPanel.Message);
    }

    [Fact]
    public async Task ManageBaggageRespectsTheMaximumAndBuyingRefreshesTheBooking()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.AddBaggage], []);
        f.Api.OnOptions = () => new BaggageOptionsResponse([new BaggageOption("p1", "i1", new Money("USD", "35.00"), 3, 2), new BaggageOption("p1", "i2", new Money("USD", "35.00"), 3, 3)]);
        var vm = f.Manage(); await vm.LoadAsync(B1);
        Assert.Equal(1, vm.Baggage[0].Remaining); Assert.True(vm.Baggage[0].CanBuy); Assert.False(vm.Baggage[1].CanBuy);
        vm.Baggage[0].MoreCommand.Execute(null); Assert.Equal(1, vm.Baggage[0].Quantity); // no pasa del máximo
        await vm.BuyBaggageCommand.ExecuteAsync(vm.Baggage[0]);
        Assert.Equal("Equipaje agregado.", vm.BaggagePanel.Message); Assert.Equal(1, f.Api.Count("baggage")); Assert.True(f.Api.Count("detail") >= 2);
    }

    [Fact]
    public async Task ManageUnconfirmedOperationOffersToVerifyAndNeverToRepeatBlindly()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.AddBaggage], []); f.Api.OnBaggage = _ => throw PurchaseTests.Net();
        var vm = f.Manage(); await vm.LoadAsync(B1);
        await vm.BuyBaggageCommand.ExecuteAsync(vm.Baggage[0]);
        Assert.True(vm.BaggagePanel.Unconfirmed); Assert.True(vm.BaggagePanel.CanVerify); Assert.False(vm.BaggagePanel.CanAct);
        // tras reiniciar la pantalla la operación sigue sin confirmar
        var again = f.Manage(); await again.LoadAsync(B1); Assert.True(again.BaggagePanel.Unconfirmed);
        await again.VerifyCommand.ExecuteAsync("baggage"); // E14: alreadyPurchased no cambió → no se realizó
        Assert.True(again.BaggagePanel.NotApplied); Assert.True(again.BaggagePanel.CanAct); Assert.Equal(1, f.Api.Count("baggage"));
        again.AbandonCommand.Execute("baggage"); Assert.False(again.BaggagePanel.Unconfirmed); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Baggage, B1));
    }

    [Fact]
    public async Task ManageDateChangeValidatesTheDateAndAnExpiredOfferForcesANewQuote()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.ChangeDate], []);
        f.Api.OnQuoteDate = () => new DateChangeQuotesResponse([AfterSalesTests.Offer(T.Now.AddMinutes(5), "36.20")]);
        var vm = f.Manage(); await vm.LoadAsync(B1);
        Assert.Single(vm.Dates); vm.Dates[0].NewDate = "20270112";
        Assert.Equal("2027-01-12", vm.Dates[0].NewDate);
        vm.Dates[0].NewDate = "2027-1"; await vm.QuoteDateCommand.ExecuteAsync(null); Assert.True(vm.DatePanel.IsError); Assert.Equal(0, f.Api.Count("quotedate"));
        vm.Dates[0].NewDate = "20270112"; await vm.QuoteDateCommand.ExecuteAsync(null);
        Assert.Single(vm.Offers); Assert.True(vm.Offers[0].HasPayment);
        f.Time.Advance(TimeSpan.FromMinutes(10)); // la cotización venció por la hora: jamás se confirma
        await vm.ConfirmDateCommand.ExecuteAsync(vm.Offers[0]);
        Assert.Equal(0, f.Api.Count("datechange")); Assert.Equal(AfterSalesService.QuoteExpiredText, vm.DatePanel.Message); Assert.Empty(vm.Offers);
    }

    [Fact]
    public async Task ManageCancellationUsesTheServerQuoteAndAnExpiredQuoteAsksToQuoteAgain()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.Cancel], []);
        f.Api.OnCancelQuote = () => AfterSalesTests.Quote(T.Now.AddMinutes(5));
        var vm = f.Manage(); await vm.LoadAsync(B1);
        await vm.QuoteCancelCommand.ExecuteAsync(null); Assert.True(vm.HasCancelQuote); Assert.Contains("90", vm.CancelQuoteText);
        f.Api.OnCancel = _ => throw PurchaseTests.Err("QUOTE_EXPIRED", "GONE");
        await vm.ConfirmCancelCommand.ExecuteAsync(null);
        Assert.False(vm.HasCancelQuote); Assert.Equal(AfterSalesService.QuoteExpiredText, vm.CancelPanel.Message); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.Cancel, B1));
        await vm.QuoteCancelCommand.ExecuteAsync(null); Assert.True(vm.HasCancelQuote); // se cotiza de nuevo
        Assert.Equal(2, f.Api.Count("cancelquote"));
    }

    // ---- Check-in ----
    [Fact]
    public async Task CheckInShowsThePassesAndSavesThemForOffline()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], [], at: T.Now.AddDays(1).ToString("O"));
        var vm = f.CheckIn(); await vm.LoadAsync(B1); Assert.True(vm.CanCheckIn);
        await vm.CheckInCommand.ExecuteAsync(null);
        Assert.True(vm.HasPasses); Assert.Equal(AfterSalesTests.Pass().Barcode, vm.Passes[0].BarcodeText); Assert.NotNull(vm.Passes[0].Code); Assert.False(vm.CanCheckIn);
        Assert.Equal(AfterSalesTests.Pass().Barcode, Passes.QrCodes.Decode(vm.Passes[0].Code!)); // el QR dice EXACTAMENTE el código del servidor
        Assert.NotNull(await f.Offline.LoadAsync("user-1", B1));
    }

    [Fact]
    public async Task CheckInWhoseCodesDoNotLoadKeepsTheResultNeverRepeatsTheCheckInAndLoadsThePassesAfter()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], []);
        f.Api.OnCheckIn = _ => new CheckInResponse(new CheckInData(new CheckInResult(B1, "COMPLETED", [new CheckInPassenger("p1", "CHECKED_IN", [])]), null), [new DegradedPart("passes", "GATEWAY_UNAVAILABLE", true)]);
        var vm = f.CheckIn(); await vm.LoadAsync(B1); await vm.CheckInCommand.ExecuteAsync(null);
        Assert.True(vm.PassesNotLoaded); Assert.False(vm.HasPasses); Assert.False(vm.CanCheckIn); Assert.Equal(1, f.Api.Count("checkin"));
        f.Api.OnPasses = () => new BoardingPassesResponse([AfterSalesTests.Pass()]);
        await vm.LoadPassesCommand.ExecuteAsync(null);
        Assert.True(vm.HasPasses); Assert.False(vm.PassesNotLoaded); Assert.Equal(1, f.Api.Count("checkin"));
    }

    [Fact]
    public async Task CheckInOutsideTheWindowShowsTheServerMessageAndOffersNothingToRepeat()
    {
        var f = new Fixture(); f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], []); f.Api.OnCheckIn = _ => throw PurchaseTests.Err("CHECK_IN_NOT_AVAILABLE", "CONFLICT");
        var vm = f.CheckIn(); await vm.LoadAsync(B1); await vm.CheckInCommand.ExecuteAsync(null);
        Assert.True(vm.Panel.IsError); Assert.False(vm.Panel.Unconfirmed); Assert.Equal("mensaje del servidor", vm.Panel.Message);
    }

    [Fact]
    public async Task OfflineCheckInScreenShowsTheSavedPassesWhenTheDetailCannotBeLoaded()
    {
        var f = new Fixture(); var pass = AfterSalesTests.Pass(); await f.Offline.SaveAsync("user-1", B1, [pass], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1));
        f.Api.OnDetail = () => throw PurchaseTests.Net();
        var vm = f.CheckIn(); var run = T.Drive(vm.LoadAsync(B1).ContinueWith(_ => 0), f.Time, TimeSpan.FromSeconds(10), 400); await run;
        Assert.True(vm.OfflineMode); Assert.True(vm.HasPasses); Assert.Equal(pass.Barcode, vm.Passes[0].BarcodeText);
    }

    // ---- Estado de vuelo (E05) ----
    [Fact]
    public async Task FlightStatusValidatesBeforeAskingAndShowsTheResult()
    {
        var f = new Fixture(); var bff = new StatusBff();
        var tracker = new FirstContactTracker(f.Time); tracker.MarkOk();
        var vm = new FlightStatusViewModel(bff, new ReadRunner(f.Time, tracker, jitter: () => 0.5), f.Time);
        vm.FlightNumber = "ga 101-"; Assert.Equal("GA101", vm.FlightNumber); vm.Date = "2027-1"; await vm.SearchCommand.ExecuteAsync(null);
        Assert.True(vm.HasError); Assert.Equal(0, bff.Calls);
        vm.FlightNumber = "G"; vm.Date = "20270110"; await vm.SearchCommand.ExecuteAsync(null); Assert.True(vm.HasError); Assert.Equal(0, bff.Calls);
        vm.FlightNumber = "GA101"; await vm.SearchCommand.ExecuteAsync(null);
        Assert.True(vm.HasResult); Assert.Equal("Retrasado", vm.StatusText); Assert.True(vm.IsDelayed); Assert.Equal(1, bff.Calls);
        bff.Fail = PurchaseTests.Err("NOT_FOUND", "NOT_FOUND"); await vm.SearchCommand.ExecuteAsync(null); Assert.False(vm.HasResult); Assert.Equal("No encontramos información de ese vuelo para esa fecha.", vm.Error);
    }
    private sealed class StatusBff : IBffClient
    {
        public int Calls; public BffException? Fail;
        public Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default)
        {
            Calls++; if (Fail is not null) return Task.FromException<FlightStatus>(Fail);
            return Task.FromResult(new FlightStatus(flightNumber, date, "DELAYED", 25, new FlightStatusEndpoint("UIO", "T1", "A4", DateTimeOffset.Parse("2027-01-10T10:00:00-05:00"), DateTimeOffset.Parse("2027-01-10T10:25:00-05:00"), null), new FlightStatusEndpoint("GYE", null, null, DateTimeOffset.Parse("2027-01-10T10:55:00-05:00"), null, null)));
        }
        public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<AirportsResponse> AirportsAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<MeResponse> MeAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest request, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<SeatMapsResponse> SeatMapsAsync(string offerId, IReadOnlyList<string> segmentIds, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<HoldResponse> CreateHoldAsync(HoldRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<HoldStatusResponse> GetHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
    }

    // ---- Aislamiento al cambiar de sesión ----
    [Fact]
    public async Task ResetRemovesEverythingFromTheScreensWhenTheSessionChanges()
    {
        var f = new Fixture(); f.Api.OnHome = () => new HomeResponse(new HomeData([Item(B1)], new NextTrip(Item(B1))), []);
        f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn, BookingActions.Cancel], [AfterSalesTests.Pass()], at: T.Now.AddDays(1).ToString("O")); f.Api.OnList = () => new BookingListResponse([Item(B1)], "C");
        var home = f.Home(); var trips = f.Trips(); var detail = f.Detail();
        await home.LoadAsync(); await trips.LoadAsync(); await detail.LoadAsync(B1);
        foreach (var vm in new Loadable[] { home, trips, detail }) vm.Reset();
        Assert.Empty(home.Bookings); Assert.Null(home.NextTrip); Assert.Empty(trips.Items); Assert.False(trips.HasMore);
        Assert.Equal("", detail.Pnr); Assert.Empty(detail.Passengers); Assert.Empty(detail.Passes); Assert.False(detail.CanCancel); Assert.False(detail.CanCheckIn);
    }

    // =============================== Auditoría MOVIL #17 ===============================
    private sealed class SlowStore(MemoryStore inner) : ISecureStore
    {
        public TaskCompletionSource? Gate { get; set; }
        public async Task<string?> GetAsync(string key) { var g = Gate; if (g is not null && key.StartsWith("gabatair.passes.", StringComparison.Ordinal) && key != OfflinePassStore.IndexKey) await g.Task; return await inner.GetAsync(key); }
        public Task SetAsync(string key, string value) => inner.SetAsync(key, value);
        public void Remove(string key) => inner.Remove(key);
    }
    private static async Task RunAsync(Task task, Fixture f) => await T.Drive(task.ContinueWith(_ => 0), f.Time, TimeSpan.FromSeconds(10), 400);

    [Fact]
    public async Task H8_ASlowSecureStorageReadStartedByAccountANeverPublishesItsPassAfterTheSwitchToB()
    {
        var f = new Fixture(); var slow = new SlowStore(f.Store); var offline = new OfflinePassStore(slow, f.Time);
        await offline.SaveAsync("user-1", B1, [AfterSalesTests.Pass()], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1));
        f.Api.OnDetail = () => throw PurchaseTests.Net();
        var vm = new CheckInViewModel(f.Api, f.Service, f.Reads, f.Nav, offline);
        slow.Gate = new TaskCompletionSource();
        var load = vm.LoadAsync(B1); var run = RunAsync(load, f);
        for (var i = 0; i < 50 && !load.IsCompleted; i++) await Task.Delay(5); // la lectura está esperando el almacén
        f.User.SignIn("user-2"); vm.Reset();
        slow.Gate.SetResult(); await run;
        Assert.False(vm.HasPasses); Assert.Empty(vm.Passes); Assert.False(vm.OfflineMode);
    }

    [Fact]
    public async Task H8_TheSavedPassAccessAlsoDiscardsAReadThatFinishesInAnotherSession()
    {
        var f = new Fixture(); var slow = new SlowStore(f.Store); var offline = new OfflinePassStore(slow, f.Time);
        await offline.SaveAsync("user-1", B1, [AfterSalesTests.Pass()], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1), "XK7P2Q");
        var saved = new SavedPassesViewModel(offline, f.Reads, f.Nav);
        slow.Gate = new TaskCompletionSource(); var refresh = saved.RefreshAsync();
        f.User.SignIn("user-2"); slow.Gate.SetResult(); await refresh;
        Assert.Empty(saved.Items); Assert.False(saved.HasItems);
    }

    [Theory]
    [InlineData("CANCELLED", true)]
    [InlineData("CONFIRMED", true)]
    public async Task H7_WhenTheServerReturnsTheBookingWithoutPassesTheSavedPassIsDeletedAtOnceAndNeverReturnsOffline(string status, bool emptyList)
    {
        var f = new Fixture(); var pass = AfterSalesTests.Pass();
        await f.Offline.SaveAsync("user-1", B1, [pass], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1), "XK7P2Q");
        f.Api.OnDetail = () => DetailOf([], emptyList ? [] : null, status, at: T.Now.AddDays(3).ToString("O"));
        var vm = f.CheckIn(); await vm.LoadAsync(B1);
        Assert.False(vm.HasPasses); Assert.Null(await f.Offline.LoadAsync("user-1", B1)); // se borró en ese momento
        f.Api.OnDetail = () => throw PurchaseTests.Net();
        var again = f.CheckIn(); await RunAsync(again.LoadAsync(B1), f);
        Assert.False(again.HasPasses); Assert.False(again.OfflineMode); Assert.Empty(again.Passes);
    }

    [Fact]
    public async Task H7_APassEndpointReturningNoPassesAlsoDeletesTheSavedCopy()
    {
        var f = new Fixture(); await f.Offline.SaveAsync("user-1", B1, [AfterSalesTests.Pass()], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1));
        f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], null, at: T.Now.AddDays(3).ToString("O")); // pases sin cargar: se muestran los guardados
        var vm = f.CheckIn(); await vm.LoadAsync(B1); Assert.True(vm.HasPasses);
        f.Api.OnPasses = () => new BoardingPassesResponse([]); await ((CommunityToolkit.Mvvm.Input.IAsyncRelayCommand)vm.LoadPassesCommand).ExecuteAsync(null);
        Assert.False(vm.HasPasses); Assert.Null(await f.Offline.LoadAsync("user-1", B1));
    }

    [Fact]
    public async Task H6_WithoutNetworkHomeTripsAndDetailLeadToTheSavedPassAndOnlyForTheSameAccount()
    {
        var f = new Fixture(); await f.Offline.SaveAsync("user-1", B1, [AfterSalesTests.Pass()], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1), "XK7P2Q");
        f.Api.OnHome = () => throw PurchaseTests.Net(); f.Api.OnList = () => throw PurchaseTests.Net(); f.Api.OnDetail = () => throw PurchaseTests.Net();
        var home = f.Home(); var trips = f.Trips(); var detail = f.Detail();
        await RunAsync(home.LoadAsync(), f); await RunAsync(trips.LoadAsync(), f); await RunAsync(detail.LoadAsync(B1), f);
        foreach (var saved in new[] { home.Saved, trips.Saved, detail.Saved })
        {
            Assert.True(saved.HasItems); Assert.Equal("Reserva XK7P2Q", saved.Items[0].Title);
            await ((CommunityToolkit.Mvvm.Input.IAsyncRelayCommand<string>)saved.OpenCommand).ExecuteAsync(B1);
        }
        Assert.Equal(3, f.Nav.Routes.Count(r => r == TripRoutes.CheckIn(B1)));
        f.User.SignIn("user-2"); home.Reset();
        await RunAsync(home.LoadAsync(), f); Assert.False(home.Saved.HasItems); // otra cuenta: nada
    }

    [Fact]
    public void H9_ARecoveredPurchaseOpensTheFoundBookingDetailNotAnEmptyConfirmation()
    {
        Assert.Equal(TripRoutes.Detail(B1), new ResolveResult(ResolveKind.ConfirmedWithDetail, "ok", B1).ConfirmedRoute);
        Assert.Equal(TripRoutes.Detail(B1), new BeginResult(BeginKind.PreviousConfirmed, "ok", B1).ConfirmedRoute);
        Assert.Equal(Routes.Confirmation, new ResolveResult(ResolveKind.ConfirmedWithDetail).ConfirmedRoute); // con el resultado en memoria
        Assert.Null(new ResolveResult(ResolveKind.ConfirmedWithoutDetail, "ok").ConfirmedRoute); Assert.Null(new ResolveResult(ResolveKind.Cleared).ConfirmedRoute);
    }

    // ---- Auditoría MOVIL #18 ----
    [Fact]
    public async Task M18H3_A409BoardingPassNotAvailableFromViewPassesDeletesTheSavedPassAndItNeverReturnsOffline()
    {
        var f = new Fixture(); await f.Offline.SaveAsync("user-1", B1, [AfterSalesTests.Pass()], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1), "XK7P2Q");
        f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], null, at: T.Now.AddDays(3).ToString("O")); // pases sin cargar: se muestran los guardados
        var vm = f.CheckIn(); await vm.LoadAsync(B1); Assert.True(vm.HasPasses);
        f.Api.OnPasses = () => throw PurchaseTests.Err("BOARDING_PASS_NOT_AVAILABLE", "CONFLICT");
        await ((CommunityToolkit.Mvvm.Input.IAsyncRelayCommand)vm.LoadPassesCommand).ExecuteAsync(null);
        Assert.False(vm.HasPasses); Assert.Empty(vm.Passes); Assert.Null(await f.Offline.LoadAsync("user-1", B1)); Assert.Equal("Aún no hay pases disponibles.", vm.Panel.Message);
        f.Api.OnDetail = () => throw PurchaseTests.Net();
        var again = f.CheckIn(); await RunAsync(again.LoadAsync(B1), f);
        Assert.False(again.HasPasses); Assert.False(again.OfflineMode);
    }

    [Fact]
    public async Task M18H3_ANetworkFailureOfViewPassesStillShowsTheSavedPass()
    {
        var f = new Fixture(); await f.Offline.SaveAsync("user-1", B1, [AfterSalesTests.Pass()], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1));
        f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], null, at: T.Now.AddDays(3).ToString("O"));
        var vm = f.CheckIn(); await vm.LoadAsync(B1);
        f.Api.OnPasses = () => throw PurchaseTests.Net();
        await RunAsync(((CommunityToolkit.Mvvm.Input.IAsyncRelayCommand)vm.LoadPassesCommand).ExecuteAsync(null), f);
        Assert.True(vm.HasPasses); Assert.NotNull(await f.Offline.LoadAsync("user-1", B1));
    }

    // ---- MOVIL #19, H3: un solo tratamiento de «pase retirado» en TODOS los caminos que leen pases ----
    private static Task Exec(CommunityToolkit.Mvvm.Input.IAsyncRelayCommand c) => c.ExecuteAsync(null);

    private static async Task<(Fixture F, CheckInViewModel Vm)> WithSavedPass()
    {
        var f = new Fixture(); await f.Offline.SaveAsync("user-1", B1, [AfterSalesTests.Pass()], T.Now.AddDays(1), T.Now.AddDays(1).AddHours(1), "XK7P2Q");
        f.Api.OnDetail = () => DetailOf([BookingActions.CheckIn], null, at: T.Now.AddDays(3).ToString("O"));
        var vm = f.CheckIn(); await vm.LoadAsync(B1); Assert.True(vm.HasPasses);
        return (f, vm);
    }

    private static async Task AssertRetiredEverywhere(Fixture f, CheckInViewModel vm)
    {
        Assert.False(vm.HasPasses); Assert.Empty(vm.Passes); Assert.Null(await f.Offline.LoadAsync("user-1", B1));
        Assert.DoesNotContain("No se realizó", vm.Panel.Message ?? "");
        f.Api.OnDetail = () => throw PurchaseTests.Net(); f.Api.OnPasses = () => throw PurchaseTests.Net();
        var again = f.CheckIn(); await RunAsync(again.LoadAsync(B1), f);
        Assert.False(again.HasPasses); Assert.False(again.OfflineMode);
    }

    [Fact]
    public async Task M19H3_VerifyCheckInMustInvalidateRetiredPass()
    {
        var (f, vm) = await WithSavedPass();
        f.Api.OnCheckIn = _ => throw PurchaseTests.Net();
        await RunAsync(Exec(vm.CheckInCommand), f); Assert.True(vm.Panel.Unconfirmed);
        f.Api.OnPasses = () => throw PurchaseTests.Err("BOARDING_PASS_NOT_AVAILABLE", "CONFLICT");
        await RunAsync(Exec(vm.VerifyCommand), f);
        Assert.Equal(AfterSalesService.PassRetiredText, vm.Panel.Message); Assert.False(vm.Panel.Unconfirmed); Assert.False(f.Service.HasUnconfirmed(AfterSalesKind.CheckIn, B1));
        await AssertRetiredEverywhere(f, vm);
    }

    public enum PassPath { ViewPasses, CheckInRejected, VerifyAfterLostResponse, VerifyAfterInProgress409 }

    [Theory]
    [InlineData(PassPath.ViewPasses)]
    [InlineData(PassPath.CheckInRejected)]
    [InlineData(PassPath.VerifyAfterLostResponse)]
    [InlineData(PassPath.VerifyAfterInProgress409)]
    public async Task M19H3_EveryPathThatReadsPassesTreatsARetirementTheSameWay(PassPath path)
    {
        var (f, vm) = await WithSavedPass();
        var retired = PurchaseTests.Err("BOARDING_PASS_NOT_AVAILABLE", "CONFLICT");
        switch (path)
        {
            case PassPath.ViewPasses: f.Api.OnPasses = () => throw retired; await RunAsync(Exec(vm.LoadPassesCommand), f); break;
            case PassPath.CheckInRejected: f.Api.OnCheckIn = _ => throw retired; await RunAsync(Exec(vm.CheckInCommand), f); break;
            case PassPath.VerifyAfterLostResponse:
                f.Api.OnCheckIn = _ => throw PurchaseTests.Net(); await RunAsync(Exec(vm.CheckInCommand), f);
                f.Api.OnPasses = () => throw retired; await RunAsync(Exec(vm.VerifyCommand), f); break;
            default:
                f.Api.OnCheckIn = _ => throw PurchaseTests.Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 1); f.Api.OnPasses = () => throw retired;
                await RunAsync(Exec(vm.CheckInCommand), f); break;
        }
        await AssertRetiredEverywhere(f, vm);
    }

    [Fact(Skip = "Riesgo aceptado → M4 (MOVIL #19 H1): con el check-in en curso y su reintento recibiendo 409 CHECK_IN_NOT_AVAILABLE, una cancelación posterior puede enviarse; el servidor las serializa y el resultado es el que pidió el usuario.")]
    public Task M19H1_ACancellationAfterACheckInRetryRejectedBy409IsNotBlocked() => Task.CompletedTask;

    [Fact(Skip = "Riesgo aceptado → M4 (MOVIL #19 H2): un cambio de asiento que falla (SEAT_TAKEN) tras un 409 «en curso» puede dejar la intención bloqueada; M4 agrega una forma de descartarla.")]
    public Task M19H2_ASeatChangeRejectedAfterAnInProgress409CanBeDiscarded() => Task.CompletedTask;
}
