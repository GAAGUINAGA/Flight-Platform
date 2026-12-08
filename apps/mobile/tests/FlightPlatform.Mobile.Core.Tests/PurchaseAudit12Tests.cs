using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;
using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// Auditoría MOVIL #12: los tres casos del auditor (H1, H2 y H3), versionados. Con f2ab3ca (el código auditado) FALLAN; con la máquina de estados, la intención inmutable y la época de sesión PASAN.
/// </summary>
public partial class PurchaseTests
{
    private const string SecondHold = "11111111-2222-4333-8444-555555555555";

    private static async Task<(Fixture F, TestUser User, PurchaseService Service)> LostResponseAsync(bool applied)
    {
        var f = new Fixture(); var user = new TestUser("sub-A");
        var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, user);
        f.Session.OwnerSub = "sub-A";
        await service.HoldAsync();
        // La compra se aplica en el servidor pero la respuesta se pierde, y E09 tampoco responde: «no confirmada».
        f.Bff.OnBooking = _ => throw Net(); f.Bff.OnStatus = _ => throw Net();
        var result = await service.BuyAsync();
        Assert.Equal(BuyKind.Unconfirmed, result.Kind);
        return (f, user, service);
    }

    [Fact]
    public async Task ReopeningMustConsultTheOriginalHoldBeforeAnotherCheckout()
    {
        // H1: matar la app y reabrir con la misma cuenta, elegir LA MISMA oferta: primero E09 del hold ORIGINAL; nunca otra retención ni otra clave.
        var (f, user, _) = await LostResponseAsync(applied: true);
        var originalKey = f.Bff.Calls.Single(c => c.Op == "booking").Key;
        // — la app se mata y se reabre: memoria nueva, el mismo almacén —
        var reopened = new PurchaseService(f.Bff, new PurchaseSession(), new PurchaseIntents(f.Store, () => $"new-{++f.Ids}"), f.Runner(), f.Time, user);
        f.Bff.Calls.Clear();
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        f.Bff.OnHold = _ => new HoldResponse(SecondHold, "HELD", T.Now.AddMinutes(15), 15, new Money("USD", "120.00"));
        await reopened.BeginAsync(SampleOffer(), new PassengerCounts(1));
        Assert.Equal("status", f.Bff.Calls[0].Op);
        Assert.Equal(HoldId, f.Bff.Calls[0].Body);                                   // E09 del hold ORIGINAL
        Assert.DoesNotContain(f.Bff.Calls, c => c.Op == "hold");                      // ninguna retención nueva
        Assert.DoesNotContain(f.Bff.Calls, c => c.Op == "booking" && c.Key != originalKey); // ni un E11 con clave nueva
    }

    [Fact]
    public async Task VerifyAfterReturningFromPassengersMustUseTheOriginalKey()
    {
        // H2: tras un E11 sin resolver los datos son INMUTABLES: aunque el usuario vuelva a pasajeros y cambie el correo, «Verificar» usa la clave y la petición originales.
        var (f, _, service) = await LostResponseAsync(applied: true);
        var original = f.Bff.Calls.Single(c => c.Op == "booking");
        f.Session.Drafts[0].Email = "otro@example.com";                               // se escribe aunque la pantalla no lo permita
        f.Bff.OnStatus = _ => new HoldStatusResponse(HoldId, "CONSUMED", 0, new Money("USD", "120.00"));
        f.Bff.OnBooking = _ => Booked("COMPLETED", "ORIGINAL1");
        var result = await service.VerifyPurchaseAsync();
        Assert.All(f.Bff.Calls.Where(c => c.Op == "booking"), c => { Assert.Equal(original.Key, c.Key); Assert.Equal(original.Body, c.Body); });
        Assert.Equal(BuyKind.Completed, result.Kind);
        Assert.Equal("ORIGINAL1", result.Booking!.Booking.Pnr);
    }

    [Fact]
    public async Task AResponseFromTheSignedOutAccountMustNotOpenConfirmationForAnotherAccount()
    {
        // H3: E11 de A en curso, A cierra sesión, entra B y llega la respuesta tardía de A: no abre la Confirmación ni muestra el PNR ni los nombres de A.
        var f = new Fixture(); var user = new TestUser("sub-A"); var nav = new FakeNav();
        var service = new PurchaseService(f.Bff, f.Session, f.Intents, f.Runner(), f.Time, user);
        f.Session.OwnerSub = "sub-A";
        await service.HoldAsync();
        var late = new TaskCompletionSource<BookingResponse>();
        f.Bff.OnBookingAsync = () => late.Task;
        var vm = f.Payment(service, nav); await vm.LoadAsync();
        var paying = vm.PayCommand.ExecuteAsync(null);                                 // E11 en curso
        user.SignOut(); service.DiscardLocal(); user.SignIn("sub-B");                  // A cierra sesión y entra B
        late.SetResult(Booked("COMPLETED", "PNR-DE-A"));                               // la respuesta tardía de A
        await paying;
        Assert.DoesNotContain(Routes.Confirmation, nav.Routes);
        var confirmation = new ConfirmationViewModel(f.Session, nav, user); confirmation.Load();
        Assert.False(confirmation.HasBooking); Assert.Equal("", confirmation.Pnr); Assert.Empty(confirmation.Passengers);
        Assert.Null(f.Session.Completed);
    }
}
