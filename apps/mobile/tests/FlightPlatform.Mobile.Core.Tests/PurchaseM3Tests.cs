using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>Los riesgos aceptados en M2 que M3 resuelve (auditorías MOVIL #11 y #13), cada uno con su prueba.</summary>
public partial class PurchaseTests
{
    // H1 de MOVIL #13: tras confirmar E09 que la retención venció, NO sale más E11 (ni siquiera el reintento por «despertando»).
    [Fact]
    public async Task M3_H1_AfterE09ConfirmsTheHoldIsGoneTheWarmingRetryDoesNotSendAnotherBooking()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n =>
        {
            if (n > 1) throw new Xunit.Sdk.XunitException("E11 salió de nuevo con la retención ya vencida");
            f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "EXPIRED", 0, new Money("USD", "120.00"));
            _ = f.Service.HoldStatusAsync(); // la pantalla confirma E09 mientras E11 espera que el servicio despierte
            throw Err("GATEWAY_UNAVAILABLE", "UNAVAILABLE", true, warming: true);
        };
        var result = await f.Drive(f.Service.BuyAsync());
        Assert.Equal(BuyKind.HoldLost, result.Kind); Assert.Equal(1, f.Bff.Count("booking"));
        Assert.False(f.Service.HasPendingPurchase); // E11 nunca llegó al servidor: nada quedó sin resolver
    }

    // H2 de MOVIL #13: con la original aún «en curso», «Verificar» NO dice «no se realizó» ni habilita pagar: dice que sigue procesando.
    [Fact]
    public async Task M3_H2_VerifyWhileTheOriginalIsStillRunningSaysItIsProcessingAndNeverEnablesPaying()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2);
        var pay = f.Payment(); await pay.LoadAsync();
        await f.Drive(pay.PayAsync().ContinueWith(_ => 0));
        Assert.True(pay.Unconfirmed); Assert.Equal(PurchaseService.StillProcessingText, pay.ProblemMessage);
        for (var i = 0; i < 3; i++)
        {
            await pay.VerifyCommand.ExecuteAsync(null); // E09 sigue en HELD: el servidor aún no termina
            Assert.False(pay.CanPay); Assert.True(pay.CanVerify); Assert.Equal(PurchaseService.StillProcessingText, pay.ProblemMessage);
            Assert.DoesNotContain("no se realizó", pay.ProblemMessage!, StringComparison.OrdinalIgnoreCase);
        }
        Assert.Equal(1, f.Bff.Count("booking")); // y E11 nunca se reenvía a ciegas
    }

    [Fact]
    public async Task M3_H2_AfterARestartAStillRunningPurchaseIsNotReleasedNorCalledNotDone()
    {
        var f = new Fixture(); var user = new TestUser("sub-A"); f.Session.OwnerSub = "sub-A";
        var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, user); f.Service = service; await service.HoldAsync();
        f.Bff.OnBooking = _ => throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2);
        Assert.Equal(BuyKind.StillProcessing, (await f.Drive(service.BuyAsync())).Kind);
        f.Bff.Calls.Clear();
        var reopened = new PurchaseService(f.Bff, new PurchaseSession(), new PurchaseIntents(f.Store, () => $"n-{++f.Ids}"), f.Runner(), f.Time, user);
        var begin = await reopened.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.Equal(BeginKind.Blocked, begin.Kind); Assert.Equal(PurchaseService.StillProcessingText, begin.Message);
        Assert.Equal(0, f.Bff.Count("release")); Assert.Equal(0, f.Bff.Count("booking")); Assert.Equal(0, f.Bff.Count("hold"));
    }

    [Fact]
    public async Task M3_H2_WhenTheServerFinishesTheLaterVerifyConfirmsThePurchase()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnBooking = n => n == 1 ? throw Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2) : Booked("COMPLETED", "ORIGINAL1");
        Assert.Equal(BuyKind.StillProcessing, (await f.Drive(f.Service.BuyAsync())).Kind);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        var done = await f.Service.VerifyPurchaseAsync();
        Assert.Equal(BuyKind.Completed, done.Kind); Assert.Equal("ORIGINAL1", done.Booking!.Booking.Pnr);
        Assert.Single(f.Bff.Calls.Where(c => c.Op == "booking").Select(c => c.Key).Distinct());
    }

    // H3 de MOVIL #11: a las 00:00 el pago queda deshabilitado aunque E09 falle.
    [Fact]
    public async Task M3_H3_AtZeroPayingIsDisabledEvenIfE09Fails()
    {
        var f = new Fixture(); await f.HoldAsync();
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "HELD", 3, new Money("USD", "120.00"));
        var pay = f.Payment(); await pay.LoadAsync();
        Assert.True(pay.CanPay);
        f.Bff.OnStatus = _ => throw Net(); // a partir de aquí E09 falla
        f.Time.Advance(TimeSpan.FromSeconds(4));
        pay.Hold.Tick(); await Task.Yield();
        Assert.True(pay.Hold.IsAtZero); Assert.False(pay.Hold.IsExpired); Assert.False(pay.CanPay);
        await pay.PayCommand.ExecuteAsync(null);
        Assert.Equal(0, f.Bff.Count("booking"));
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "HELD", 200, new Money("USD", "120.00")); // E09 vuelve y da más tiempo
        await pay.Hold.RefreshAsync();
        Assert.False(pay.Hold.IsAtZero); Assert.True(pay.CanPay);
    }

    // Detalle de una compra aplicada tras un reinicio: ahora que existen E12/E13 se muestra la reserva (se busca por el hold, sin datos personales guardados).
    [Fact]
    public async Task M3_AfterARestartAConsumedPurchaseIsFoundByItsHoldAndShown()
    {
        var (f, user) = await PendingAsync();
        var api = new AfterSalesTests.FakeAfterSales();
        api.OnList = () => new BookingListResponse([new BookingListItem(AfterSalesTests.Booking, "XK7P2Q", "CONFIRMED", new Money("USD", "120.00"), [])], null);
        api.OnDetail = () => AfterSalesTests.Detail(hold: HoldId);
        var service = new PurchaseService(f.Bff, new PurchaseSession(), new PurchaseIntents(f.Store, () => $"n-{++f.Ids}"), f.Runner(), f.Time, user, null, api);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        var begin = await service.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.Equal(BeginKind.PreviousConfirmed, begin.Kind); Assert.Equal(AfterSalesTests.Booking, begin.BookingId);
        Assert.Equal(0, f.Bff.Count("booking")); Assert.False(new PurchaseIntents(f.Store).HasPending("booking", "sub-A", HoldId));
    }

    [Fact]
    public async Task M3_AConsumedPurchaseWhoseBookingIsNotAmongTheRecentOnesKeepsTheOldNotice()
    {
        var (f, user) = await PendingAsync();
        var api = new AfterSalesTests.FakeAfterSales { OnList = () => new BookingListResponse([new BookingListItem(AfterSalesTests.Booking, "XK7P2Q", "CONFIRMED", new Money("USD", "120.00"), [])], null), OnDetail = () => AfterSalesTests.Detail(hold: "otro-hold") };
        var service = new PurchaseService(f.Bff, new PurchaseSession(), new PurchaseIntents(f.Store, () => $"n-{++f.Ids}"), f.Runner(), f.Time, user, null, api);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        Assert.Equal(BeginKind.PreviousConfirmedWithoutDetail, (await service.BeginAsync(SampleOffer(), new PassengerCounts(1))).Kind);
    }

    [Fact]
    public async Task M3_IfTheBookingCannotBeFoundTheOldNoticeIsKept()
    {
        var (f, user) = await PendingAsync();
        var api = new AfterSalesTests.FakeAfterSales { OnList = () => throw Net() };
        var service = new PurchaseService(f.Bff, new PurchaseSession(), new PurchaseIntents(f.Store, () => $"n-{++f.Ids}"), f.Runner(), f.Time, user, null, api);
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        var begin = await service.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.Equal(BeginKind.PreviousConfirmedWithoutDetail, begin.Kind); Assert.Null(begin.BookingId);
    }
}
