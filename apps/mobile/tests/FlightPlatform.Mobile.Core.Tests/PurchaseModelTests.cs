using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;
using FlightPlatform.Mobile.Core.ViewModels;
using Microsoft.Extensions.Time.Testing;
using Xunit.Abstractions;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// PRUEBA POR CONSTRUCCIÓN (auditoría MOVIL #12, decisión del humano): miles de secuencias aleatorias —con semilla— de eventos del usuario, de la red y del sistema contra un
/// Gateway falso CON ESTADO (retenciones, claves de idempotencia, reservas), comprobando las cinco invariantes después de CADA paso:
///   1. una cuenta no empieza otra compra (ni retiene) mientras tenga una intención sin resolver;
///   2. enviado E11, la intención (clave y datos) es inmutable;
///   3. la respuesta de una época anterior (otra cuenta / sesión cerrada) se descarta sin tocar estado ni navegación, y la confirmación solo la ve su dueña;
///   4. nunca hay datos del pasajero en almacenamiento sin cifrar;
///   5. nunca se envía E11 nuevo con un hold ya dado por resuelto o de otra cuenta.
/// Cada regla se demuestra necesaria: con una desactivada (<see cref="PurchaseRules"/>), la prueba encuentra una secuencia que la rompe.
/// </summary>
public class PurchaseModelTests(ITestOutputHelper output)
{
    private static int Sequences => int.TryParse(Environment.GetEnvironmentVariable("MODEL_SEQUENCES"), out var n) && n > 0 ? n : 3000;
    private static int FirstSeed => int.TryParse(Environment.GetEnvironmentVariable("MODEL_FIRST"), out var n) && n > 0 ? n : 1;
    private const int Steps = 45;

    [Fact]
    public async Task TheFiveInvariantsHoldInThousandsOfRandomSequences()
    {
        var failures = new List<string>();
        for (var seed = FirstSeed; seed < FirstSeed + Sequences && failures.Count < 3; seed++)
        {
            var world = new World(seed, new PurchaseRules());
            var failure = await world.RunAsync(Steps);
            if (failure is not null) failures.Add(failure);
        }
        output.WriteLine($"{Sequences} secuencias de {Steps} pasos (semillas {FirstSeed}..{FirstSeed + Sequences - 1}): {failures.Count} con una invariante rota.");
        foreach (var failure in failures) output.WriteLine(failure);
        Assert.True(failures.Count == 0, "Se rompió una invariante:\n" + string.Join("\n---\n", failures));
    }

    [Theory]
    [InlineData("GateUnresolved", "E08 con una compra sin resolver|otro E11|sin intención guardada")]
    [InlineData("FrozenIntent", "dos claves|otros datos|cambió de clave")]
    [InlineData("EpochGuard", "Confirmación|cambió el estado")]
    public async Task WithARuleDisabledTheModelFindsASequenceThatBreaksIt(string rule, string expectedFragments)
    {
        var rules = rule switch
        {
            "GateUnresolved" => new PurchaseRules(GateUnresolved: false),
            "FrozenIntent" => new PurchaseRules(FrozenIntent: false),
            _ => new PurchaseRules(EpochGuard: false)
        };
        string? found = null; var seedFound = 0; var broken = 0;
        for (var seed = 1; seed <= Sequences && found is null; seed++)
        {
            var failure = await new World(seed, rules).RunAsync(Steps);
            if (failure is null) continue;
            broken++;
            if (System.Text.RegularExpressions.Regex.IsMatch(failure, expectedFragments)) { found = failure; seedFound = seed; }
        }
        Assert.True(found is not null, $"Con la regla {rule} desactivada el modelo no encontró la violación esperada ({expectedFragments}).");
        output.WriteLine($"Sin la regla {rule}: {broken} secuencias rotas hasta la semilla {seedFound}. {found}");
    }

    // =================================================================================================
    private sealed class Violation(string message) : Exception(message);

    /// <summary>El Gateway falso: retenciones, claves de idempotencia y reservas, con fallos de red, respuestas perdidas, aplicaciones lentas y respuestas retenidas.</summary>
    private sealed class ModelGateway(FakeTimeProvider time, TestUser user, Random rng) : IBffClient
    {
        private sealed class Hold(string id, string sub, string offerId, DateTimeOffset expires) { public string Id = id, Sub = sub, OfferId = offerId; public DateTimeOffset Expires = expires; public string State = "HELD"; public bool InProgress; }
        private sealed record KeyEntry(string HoldId, string Hash, bool InProgress, BookingResponse? Booking);
        private sealed class Parked(TaskCompletionSource<BookingResponse> tcs, bool success, BookingResponse? booking, int epoch, string holdId) { public TaskCompletionSource<BookingResponse> Tcs = tcs; public bool Success = success; public BookingResponse? Booking = booking; public int Epoch = epoch; public string HoldId = holdId; }

        private readonly Dictionary<string, Hold> holds = [];
        private readonly Dictionary<string, string> holdKeys = [];
        private readonly Dictionary<string, KeyEntry> keys = [];
        private readonly Dictionary<string, (string Key, string Hash)> perHold = [];
        private readonly HashSet<string> e11Sent = [], acked = [];
        private readonly List<(string Hold, string Key)> inProgress = [];
        private readonly List<Parked> parked = [];
        public List<string> Violations { get; } = [];
        public List<string> Log { get; } = [];
        public List<(string Pnr, string Sub, string HoldId)> Bookings { get; } = [];
        public bool Calm { get; set; }
        public int ParkedCount => parked.Count;
        public int ParkedEpoch(int index) => parked[index].Epoch;
        private int n;

        private bool Roll(double p) => !Calm && rng.NextDouble() < p;
        private string Caller() => user.Sub ?? throw PurchaseTests.Err("UNAUTHENTICATED", "UNAUTHENTICATED");
        private Hold Refresh(Hold h) { if (h.State == "HELD" && !h.InProgress && time.GetUtcNow() >= h.Expires) h.State = "EXPIRED"; return h; }
        private Hold Own(string id, string sub)
        {
            if (!holds.TryGetValue(id, out var h)) throw PurchaseTests.Err("HOLD_NOT_FOUND", "NOT_FOUND");
            if (h.Sub != sub) { Violations.Add($"operación sobre un hold de OTRA cuenta ({id})"); throw PurchaseTests.Err("HOLD_NOT_FOUND", "NOT_FOUND"); }
            return Refresh(h);
        }

        private static string Hash(object o) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(o, o.GetType(), BffClient.Json))));

        private BookingResponse Apply(Hold h, string key, string hash)
        {
            h.State = "CONSUMED"; h.InProgress = false;
            var pnr = $"PNR{++n}";
            Bookings.Add((pnr, h.Sub, h.Id));
            var booking = PurchaseTests.Booked("COMPLETED", pnr);
            keys[key] = new KeyEntry(h.Id, hash, false, booking);
            return booking;
        }

        /// <summary>Completa las compras que el servidor seguía procesando.</summary>
        public void Tick()
        {
            foreach (var (holdId, key) in inProgress.ToList())
            {
                var h = holds[holdId]; var entry = keys[key];
                if (h.State == "HELD") Apply(h, key, entry.Hash);
                inProgress.Remove((holdId, key));
            }
        }

        public void DropParked() => parked.Clear(); // la app se cerró: nadie recibirá esas respuestas (el servidor sí las aplicó)

        public Task<HoldResponse> CreateHoldAsync(HoldRequest request, string key, string? correlation = null, CancellationToken ct = default)
        {
            var sub = Caller(); Log.Add($"E08 {sub} {key}");
            if (holdKeys.TryGetValue(key, out var existing)) { var old = holds[existing]; return Task.FromResult(new HoldResponse(old.Id, "HELD", old.Expires, 15, new Money("USD", "120.00"))); }
            foreach (var h in holds.Values.Where(h => h.Sub == sub && e11Sent.Contains(h.Id) && !acked.Contains(h.Id)))
                Violations.Add($"E08 con una compra sin resolver (hold {h.Id}): la cuenta no puede retener otra");
            if (Roll(0.10)) throw PurchaseTests.Net();
            var hold = new Hold($"hold-{++n}", sub, request.OfferId, time.GetUtcNow().AddMinutes(15));
            holds[hold.Id] = hold; holdKeys[key] = hold.Id;
            if (Roll(0.08)) throw PurchaseTests.Net(); // aplicada, respuesta perdida
            return Task.FromResult(new HoldResponse(hold.Id, "HELD", hold.Expires, 15, new Money("USD", "120.00")));
        }

        public Task<HoldStatusResponse> GetHoldAsync(string holdId, string? correlation = null, CancellationToken ct = default)
        {
            var sub = Caller(); var h = Own(holdId, sub); Log.Add($"E09 {sub} {holdId} -> {h.State}");
            if (Roll(0.18)) throw PurchaseTests.Net();
            if (h.State != "HELD") acked.Add(h.Id);
            return Task.FromResult(new HoldStatusResponse(h.Id, h.State, h.State == "HELD" ? (int)(h.Expires - time.GetUtcNow()).TotalSeconds : 0, new Money("USD", "120.00")));
        }

        public Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? correlation = null, CancellationToken ct = default)
        {
            var sub = Caller(); var h = Own(holdId, sub); Log.Add($"E10 {sub} {holdId} ({h.State})");
            if (Roll(0.10)) throw PurchaseTests.Net();
            if (h.State == "CONSUMED" || h.InProgress) throw PurchaseTests.Err("HOLD_ALREADY_CONSUMED", "CONFLICT");
            h.State = h.State == "HELD" ? "RELEASED" : h.State; acked.Add(h.Id);
            return Task.FromResult(new ReleaseHoldResponse(holdId, true));
        }

        public Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string key, string? correlation = null, CancellationToken ct = default)
        {
            var sub = Caller(); var hold = Own(request.HoldId, sub);
            var hash = Hash(request); Log.Add($"E11 {sub} {hold.Id} key={key} hash={hash[..6]} hold={hold.State}");
            e11Sent.Add(hold.Id);
            if (perHold.TryGetValue(hold.Id, out var first))
            {
                if (first.Key != key) Violations.Add($"E11 con dos claves distintas para el hold {hold.Id}");
                else if (first.Hash != hash) Violations.Add($"E11 con otros datos para la misma clave del hold {hold.Id}");
            }
            else perHold[hold.Id] = (key, hash);

            if (keys.TryGetValue(key, out var entry))
            {
                if (entry.HoldId != hold.Id || entry.Hash != hash) throw PurchaseTests.Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT");
                if (entry.InProgress) throw PurchaseTests.Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2);
                acked.Add(hold.Id);
                return Task.FromResult(entry.Booking!);
            }
            // clave nueva
            if (acked.Contains(hold.Id)) Violations.Add($"otro E11 con clave nueva sobre el hold {hold.Id}, que el servidor ya había dado por resuelto");
            foreach (var other in holds.Values.Where(h => h.Sub == sub && h.Id != hold.Id && e11Sent.Contains(h.Id) && !acked.Contains(h.Id)))
                Violations.Add($"otro E11 nuevo mientras el hold {other.Id} de la cuenta seguía sin resolver");
            if (hold.State != "HELD") { acked.Add(hold.Id); throw PurchaseTests.Err(hold.State == "CONSUMED" ? "HOLD_ALREADY_CONSUMED" : "HOLD_EXPIRED", hold.State == "CONSUMED" ? "CONFLICT" : "GONE"); }

            var roll = Calm ? 0 : rng.NextDouble();
            if (roll < 0.50) { var booking = Apply(hold, key, hash); acked.Add(hold.Id); return Task.FromResult(booking); }
            if (roll < 0.62) throw PurchaseTests.Net();                                   // no llegó: no se aplicó
            if (roll < 0.74) { Apply(hold, key, hash); throw PurchaseTests.Net(); }       // se aplicó y la respuesta se perdió
            if (roll < 0.84)                                                              // el servidor sigue procesándola
            {
                hold.InProgress = true; keys[key] = new KeyEntry(hold.Id, hash, true, null); inProgress.Add((hold.Id, key));
                throw PurchaseTests.Net();
            }
            // la respuesta queda retenida (lenta): el servidor aplica o no al instante y la app sigue esperando
            var tcs = new TaskCompletionSource<BookingResponse>();
            if (rng.Next(2) == 0) { var booking = Apply(hold, key, hash); parked.Add(new Parked(tcs, true, booking, user.Epoch, hold.Id)); }
            else parked.Add(new Parked(tcs, false, null, user.Epoch, hold.Id));
            return tcs.Task;
        }

        /// <summary>Entrega la respuesta retenida número <paramref name="index"/>.</summary>
        public void Deliver(int index)
        {
            var p = parked[index]; parked.RemoveAt(index);
            if (p.Success) { acked.Add(p.HoldId); p.Tcs.SetResult(p.Booking!); }
            else p.Tcs.SetException(PurchaseTests.Net());
        }

        public Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest request, CancellationToken ct = default)
        { Caller(); if (Roll(0.08)) throw PurchaseTests.Net(); return Task.FromResult(new ValidatePassengersResponse(true, [])); }
        public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => Task.FromResult(new PublicConfig("0.1.0", "test", new CheckInWindow(48, 60), false));
        public Task<SeatMapsResponse> SeatMapsAsync(string offerId, IReadOnlyList<string> segmentIds, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<AirportsResponse> AirportsAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<MeResponse> MeAsync(CancellationToken ct = default) => throw new NotSupportedException();
    }

    private sealed class ModelNav(World world) : INavigator
    {
        public List<string> Routes { get; } = [];
        public Task GoToAsync(string route)
        {
            Routes.Add(route);
            if (route == Purchase.Routes.Confirmation) world.CheckConfirmationOpened();
            return Task.CompletedTask;
        }
        public Task BackAsync() => Task.CompletedTask;
    }

    /// <summary>El mundo de una secuencia: el usuario, la app (que se puede matar y reabrir), el almacén y el Gateway.</summary>
    private sealed class World
    {
        private readonly int seed;
        private readonly Random rng;
        private readonly PurchaseRules rules;
        private readonly FakeTimeProvider time = T.Time();
        private readonly MemoryStore store = new();
        private readonly TestUser user = new("sub-A");
        private readonly ModelGateway gateway;
        private readonly ModelNav nav;
        private readonly List<string> trace = [];
        private readonly string tag;
        private readonly Offer[] offers = [PurchaseTests.SampleOffer(), PurchaseTests.SampleOffer() with { OfferId = "o2" }];
        private readonly Dictionary<string, (string Key, string Hash)> seenIntents = [];
        private readonly List<(Task Task, object Instance)> pending = [];
        private int ids, edits;
        private object instance = new();
        private PurchaseSession session = new();
        private PurchaseIntents intents = null!;
        private PurchaseService service = null!;
        private PaymentViewModel? payment;

        public World(int seed, PurchaseRules rules)
        {
            this.seed = seed; this.rules = rules; rng = new Random(seed);
            tag = $"{seed:D6}ZQ";
            gateway = new ModelGateway(time, user, rng);
            nav = new ModelNav(this);
            Reopen();
        }

        private void Reopen()
        {
            instance = new object();
            session = new PurchaseSession();
            intents = new PurchaseIntents(store, () => $"k-{++ids}");
            service = new PurchaseService(gateway, session, intents, Runner(), time, user, rules);
            payment = null;
        }

        private ReadRunner Runner() { var tracker = new FirstContactTracker(time); tracker.MarkOk(); return new ReadRunner(time, tracker, jitter: () => 0.5); }

        private string Marker(string kind) => $"{kind}{tag}";

        // ---------------------------------------------------------------- ejecución
        public async Task<string?> RunAsync(int steps)
        {
            try
            {
                for (var i = 0; i < steps; i++)
                {
                    var action = Pick();
                    trace.Add(action);
                    await PerformAsync(action);
                    Check();
                }
                await DrainAsync();
                Check();
                return null;
            }
            catch (Violation v) { return Describe(v.Message); }
            catch (Exception ex) { return Describe($"EXCEPCIÓN INESPERADA {ex.GetType().Name}: {ex.Message}\n{ex.StackTrace}"); }
        }

        private string Describe(string message) => $"[semilla {seed}] {message}\nSecuencia: {string.Join(" → ", trace.TakeLast(25))}\nGateway: {string.Join(" | ", gateway.Log.TakeLast(14))}";

        private static readonly (string Name, int Weight)[] Actions =
        [
            ("Choose", 14), ("Continue", 14), ("Edit", 5), ("OpenPayment", 6), ("Pay", 18), ("Verify", 9), ("Status", 4), ("Advance", 6), ("Expire", 2),
            ("Deliver", 7), ("Tick", 4), ("SignOut", 3), ("SessionLost", 2), ("SignInSame", 4), ("SignInOther", 3), ("Kill", 5), ("Resume", 5)
        ];

        private string Pick()
        {
            var total = Actions.Sum(a => a.Weight); var roll = rng.Next(total);
            foreach (var (name, weight) in Actions) { if (roll < weight) return name; roll -= weight; }
            return "Pay";
        }

        private async Task PerformAsync(string action)
        {
            switch (action)
            {
                case "Choose":
                {
                    var offer = offers[rng.Next(offers.Length)];
                    var begun = await RunAsync(() => service.BeginAsync(offer, new PassengerCounts(1)));
                    if (begun is null) break;
                    payment = null;
                    if (begun.Started) { if (user.Sub is null) session.AwaitingLogin = true; }
                    else if (begun.Kind == BeginKind.PreviousConfirmed) await nav.GoToAsync(Routes.Confirmation);
                    else if (begun.Kind == BeginKind.Blocked && session.Machine.Unresolved) await nav.GoToAsync(Routes.Payment);
                    break;
                }
                case "Continue":
                {
                    if (!session.Active || user.Sub is null) break;
                    var hold = await RunAsync(() => service.HoldAsync());
                    if (hold is null) break;
                    if (service.CanEditPassengers) { FillPassengers(); service.NotifyEdited(); }
                    if (rng.Next(4) != 0) await RunAsync(() => service.ValidatePassengersAsync());
                    break;
                }
                case "Edit":
                    if (session.Hold is not null && service.CanEditPassengers && session.Drafts.Count > 0) { session.Drafts[0].Email = $"e{++edits}.{Marker("mail").ToLowerInvariant()}@example.com"; service.NotifyEdited(); }
                    break;
                case "OpenPayment":
                    await OpenPaymentAsync();
                    break;
                case "Pay":
                    if (payment is null) await OpenPaymentAsync();
                    if (payment is not null) await RunAsync(() => payment.PayCommand.ExecuteAsync(null));
                    break;
                case "Verify":
                    if (payment is null) await OpenPaymentAsync();
                    if (payment is not null && payment.VerifyCommand.CanExecute(null)) await RunAsync(() => payment.VerifyCommand.ExecuteAsync(null));
                    break;
                case "Status":
                    if (session.Hold is not null) await RunAsync(() => service.HoldStatusAsync());
                    break;
                case "Advance":
                    time.Advance(TimeSpan.FromSeconds(rng.Next(5, 240)));
                    break;
                case "Expire":
                {
                    // El tiempo pasa del vencimiento y el cronómetro de la app lo CONFIRMA con el servidor (el riesgo aceptado H3 → M3 es que esa consulta falle justo en 00:00).
                    time.Advance(TimeSpan.FromMinutes(16));
                    if (session.Hold is not null) { gateway.Calm = true; try { await RunAsync(() => service.HoldStatusAsync()); } finally { gateway.Calm = false; } }
                    break;
                }
                case "Deliver":
                    await DeliverAsync();
                    break;
                case "Tick":
                    gateway.Tick();
                    break;
                case "SignOut":
                    user.SignOut(); service.DiscardLocal(); payment = null;
                    break;
                case "SessionLost":
                    user.SignOut();
                    if (session.Active && !session.AwaitingLogin) { session.ResumeRoute = Routes.Payment; session.AwaitingLogin = true; }
                    break;
                case "SignInSame": await SignInAsync("sub-A"); break;
                case "SignInOther": await SignInAsync("sub-B"); break;
                case "Kill":
                    pending.Clear(); gateway.DropParked(); Reopen();
                    if (user.Sub is not null) await ResolveAsync();
                    break;
                case "Resume":
                    if (user.Sub is not null) await ResolveAsync();
                    break;
            }
        }

        private async Task SignInAsync(string sub)
        {
            user.SignIn(sub);
            // Lo que hace App.xaml.cs al volver de Acceso.
            var resumeAllowed = !session.Active || service.ResumeAllowedFor(user.Sub);
            if (!resumeAllowed) payment = null;
            if (session.AwaitingLogin && resumeAllowed && session.Active) { session.AwaitingLogin = false; session.ResumeRoute = null; }
            await ResolveAsync();
        }

        private async Task ResolveAsync()
        {
            var result = await RunAsync(() => service.ResolvePendingAsync());
            if (result?.Kind == ResolveKind.ConfirmedWithDetail) await nav.GoToAsync(Routes.Confirmation);
        }

        private async Task OpenPaymentAsync()
        {
            if (session.Hold is null || session.Drafts.Count == 0 || user.Sub is null) { payment = null; return; }
            var vm = new PaymentViewModel(service, nav, new HoldBannerViewModel(service, time), gateway, Runner());
            payment = vm;
            await RunAsync(() => vm.LoadAsync());
        }

        private void FillPassengers()
        {
            foreach (var d in session.Drafts)
            {
                d.FirstName = Marker("NM"); d.LastName = Marker("LN"); d.DocumentNumber = Marker("DOC"); d.BirthDate = "1990-05-20"; d.Gender = "F";
                d.Email = $"{Marker("mail").ToLowerInvariant()}@example.com"; d.PhoneNational = "0987654321";
            }
        }

        private async Task DeliverAsync()
        {
            if (gateway.ParkedCount == 0) return;
            var index = rng.Next(gateway.ParkedCount);
            var stale = gateway.ParkedEpoch(index) != user.Epoch;
            var before = Snapshot();
            gateway.Deliver(index);
            await Settle();
            if (stale && Snapshot() != before) throw new Violation($"3. la respuesta de una época anterior cambió el estado o la navegación:\nantes   {before}\ndespués {Snapshot()}");
        }

        private string Snapshot() => $"estado={session.Machine.State}; completada={session.Completed?.Booking.Pnr}; rutas={nav.Routes.Count}; almacén={string.Join('|', store.Values.OrderBy(kv => kv.Key).Select(kv => kv.Value))}";

        private async Task Settle()
        {
            for (var i = 0; i < 6; i++) await Task.Yield();
            foreach (var (task, owner) in pending.ToList())
            {
                if (!task.IsCompleted) continue;
                pending.Remove((task, owner));
                try { await task; } catch (Exception ex) when (Expected(ex)) { }
            }
        }

        private static bool Expected(Exception ex) => ex is BffException or PurchaseBlockedException or InvalidPurchaseTransitionException or StaleOperationException or InvalidOperationException or OperationCanceledException;

        /// <summary>Ejecuta una operación de la app. Si su respuesta queda retenida por el Gateway, la deja en vuelo (se entrega con «Deliver»).</summary>
        private async Task<TResult?> RunAsync<TResult>(Func<Task<TResult>> operation)
        {
            var parkedBefore = gateway.ParkedCount;
            var task = operation();
            for (var i = 0; i < 200 && !task.IsCompleted; i++)
            {
                await Task.Yield();
                if (task.IsCompleted) break;
                if (gateway.ParkedCount > parkedBefore) { pending.Add((task, instance)); return default; }
                time.Advance(TimeSpan.FromSeconds(2));
                await Task.Delay(1); // deja que la continuación del temporizador (del grupo de hilos) se ejecute antes de volver a avanzar el reloj
            }
            if (!task.IsCompleted) throw new Violation("la operación no terminó (se quedó esperando sin que el Gateway retuviera la respuesta)");
            try { return await task; } catch (Exception ex) when (Expected(ex)) { return default; }
        }

        private async Task RunAsync(Func<Task> operation) => await RunAsync(async () => { await operation(); return 0; });

        private async Task DrainAsync()
        {
            // Al final de la secuencia todo se resuelve: se entregan las respuestas retenidas y se completa lo que el servidor seguía procesando.
            while (gateway.ParkedCount > 0) { gateway.Deliver(0); await Settle(); }
            gateway.Tick();
            gateway.Calm = true;
            if (user.Sub is null) user.SignIn("sub-A");
            await ResolveAsync();
        }

        // ---------------------------------------------------------------- invariantes
        public void CheckConfirmationOpened()
        {
            if (user.Sub is null || session.CompletedOwner != user.Sub)
                throw new Violation($"3. se abrió la Confirmación para {user.Sub ?? "nadie"} con una reserva de {session.CompletedOwner ?? "nadie"} (PNR {session.Completed?.Booking.Pnr})");
            var confirmation = new ConfirmationViewModel(session, nav, user); confirmation.Load();
            if (!confirmation.HasBooking) throw new Violation("3. la Confirmación abierta para su dueña no muestra la reserva");
        }

        private void Check()
        {
            if (gateway.Violations.Count > 0) throw new Violation("1/2/5. " + gateway.Violations[0]);
            // 4. nada de datos del pasajero en almacenamiento sin cifrar (preferencias ni almacén seguro: aquí es el mismo diccionario).
            foreach (var (key, value) in store.Values)
                foreach (var kind in new[] { "NM", "LN", "DOC", "mail" })
                {
                    var marker = Marker(kind);
                    if (key.Contains(marker, StringComparison.OrdinalIgnoreCase) || value.Contains(marker, StringComparison.OrdinalIgnoreCase)) throw new Violation($"4. datos del pasajero ({kind}) en el almacén: {key}");
                }
            // 2. mientras una intención sin resolver existe, su clave y su hash no cambian.
            var stillThere = new HashSet<string>();
            foreach (var sub in new[] { "sub-A", "sub-B" })
            {
                if (intents.PendingBooking(sub) is not { } p) continue;
                var id = $"{sub}/{p.HoldId}"; stillThere.Add(id);
                if (seenIntents.TryGetValue(id, out var seen) && seen != (p.IdempotencyKey, p.RequestHash)) throw new Violation($"2. la intención del hold {p.HoldId} cambió de clave o de datos mientras estaba sin resolver");
                seenIntents[id] = (p.IdempotencyKey, p.RequestHash);
            }
            foreach (var gone in seenIntents.Keys.Where(k => !stillThere.Contains(k)).ToList()) seenIntents.Remove(gone);
            // La memoria y lo persistido coinciden: una compra «enviando/no confirmada» tiene su intención guardada.
            if (session.Machine.Unresolved && intents.PendingBooking(session.OwnerSub ?? "") is null && rules.GateUnresolved)
                throw new Violation("1. la máquina dice «sin resolver» pero no hay intención guardada");
        }
    }
}
