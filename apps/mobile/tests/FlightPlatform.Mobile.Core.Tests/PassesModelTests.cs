using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Passes;
using FlightPlatform.Mobile.Core.Purchase;
using FlightPlatform.Mobile.Core.ViewModels;
using Microsoft.Extensions.Time.Testing;
using Xunit.Abstractions;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// PRUEBA POR CONSTRUCCIÓN del pase sin conexión (MOVIL #18, H3): secuencias aleatorias —con semilla— de red que cae y vuelve, el servidor que RETIRA los pases (409 BOARDING_PASS_NOT_AVAILABLE en E22, lista vacía,
/// reserva cancelada) y los vuelve a emitir, «Ver pases», abrir la pantalla con y sin red y cambios de cuenta. Invariante: tras recibir una retirada, el pase guardado desaparece y NUNCA vuelve a mostrarse sin
/// conexión hasta que el servidor vuelva a entregarlo. Con <see cref="PassRules.DropOnRetirement"/> desactivada el modelo encuentra la ruptura.
/// </summary>
public class PassesModelTests(ITestOutputHelper output)
{
    private const string B = AfterSalesTests.Booking;
    private static int Sequences => int.TryParse(Environment.GetEnvironmentVariable("MODEL_SEQUENCES"), out var n) && n > 0 ? n : 60; // cada paso espera de verdad las reintentos de lectura: menos secuencias que el modelo de escrituras

    [Fact]
    public async Task AReceivedRetirementNeverComesBackOffline()
    {
        for (var seed = 1; seed <= Sequences; seed++)
            if (await Run(seed, new PassRules()) is { } failure) Assert.Fail(failure);
        output.WriteLine($"{Sequences} secuencias sin rupturas.");
    }

    [Fact]
    public async Task WithTheRuleDisabledTheModelFindsTheSavedPassComingBack()
    {
        string? found = null;
        for (var seed = 1; seed <= Sequences && found is null; seed++) found = await Run(seed, new PassRules(DropOnRetirement: false));
        Assert.True(found is not null, "Con DropOnRetirement desactivada el modelo no encontró el pase retirado que vuelve a verse.");
        output.WriteLine(found);
    }

    private static async Task<string?> Run(int seed, PassRules rules)
    {
        var rng = new Random(seed); var time = T.Time(); var store = new MemoryStore(); var api = new AfterSalesTests.FakeAfterSales(); var user = new TestUser("acct-1");
        var tracker = new FirstContactTracker(time); tracker.MarkOk();
        var reads = new SessionReads(new ReadRunner(time, tracker, jitter: () => 0.5), user); var offline = new OfflinePassStore(store, time);
        var service = new AfterSalesService(api, new PurchaseIntents(store, () => Guid.NewGuid().ToString()), time, user);
        var departure = T.Now.AddDays(3).ToString("O"); var log = new List<string>();
        var online = true; var mode = "passes"; // passes | conflict | empty | cancelled
        var expectNone = new HashSet<string>(); var pass = AfterSalesTests.Pass();
        BookingDetailResponse Detail() => mode switch
        {
            "passes" => new(new BookingDetailData(AfterSalesTests.Detail("CONFIRMED", at: departure).Data.Booking with { AvailableActions = [BookingActions.CheckIn] }, [pass], [new SegmentFlightStatus("s1", null)]), []),
            "conflict" or "empty" => new(new BookingDetailData(AfterSalesTests.Detail("CONFIRMED", at: departure).Data.Booking with { AvailableActions = [] }, [], [new SegmentFlightStatus("s1", null)]), []),
            _ => new(new BookingDetailData(AfterSalesTests.Detail("CANCELLED", at: departure).Data.Booking with { AvailableActions = [] }, [], [new SegmentFlightStatus("s1", null)]), [])
        };
        api.OnDetail = () => { if (!online) throw PurchaseTests.Net(); if (mode == "passes") expectNone.Remove(user.Sub!); else expectNone.Add(user.Sub!); return Detail(); };
        api.OnPasses = () =>
        {
            if (!online) throw PurchaseTests.Net();
            if (mode == "passes") { expectNone.Remove(user.Sub!); return new BoardingPassesResponse([pass]); }
            expectNone.Add(user.Sub!);
            if (mode == "conflict") throw PurchaseTests.Err("BOARDING_PASS_NOT_AVAILABLE", "CONFLICT");
            return new BoardingPassesResponse([]);
        };
        // una reserva del servidor con pases emitidos: la primera apertura con red guarda el pase
        CheckInViewModel NewVm() => new(api, service, reads, new PurchaseTests.FakeNav(), offline, rules);
        try
        {
            for (var step = 0; step < 40; step++)
            {
                var vm = NewVm(); var r = rng.Next(100);
                if (r < 25) { log.Add($"{step}: red {(online ? "cae" : "vuelve")}"); online = !online; }
                else if (r < 45) { mode = new[] { "passes", "conflict", "empty", "cancelled" }[rng.Next(4)]; log.Add($"{step}: el servidor queda en «{mode}»"); }
                else if (r < 70) { log.Add($"{step}: abrir la pantalla ({(online ? "con" : "sin")} red)"); await Drive(vm.LoadAsync(B), time, online); Verify(vm, user, expectNone, offline, log); }
                else if (r < 85)
                {
                    log.Add($"{step}: Ver pases"); await Drive(vm.LoadAsync(B), time, online);
                    await Drive(((CommunityToolkit.Mvvm.Input.IAsyncRelayCommand)vm.LoadPassesCommand).ExecuteAsync(null), time, online); Verify(vm, user, expectNone, offline, log);
                }
                else if (r < 95) { log.Add($"{step}: cambia la cuenta"); user.SignIn(user.Sub == "acct-1" ? "acct-2" : "acct-1"); }
                else { log.Add($"{step}: pasa el tiempo"); time.Advance(TimeSpan.FromMinutes(rng.Next(1, 30))); }
            }
            return null;
        }
        catch (InvalidOperationException ex) when (ex.Message.StartsWith("VIOLACIÓN", StringComparison.Ordinal)) { return $"semilla {seed}: {ex.Message}\n  pasos: {string.Join(" | ", log)}"; }
    }

    private static async Task Drive(Task task, FakeTimeProvider time, bool online) { if (online) await task; else await T.Drive(task.ContinueWith(_ => 0), time, TimeSpan.FromSeconds(10), 400); } // con red no hay esperas que adelantar

    private static void Verify(CheckInViewModel vm, TestUser user, HashSet<string> expectNone, OfflinePassStore offline, List<string> log)
    {
        if (!expectNone.Contains(user.Sub!)) return;
        if (vm.HasPasses || vm.Passes.Count > 0) throw new InvalidOperationException("VIOLACIÓN: el servidor retiró los pases y la pantalla todavía muestra un pase (sin conexión o guardado).");
        if (offline.LoadAsync(user.Sub!, B).GetAwaiter().GetResult() is { Count: > 0 }) throw new InvalidOperationException("VIOLACIÓN: el servidor retiró los pases y el pase cifrado sigue guardado.");
    }
}
