using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Passes;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>M3 — pases de abordar: el QR dice EXACTAMENTE el código del servidor y los pases sin conexión (D13) viven solo lo que deben, en el almacén cifrado y de una sola cuenta.</summary>
public class PassesTests
{
    private static readonly DateTimeOffset Departure = T.Now.AddDays(2); private static readonly DateTimeOffset Arrival = Departure.AddMinutes(55);
    private static BoardingPass Pass(string barcode = "M1PEREZ/ANA            EXK7P2Q UIOGYEGA 0101 010Y012A0014 100", string type = "QR") => new("p1", "s1", "12A", barcode, type, "B", "14", "A4");

    [Theory]
    [InlineData("M1PEREZ/ANA            EXK7P2Q UIOGYEGA 0101 010Y012A0014 100")]
    [InlineData("ABC123")]
    [InlineData("M1GARCÍA/JOSÉ         EXK7P2Q UIOGYEGA 0101 áéíóú ñ €")]
    [InlineData("0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789")]
    public void TheDecodedQrIsExactlyTheBarcodeOfTheServer(string barcode)
    {
        var code = QrCodes.Encode(barcode, "QR");
        Assert.NotNull(code); Assert.Equal(barcode, code!.Text);
        Assert.Equal(barcode, QrCodes.Decode(code));
    }

    [Theory]
    [InlineData("AZTEC")]
    [InlineData("PDF417")]
    public void TheOtherFormatsTheServerMayUseAlsoRoundTrip(string type)
    {
        var barcode = "M1PEREZ/ANA            EXK7P2Q UIOGYEGA 0101 010Y012A0014 100";
        Assert.Equal(barcode, QrCodes.Decode(QrCodes.Encode(barcode, type)!));
    }

    [Fact]
    public void ABarcodeThatDoesNotFitOrIsEmptyProducesNoCodeInsteadOfAWrongOne()
    {
        Assert.Null(QrCodes.Encode("", "QR")); Assert.Null(QrCodes.Encode(new string('9', 9000), "QR"));
    }

    private static (OfflinePassStore Store, MemoryStore Memory, FakeTimeProvider Time) Make() { var time = T.Time(); var memory = new MemoryStore(); return (new OfflinePassStore(memory, time), memory, time); }

    [Fact]
    public async Task OnlyBookingsWithAFutureDepartureAreSaved()
    {
        var (store, memory, time) = Make();
        Assert.False(await store.SaveAsync("u-1", "b1", [Pass()], T.Now.AddMinutes(-1), T.Now.AddMinutes(30)));
        Assert.False(await store.SaveAsync("u-1", "b1", [], Departure, Arrival));
        Assert.Null(await store.LoadAsync("u-1", "b1"));
        Assert.True(await store.SaveAsync("u-1", "b2", [Pass()], Departure, Arrival));
        Assert.Equal(Pass().Barcode, (await store.LoadAsync("u-1", "b2"))![0].Barcode);
    }

    [Fact]
    public async Task ThePassIsDeletedOneHourAfterArrival()
    {
        var (store, memory, time) = Make();
        await store.SaveAsync("u-1", "b1", [Pass()], Departure, Arrival);
        time.SetUtcNow(Arrival + OfflinePassStore.KeepAfterArrival - TimeSpan.FromSeconds(1)); Assert.NotNull(await store.LoadAsync("u-1", "b1"));
        time.SetUtcNow(Arrival + OfflinePassStore.KeepAfterArrival); Assert.Null(await store.LoadAsync("u-1", "b1"));
        Assert.DoesNotContain(memory.Values.Keys, k => k.StartsWith("gabatair.passes.") && k != OfflinePassStore.IndexKey); // y no queda el dato
    }

    [Fact]
    public async Task APurgeDeletesExpiredPassesOfEveryAccountAndKeepsTheRest()
    {
        var (store, memory, time) = Make();
        await store.SaveAsync("u-1", "old", [Pass()], Departure, Arrival); await store.SaveAsync("u-2", "later", [Pass()], Departure.AddDays(5), Arrival.AddDays(5));
        time.SetUtcNow(Arrival.AddHours(3)); await store.PurgeExpiredAsync();
        Assert.Null(await store.LoadAsync("u-1", "old")); Assert.NotNull(await store.LoadAsync("u-2", "later"));
    }

    [Fact]
    public async Task SigningOutDeletesEverythingAndChangingAccountDeletesTheOthers()
    {
        var (store, memory, _) = Make();
        await store.SaveAsync("u-1", "b1", [Pass()], Departure, Arrival); await store.SaveAsync("u-2", "b2", [Pass()], Departure, Arrival);
        await store.PurgeAllAsync(exceptSub: "u-2"); // entró la cuenta u-2
        Assert.Null(await store.LoadAsync("u-1", "b1")); Assert.NotNull(await store.LoadAsync("u-2", "b2"));
        await store.PurgeAllAsync(); // cerró sesión
        Assert.Null(await store.LoadAsync("u-2", "b2"));
        Assert.DoesNotContain(memory.Values.Keys, k => k.StartsWith("gabatair.passes.") && k != OfflinePassStore.IndexKey);
    }

    [Fact]
    public async Task AnotherAccountNeverReadsMyPasses()
    {
        var (store, _, _) = Make();
        await store.SaveAsync("u-1", "b1", [Pass()], Departure, Arrival);
        Assert.Null(await store.LoadAsync("u-2", "b1")); Assert.Null(await store.LoadAsync("", "b1"));
    }

    [Fact]
    public async Task WhenTheServerInvalidatesThePassesTheyAreDeletedAndNewOnesReplaceThem()
    {
        var (store, _, _) = Make();
        await store.SaveAsync("u-1", "b1", [Pass()], Departure, Arrival);
        await store.ReconcileAsync("u-1", "b1", null, Departure, Arrival); // sin conexión: no se toca
        Assert.NotNull(await store.LoadAsync("u-1", "b1"));
        await store.ReconcileAsync("u-1", "b1", [Pass("NEW CODE 1")], Departure, Arrival); // el servidor emitió otros
        Assert.Equal("NEW CODE 1", (await store.LoadAsync("u-1", "b1"))![0].Barcode);
        await store.ReconcileAsync("u-1", "b1", [Pass()], Departure, Arrival, bookingActive: false); // reserva cancelada
        Assert.Null(await store.LoadAsync("u-1", "b1"));
        await store.SaveAsync("u-1", "b1", [Pass()], Departure, Arrival);
        await store.ReconcileAsync("u-1", "b1", [], Departure, Arrival); // el servidor ya no tiene pases
        Assert.Null(await store.LoadAsync("u-1", "b1"));
    }

    [Fact]
    public async Task TheIndexHoldsNoPersonalDataNorBarcodes()
    {
        var (store, memory, _) = Make();
        await store.SaveAsync("user-with-an-id", "b1", [Pass()], Departure, Arrival);
        var index = memory.Values[OfflinePassStore.IndexKey];
        Assert.DoesNotContain("user-with-an-id", index); Assert.DoesNotContain("M1PEREZ", index);
    }
}
