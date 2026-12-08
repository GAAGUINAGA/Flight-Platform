using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;
using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>La máquina de estados de la compra (ADR-M2-01, decisión 19) y la resolución de una compra sin resolver.</summary>
public partial class PurchaseTests
{
    // ---- La tabla de transiciones ----
    [Fact]
    public void EveryTransitionNotDeclaredInTheTableIsForbidden()
    {
        var allowed = PurchaseMachine.Transitions.Keys.ToHashSet();
        foreach (var state in Enum.GetValues<PurchaseState>())
            foreach (var trigger in Enum.GetValues<PurchaseTrigger>())
            {
                var machine = new PurchaseMachine(); ForceState(machine, state);
                if (allowed.Contains((state, trigger))) Assert.Equal(PurchaseMachine.Transitions[(state, trigger)], machine.Fire(trigger));
                else { Assert.False(machine.Can(trigger)); Assert.Throws<InvalidPurchaseTransitionException>(() => machine.Fire(trigger)); Assert.Equal(state, machine.State); }
            }
    }

    [Theory]
    [InlineData(PurchaseState.Sending)]
    [InlineData(PurchaseState.Unconfirmed)]
    public void WithAnUnresolvedIntentNothingButItsOutcomeMovesThePurchase(PurchaseState state)
    {
        var machine = new PurchaseMachine(); ForceState(machine, state);
        Assert.True(machine.Unresolved);
        foreach (var forbidden in new[] { PurchaseTrigger.Choose, PurchaseTrigger.Hold, PurchaseTrigger.Edit, PurchaseTrigger.Reselect, PurchaseTrigger.Expire, PurchaseTrigger.Cancel, PurchaseTrigger.Validated })
            Assert.False(machine.Can(forbidden), $"{forbidden} no debe estar permitido desde {state}");
        Assert.True(machine.Can(PurchaseTrigger.Applied)); Assert.True(machine.Can(PurchaseTrigger.Uncertain)); Assert.True(machine.Can(PurchaseTrigger.Gone));
    }

    [Fact]
    public void ResetLeavesAnyStateButAStartedPurchaseCannotBeReplacedWhileUnresolved()
    {
        foreach (var state in Enum.GetValues<PurchaseState>()) { var m = new PurchaseMachine(); ForceState(m, state); Assert.Equal(PurchaseState.Idle, m.Fire(PurchaseTrigger.Reset)); }
        var session = new PurchaseSession(); session.Begin(SampleOffer(), new PassengerCounts(1));
        ForceState(session.Machine, PurchaseState.Unconfirmed);
        Assert.Throws<InvalidPurchaseTransitionException>(() => session.Begin(SampleOffer(), new PassengerCounts(1)));
    }

    private static void ForceState(PurchaseMachine machine, PurchaseState target)
    {
        // Se llega por caminos permitidos (nunca se fuerza el estado).
        PurchaseTrigger[] path = target switch
        {
            PurchaseState.Idle => [],
            PurchaseState.Selected => [PurchaseTrigger.Choose],
            PurchaseState.Held => [PurchaseTrigger.Choose, PurchaseTrigger.Hold],
            PurchaseState.Passengers => [PurchaseTrigger.Choose, PurchaseTrigger.Hold, PurchaseTrigger.Validated],
            PurchaseState.Sending => [PurchaseTrigger.Choose, PurchaseTrigger.Hold, PurchaseTrigger.Send],
            PurchaseState.Unconfirmed => [PurchaseTrigger.Choose, PurchaseTrigger.Hold, PurchaseTrigger.Send, PurchaseTrigger.Uncertain],
            PurchaseState.Confirmed => [PurchaseTrigger.Choose, PurchaseTrigger.Hold, PurchaseTrigger.Send, PurchaseTrigger.Applied],
            PurchaseState.Expired => [PurchaseTrigger.Choose, PurchaseTrigger.Hold, PurchaseTrigger.Expire],
            _ => [PurchaseTrigger.Choose, PurchaseTrigger.Cancel]
        };
        foreach (var trigger in path) machine.Fire(trigger);
        Assert.Equal(target, machine.State);
    }

    // ---- Resolver una compra sin resolver (invariante 1) ----
    private static async Task<(Fixture F, TestUser User)> PendingAsync(string sub = "sub-A")
    {
        var f = new Fixture(); var user = new TestUser(sub);
        f.Session.OwnerSub = sub;
        var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, user);
        f.Service = service;
        await service.HoldAsync();
        f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = _ => throw Net();
        Assert.Equal(BuyKind.Unconfirmed, (await service.BuyAsync()).Kind);
        f.Bff.Calls.Clear();
        return (f, user);
    }

    private static PurchaseService Reopened(Fixture f, TestUser user, out PurchaseSession session)
    {
        session = new PurchaseSession();
        return new PurchaseService(f.Bff, session, new PurchaseIntents(f.Store, () => $"n-{++f.Ids}"), f.Runner(), f.Time, user);
    }

    [Fact]
    public async Task AfterRestartAHeldHoldIsReleasedAndTheIntentClosedBeforeAnotherPurchaseStarts()
    {
        var (f, user) = await PendingAsync();
        var service = Reopened(f, user, out var session);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "HELD", 500, new Money("USD", "120.00"));
        var result = await service.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.True(result.Started);
        Assert.Equal(["status", "release"], f.Bff.Calls.Select(c => c.Op).ToArray()); // E09 del hold ORIGINAL y su liberación; nada de E11
        Assert.Equal(HoldId, f.Bff.Calls[0].Body);
        Assert.Null(service.Session.Frozen); Assert.True(session.Active);
    }

    [Fact]
    public async Task AfterRestartIfTheHoldCannotBeReleasedThePurchaseStaysUnresolved()
    {
        var (f, user) = await PendingAsync();
        var failing = new FailingRelease(f.Bff);
        var service = new PurchaseService(failing, new PurchaseSession(), new PurchaseIntents(f.Store, () => $"n-{++f.Ids}"), f.Runner(), f.Time, user);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "HELD", 500, new Money("USD", "120.00"));
        var result = await service.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.Equal(BeginKind.Blocked, result.Kind);
        Assert.Equal(0, f.Bff.Count("hold"));
        Assert.True(new PurchaseIntents(f.Store).HasPending("booking", "sub-A", HoldId));
    }

    private sealed class FailingRelease(PurchaseTests.FakeBff inner) : IBffClient
    {
        public Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default) => Task.FromException<ReleaseHoldResponse>(Net());
        public Task<HoldResponse> CreateHoldAsync(HoldRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default) => inner.CreateHoldAsync(request, idempotencyKey, correlationId, ct);
        public Task<HoldStatusResponse> GetHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default) => inner.GetHoldAsync(holdId, correlationId, ct);
        public Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default) => inner.CreateBookingAsync(request, idempotencyKey, correlationId, ct);
        public Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest request, CancellationToken ct = default) => inner.ValidatePassengersAsync(request, ct);
        public Task<SeatMapsResponse> SeatMapsAsync(string offerId, IReadOnlyList<string> segmentIds, CancellationToken ct = default) => inner.SeatMapsAsync(offerId, segmentIds, ct);
        public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => inner.GetConfigAsync(ct);
        public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => inner.HealthAsync(deep, ct);
        public Task<AirportsResponse> AirportsAsync(CancellationToken ct = default) => inner.AirportsAsync(ct);
        public Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default) => inner.SearchAsync(request, correlationId, ct);
        public Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default) => inner.FlightStatusAsync(flightNumber, date, ct);
        public Task<MeResponse> MeAsync(CancellationToken ct = default) => inner.MeAsync(ct);
    }

    [Fact]
    public async Task AfterRestartAConsumedHoldNeverSendsAnotherBookingAndTellsThePurchaseWentThrough()
    {
        var (f, user) = await PendingAsync();
        var service = Reopened(f, user, out _);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        var result = await service.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.Equal(BeginKind.PreviousConfirmedWithoutDetail, result.Kind);
        Assert.Equal(["status"], f.Bff.Calls.Select(c => c.Op).ToArray());
        Assert.False(new PurchaseIntents(f.Store).HasPending("booking", "sub-A", HoldId)); // resuelta: ya se puede elegir otro viaje
    }

    [Fact]
    public async Task WhenE09FailsTheUnresolvedPurchaseBlocksAnotherOneAndNothingIsSent()
    {
        var (f, user) = await PendingAsync();
        var service = Reopened(f, user, out _);
        f.Bff.OnStatus = _ => throw Net();
        var result = await service.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.Equal(BeginKind.Blocked, result.Kind);
        Assert.Equal(["status"], f.Bff.Calls.Select(c => c.Op).ToArray());
    }

    [Fact]
    public async Task InMemoryAConsumedHoldIsResolvedWithTheOriginalKeyAndShowsTheOriginalBooking()
    {
        var (f, user) = await PendingAsync();
        var originalKey = f.Bff.Calls.Count > 0 ? null : f.Intents.PendingBooking("sub-A")!.IdempotencyKey;
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        f.Bff.OnBooking = _ => Booked("COMPLETED", "ORIGINAL1");
        var result = await f.Service.ResolvePendingAsync();
        Assert.Equal(ResolveKind.ConfirmedWithDetail, result.Kind);
        Assert.Equal("ORIGINAL1", f.Session.Completed!.Booking.Pnr); Assert.Equal("sub-A", f.Session.CompletedOwner);
        Assert.Equal(originalKey, f.Bff.Calls.Single(c => c.Op == "booking").Key);
        Assert.False(f.Intents.Has("booking", "sub-A"));
    }

    [Fact]
    public async Task AnExpiredHoldClosesTheIntentAndAllowsANewPurchase()
    {
        var (f, user) = await PendingAsync();
        var service = Reopened(f, user, out _);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "EXPIRED", 0, new Money("USD", "120.00"));
        Assert.True((await service.BeginAsync(SampleOffer(), new PassengerCounts(1))).Started);
        Assert.False(f.Intents.Has("booking", "sub-A"));
    }

    [Fact]
    public async Task AnotherAccountOnTheSameDeviceNeitherSeesNorBlocksAndDoesNotTouchTheFirstAccountsIntent()
    {
        var (f, user) = await PendingAsync("sub-A");
        user.SignOut(); f.Service.DiscardLocal(); user.SignIn("sub-B");
        var service = Reopened(f, user, out _);
        Assert.True((await service.BeginAsync(SampleOffer(), new PassengerCounts(1))).Started);
        Assert.Equal(0, f.Bff.Count("status"));                                              // B no consulta el hold de A
        Assert.True(f.Intents.Has("booking", "sub-A")); Assert.False(f.Intents.Has("booking", "sub-B"));
    }

    [Fact]
    public async Task TheIntentOfAnUnresolvedPurchaseSurvivesSignOutAndWaitsForItsAccount()
    {
        var (f, user) = await PendingAsync("sub-A");
        user.SignOut(); f.Service.DiscardLocal();
        Assert.True(f.Intents.Has("booking", "sub-A"));
        user.SignIn("sub-A");
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "EXPIRED", 0, new Money("USD", "120.00"));
        Assert.Equal(ResolveKind.Cleared, (await f.Service.ResolvePendingAsync()).Kind);
    }

    [Fact]
    public void LeftoverIntentsFromEarlierVersionsAreWipedAtStartup()
    {
        var store = new MemoryStore();
        store.Values["gabatair.purchase.intent.booking"] = """{"request":"{\"firstName\":\"ANA\",\"documentNumber\":\"1712345678\"}"}""";
        store.Values["gabatair.purchase.intent.hold"] = "x";
        _ = new PurchaseIntents(store);
        Assert.All(store.Values.Values, v => Assert.True(string.IsNullOrEmpty(v)));
    }

    // ---- Intención inmutable (invariante 2) en las pantallas ----
    [Fact]
    public async Task ThePassengersScreenRedirectsToPaymentWhileThePurchaseIsUnresolved()
    {
        var (f, user) = await PendingAsync();
        var nav = new FakeNav();
        var vm = new PassengerViewModel(f.Service, nav, new HoldBannerViewModel(f.Service, f.Time), f.Time);
        await vm.LoadAsync(0);
        Assert.Equal([Routes.Payment], nav.Routes);
        Assert.False(f.Service.CanEditPassengers);
    }

    [Fact]
    public async Task ARetryAfterEditingTheEmailStillUsesTheOriginalKeyAndData()
    {
        var (f, user) = await PendingAsync();
        var original = f.Intents.PendingBooking("sub-A")!;
        f.Session.Drafts[0].Email = "otro@example.com";
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "HELD", 500, new Money("USD", "120.00"));
        f.Bff.OnBooking = _ => Booked("COMPLETED", "ORIGINAL1");
        Assert.Equal(BuyKind.NotApplied, (await f.Service.VerifyPurchaseAsync()).Kind);
        var retry = await f.Service.BuyAsync();
        Assert.Equal(BuyKind.Completed, retry.Kind);
        var booking = f.Bff.Calls.Single(c => c.Op == "booking");
        Assert.Equal(original.IdempotencyKey, booking.Key);
        Assert.DoesNotContain("otro@example.com", booking.Body);
    }

    // ---- Época de la sesión (invariante 3) ----
    [Fact]
    public async Task AnE11InFlightWhenTheAccountSignsOutIsCancelledAndItsAnswerDiscarded()
    {
        var f = new Fixture(); var user = new TestUser("sub-A");
        var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, user);
        f.Session.OwnerSub = "sub-A"; await service.HoldAsync();
        var late = new TaskCompletionSource<BookingResponse>(); f.Bff.OnBookingAsync = () => late.Task;
        var paying = service.BuyAsync();
        user.SignOut(); service.DiscardLocal();
        late.SetResult(Booked("COMPLETED", "PNR-A"));
        Assert.Equal(BuyKind.Discarded, (await paying).Kind);
        Assert.Null(f.Session.Completed); Assert.Equal(PurchaseState.Idle, f.Session.Machine.State);
        Assert.True(f.Intents.Has("booking", "sub-A")); // sin resolver: A la verá en sus reservas (o la resolverá al volver)
    }

    [Fact]
    public async Task TheConfirmationOnlyShowsTheBookingToItsOwner()
    {
        var f = new Fixture(); var user = new TestUser("sub-A");
        var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, user);
        f.Session.OwnerSub = "sub-A"; await service.HoldAsync();
        Assert.Equal(BuyKind.Completed, (await service.BuyAsync()).Kind);
        var vm = new ConfirmationViewModel(f.Session, new FakeNav(), user); vm.Load();
        Assert.True(vm.HasBooking);
        user.SignIn("sub-B"); vm.Load();
        Assert.False(vm.HasBooking); Assert.Equal("", vm.Pnr); Assert.Empty(vm.Passengers);
    }

    [Fact]
    public async Task AnExpiredAnswerFromTheTimerWithAnUnresolvedPurchaseClosesTheIntentSoNoPaymentIsSentToADeadHold()
    {
        var (f, _) = await PendingAsync();
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "EXPIRED", 0, new Money("USD", "120.00"));
        await f.Service.HoldStatusAsync();
        Assert.False(f.Intents.Has("booking", "sub-A")); Assert.Equal(PurchaseState.Expired, f.Session.Machine.State);
        Assert.Equal(BuyKind.NotAllowed, (await f.Service.BuyAsync()).Kind);
        Assert.Equal(0, f.Bff.Count("booking"));
    }
}
