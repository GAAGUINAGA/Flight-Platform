using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;
using Xunit.Abstractions;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// PRUEBA POR CONSTRUCCIÓN de postventa (M3), con la misma técnica de <see cref="PurchaseModelTests"/>: miles de secuencias aleatorias —con semilla— de eventos del usuario, de la red y del
/// sistema contra un servidor falso CON ESTADO (claves de idempotencia, equipaje, asientos, check-in, cancelación, cambio de fecha), comprobando las invariantes después de CADA paso:
///   1. como máximo UNA operación aplicada por deseo del usuario (nunca dos claves aplicadas para la misma intención: «no se cobra dos veces»);
///   2. una respuesta de una época anterior (cerró sesión / cambió de cuenta) se descarta sin tocar nada;
///   3. nunca hay datos personales en el almacenamiento sin cifrar;
///   4. nunca hay dos envíos a la vez de la misma operación, y la máquina dice «enviando» solo con algo en vuelo;
///   5. con una operación sin confirmar, el reintento usa SIEMPRE la misma clave, también tras reiniciar la app;
///   6. (H1) como máximo UNA escritura sin resolver POR RESERVA: nunca llega al servidor una escritura de otra acción mientras otra de la misma reserva sigue sin resolver;
///   7. (H2) tras un 409 con Retry-After o una respuesta perdida, NUNCA se reenvía la clave sin haber CONSULTADO el estado antes;
///   8. (H3) nunca llega al servidor una cotización vencida (también si venció durante un 503 de arranque);
///   9. (MOVIL #18, H1) con una operación del servidor en un estado INTERMEDIO (202, CHANGE_PENDING, CANCELLATION_PENDING, IN_PROGRESS, boleto PENDING) no llega otra escritura de la reserva;
///  10. (MOVIL #18, H2) tras un 409 en curso cuya consulta falló, nunca se reenvía la clave mientras el servidor aún procesa la original.
/// Cada regla se demuestra necesaria: con una desactivada (<see cref="AfterSalesRules"/>), la prueba encuentra una secuencia que la rompe.
/// </summary>
public class AfterSalesModelTests(ITestOutputHelper output)
{
    private static int Sequences => int.TryParse(Environment.GetEnvironmentVariable("MODEL_SEQUENCES"), out var n) && n > 0 ? n : 2000;
    private const int Steps = 40;

    [Fact]
    public async Task TheInvariantsHoldInThousandsOfRandomSequences()
    {
        var failures = new List<string>();
        for (var seed = 1; seed <= Sequences && failures.Count < 3; seed++)
            if (await new World(seed, new AfterSalesRules()).RunAsync(Steps) is { } failure) failures.Add(failure);
        output.WriteLine($"{Sequences} secuencias de {Steps} pasos: {failures.Count} con una invariante rota.");
        Assert.True(failures.Count == 0, "Se rompió una invariante:\n" + string.Join("\n---\n", failures));
    }

    [Theory]
    [InlineData("BlockOtherWhileUnconfirmed", "dos claves aplicadas|dos escrituras sin resolver")]
    [InlineData("EpochGuard", "época anterior")]
    [InlineData("QueryBeforeResend", "sin consultar el estado")]
    [InlineData("ValidateQuoteBeforeSend", "cotización vencida")]
    [InlineData("PendingStaysUnresolved", "estado intermedio del servidor")]
    [InlineData("KeepBusyMark", "aún en proceso en el servidor")]
    public async Task WithARuleDisabledTheModelFindsASequenceThatBreaksIt(string rule, string expected)
    {
        var rules = rule switch { "BlockOtherWhileUnconfirmed" => new AfterSalesRules(BlockOtherWhileUnconfirmed: false), "EpochGuard" => new AfterSalesRules(EpochGuard: false), "QueryBeforeResend" => new AfterSalesRules(QueryBeforeResend: false), "PendingStaysUnresolved" => new AfterSalesRules(PendingStaysUnresolved: false), "KeepBusyMark" => new AfterSalesRules(KeepBusyMark: false), _ => new AfterSalesRules(ValidateQuoteBeforeSend: false) };
        string? found = null; var broken = 0;
        for (var seed = 1; seed <= Sequences && found is null; seed++)
        {
            var failure = await new World(seed, rules).RunAsync(Steps);
            if (failure is null) continue;
            broken++; if (expected.Split('|').Any(e => failure.Contains(e, StringComparison.Ordinal))) found = failure;
        }
        Assert.True(found is not null, $"Con la regla {rule} desactivada el modelo no encontró la violación esperada ({expected}).");
        output.WriteLine($"Sin la regla {rule}: {broken} secuencias rotas. {found}");
    }

    private sealed class Violation(string message) : Exception(message);

    /// <summary>Reloj que no espera: cada espera avanza el tiempo y termina (las pruebas no duermen).</summary>
    private sealed class InstantTime : TimeProvider
    {
        private long ticks = T.Now.UtcTicks;
        public override DateTimeOffset GetUtcNow() => new(ticks, TimeSpan.Zero);
        public override long GetTimestamp() => ticks;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public void Advance(TimeSpan by) => ticks += by.Ticks;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            if (dueTime > TimeSpan.Zero && dueTime != Timeout.InfiniteTimeSpan) ticks += dueTime.Ticks;
            var timer = new Instant();
            if (dueTime != Timeout.InfiniteTimeSpan) callback(state); // en línea: sin hilos, el modelo es determinista
            return timer;
        }
        private sealed class Instant : ITimer { public bool Change(TimeSpan dueTime, TimeSpan period) => true; public void Dispose() { } public ValueTask DisposeAsync() => ValueTask.CompletedTask; }
    }

    /// <summary>El servidor falso: claves de idempotencia por cuenta, con fallos de red, respuestas perdidas, aplicaciones lentas (409 con Retry-After) y respuestas retenidas.</summary>
    private sealed class World : IAfterSalesClient
    {
        private readonly int seed; private readonly Random rng; private readonly AfterSalesRules rules;
        private readonly InstantTime time = new(); private readonly MemoryStore store = new(); private readonly TestUser user = new("acct-1");
        private PurchaseIntents intents; private AfterSalesService service; private int ids;
        private const string B = AfterSalesTests.Booking;
        private readonly List<string> log = [];

        // ---- estado del servidor (por cuenta que tenga la reserva: solo acct-1 es dueña) ----
        private sealed record Applied(string Hash, int Wish, string Kind, int Busy);
        private readonly Dictionary<string, Applied> keys = [];
        /// <summary>El estado de la reserva en el servidor: CADA cuenta tiene el suyo (la reserva es de su dueña; la otra cuenta no la ve).</summary>
        private sealed class Srv
        {
            public int Bags = 1; public string Seat = "12A"; public bool CheckedIn, Cancelled; public string Departure = "2027-01-10T15:00:00Z";
            public readonly Dictionary<string, int> InProg = [];            // lecturas que faltan para que termine una operación EN PROCESO
            public readonly Dictionary<string, Action> Deferred = [];       // su efecto, que se aplica al terminar
            public readonly Dictionary<string, string> InProgKey = [];
        }
        private readonly Dictionary<string, Srv> servers = [];
        private Srv S => servers.TryGetValue(user.Sub ?? "", out var srv) ? srv : servers[user.Sub ?? ""] = new Srv();
        // ---- deseos del usuario ----
        private readonly Dictionary<string, int> wish = [];
        private readonly Dictionary<string, HashSet<string>> appliedKeysByWish = [];
        private readonly Dictionary<string, string> lastParams = [];
        // ---- operación retenida (respuesta que tarda) ----
        private Task<EffectResult>? held; private TaskCompletionSource? gate; private int heldEpoch; private string heldKind = "";
        private string currentKind = ""; private bool gateReached;
        // ---- H2: claves que el cliente no puede reenviar sin haber consultado; H3: vencimiento de cada cotización; 503 prolongado ----
        private readonly HashSet<string> needQuery = [];
        private readonly Dictionary<string, DateTimeOffset> quotes = [];
        private int warmLeft;

        public World(int seed, AfterSalesRules rules)
        {
            this.seed = seed; this.rules = rules; rng = new Random(seed);
            intents = new PurchaseIntents(store, () => $"k{++ids}");
            service = new AfterSalesService(this, intents, time, user, rules);
        }

        private BffException Net() => BffException.Network();
        private int Fault() => rng.Next(100) switch { < 56 => 0, < 64 => 1, < 72 => 2, < 80 => 3, < 85 => 4, < 89 => 5, _ => 6 };

        // ---- operaciones EN PROCESO en el servidor (estados intermedios: 202, CHANGE_PENDING, CANCELLATION_PENDING, IN_PROGRESS, boleto PENDING) ----
        private bool Pend(string kind) => S.InProg.GetValueOrDefault(kind) > 0;
        /// <summary>Una lectura del estado de <paramref name="kind"/>: devuelve si lo vio todavía intermedio y avanza el proceso del servidor.</summary>
        private bool Observe(string kind)
        {
            if (!Pend(kind)) return false;
            if (--S.InProg[kind] == 0) { S.Deferred[kind](); }
            return true;
        }
        private void FinishAll() { foreach (var srv in servers.Values) foreach (var k in Kinds) if (srv.InProg.GetValueOrDefault(k) > 0) { srv.InProg[k] = 0; srv.Deferred[k](); } }

        /// <summary>Ejecuta una escritura contra el servidor falso con la política de claves del servidor real.</summary>
        private async Task<T> Write<T>(string kind, string key, string canonical, Action apply, Func<bool, T> response, string? redundant = null)
        {
            // H1: con OTRA acción de la misma reserva sin resolver (su intención sigue guardada) no debe llegar una escritura nueva.
            foreach (var other in Kinds) if (other != kind && service.HasUnconfirmed(KindOf(other), B)) throw new Violation($"dos escrituras sin resolver en la misma reserva: llega {kind} con {other} sin resolver");
            // H1 (MOVIL #18): ni con otra operación de la misma cuenta que el servidor aún tiene EN PROCESO (estado intermedio).
            foreach (var other in Kinds) if (other != kind && Pend(other)) throw new Violation($"dos escrituras sin resolver en la misma reserva: llega {kind} con {other} en un estado intermedio del servidor");
            // H2: tras un 409 o una respuesta perdida de ESTA clave, hace falta una consulta antes de reenviarla.
            var nq = kind + "#" + key;
            if (needQuery.Contains(nq)) throw new Violation($"la clave {key} se reenvió sin consultar el estado antes (tras un 409 o una respuesta perdida)");
            // H3: una cotización vencida nunca llega al servidor.
            if (kind is "datechange" or "cancel" && quotes.TryGetValue(user.Sub + "|" + kind + "|" + lastParams.GetValueOrDefault(user.Sub + "|" + kind), out var expiry) && time.GetUtcNow() >= expiry)
                throw new Violation($"llegó al servidor una cotización vencida ({kind}, venció {expiry:T}, ahora {time.GetUtcNow():T})");
            if (keys.TryGetValue(key, out var known))
            {
                if (known.Hash != canonical) throw PurchaseTests.Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT");
                // H2 (MOVIL #18): reenviar la clave mientras el servidor aún procesa la original (tras un 409 sin que ninguna consulta mostrara un estado final).
                if (Pend(kind) && S.InProgKey.GetValueOrDefault(kind) == key) throw new Violation($"la clave {key} se reenvió con la operación aún en proceso en el servidor (la marca de «en curso» se perdió)");
                return response(false);
            }
            if (redundant is not null) throw PurchaseTests.Err(redundant, "CONFLICT"); // rechazo definitivo del negocio: no cambia nada (ya está así)
            var fault = warmLeft > 0 ? 5 : Fault();
            if (fault == 5 && warmLeft == 0) warmLeft = rng.Next(1, 30);
            if (fault == 5) warmLeft--;
            if (fault is 1 or 4) needQuery.Add(nq);
            if (fault == 1) throw Net();
            if (fault == 4) throw PurchaseTests.Err("INTERNAL", "INTERNAL", true);
            if (fault == 5) throw PurchaseTests.Err("GATEWAY_UNAVAILABLE", "UNAVAILABLE", true, warming: true);
            var w = WishOf(kind);
            keys[key] = new Applied(canonical, w, kind, 0);
            var id = $"{user.Sub}|{kind}|{w}"; if (!appliedKeysByWish.TryGetValue(id, out var set)) appliedKeysByWish[id] = set = [];
            set.Add(key);
            if (set.Count > 1) throw new Violation($"dos claves aplicadas para el mismo deseo del usuario ({id}): {string.Join(", ", set)} (se cobraría dos veces)");
            if (fault is 3 or 6)
            {
                // el servidor la acepta y la sigue procesando: el efecto se aplica tras algunas consultas
                S.Deferred[kind] = apply; S.InProg[kind] = rng.Next(1, 5); S.InProgKey[kind] = key;
            }
            else apply();
            var result = response(fault == 6);
            if (gate is not null && heldKind == kind) { gateReached = true; await gate.Task.ConfigureAwait(false); } // la respuesta se retiene hasta que el modelo la suelte
            if (fault == 2) { needQuery.Add(nq); throw Net(); }   // aplicada, pero la respuesta se perdió
            if (fault == 3) { needQuery.Add(nq); throw PurchaseTests.Err("IDEMPOTENCY_KEY_REUSED", "CONFLICT", retryAfter: 2); }
            if (fault == 6) needQuery.Add(nq);                    // respuesta de «en proceso»: no hay que reenviar sin consultar
            return result;
        }
        private int WishOf(string kind) => wish.GetValueOrDefault(user.Sub + "|" + kind);

        public Task<AddBaggageResponse> AddBaggageAsync(string bookingId, AddBaggageRequest request, string key, string? correlation = null, CancellationToken ct = default)
            { var st = S; return Write("baggage", key, $"{request.Quantity}", () => st.Bags += request.Quantity, p => new AddBaggageResponse(p ? "PENDING" : "COMPLETED", "p1", "i1", st.Bags)); }
        public Task<ChangeSeatsResponse> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, string key, string? correlation = null, CancellationToken ct = default)
            { var st = S; return Write("seats", key, request.Seats[0].SeatNumber, () => st.Seat = request.Seats[0].SeatNumber, p => new ChangeSeatsResponse(B, [new ChangedSeat("p1", "s1", request.Seats[0].SeatNumber, p ? "PENDING" : "TICKETED")]), st.Seat == request.Seats[0].SeatNumber ? "SEAT_TAKEN" : null); }
        public Task<BookingResponse> ConfirmDateChangeAsync(string bookingId, ConfirmDateChangeRequest request, string key, string? correlation = null, CancellationToken ct = default)
            { var st = S; return Write("datechange", key, request.ChangeOfferId, () => st.Departure = request.ChangeOfferId == "co-a" ? "2027-01-12T15:00:00Z" : "2027-01-14T15:00:00Z", p => PurchaseTests.Booked(p ? "PENDING" : "COMPLETED"), st.Departure == (request.ChangeOfferId == "co-a" ? "2027-01-12T15:00:00Z" : "2027-01-14T15:00:00Z") ? "FARE_NOT_CHANGEABLE" : null); }
        public Task<CancelBookingResponse> CancelBookingAsync(string bookingId, CancelBookingRequest request, string key, string? correlation = null, CancellationToken ct = default)
            { var st = S; return Write("cancel", key, request.QuoteId + request.ReasonCode, () => st.Cancelled = true, p => new CancelBookingResponse(B, "XK7P2Q", p ? "CANCELLATION_PENDING" : "CANCELLED"), st.Cancelled ? "ALREADY_CANCELLED" : null); }
        public Task<CheckInResponse> CheckInAsync(string bookingId, string key, string? correlation = null, CancellationToken ct = default)
            { var st = S; return Write("checkin", key, "checkin", () => st.CheckedIn = true, p => new CheckInResponse(new CheckInData(new CheckInResult(B, p ? "IN_PROGRESS" : "COMPLETED", []), []), []), st.CheckedIn ? "CHECK_IN_NOT_AVAILABLE" : null); }

        // ---- lecturas (con fallos de red) ----
        private T Read<T>(Func<T> read, string kinds) { if (rng.Next(100) < 15) throw Net(); var value = read(); foreach (var k in kinds.Split(',')) needQuery.RemoveWhere(x => x.StartsWith(k + "#", StringComparison.Ordinal)); return value; }
        public Task<BaggageOptionsResponse> BaggageOptionsAsync(string bookingId, CancellationToken ct = default) { try { return Task.FromResult(Read(() => { Observe("baggage"); return new BaggageOptionsResponse([new BaggageOption("p1", "i1", new Money("USD", "35.00"), 20, S.Bags)]); }, "baggage")); } catch (Exception e) { return Task.FromException<BaggageOptionsResponse>(e); } }
        public Task<BookingDetailResponse> BookingDetailAsync(string bookingId, CancellationToken ct = default) { try { return Task.FromResult(Read(() => { var cp = Observe("cancel"); var dp = Observe("datechange"); Observe("seats"); return AfterSalesTests.Detail(cp ? "CANCELLATION_PENDING" : S.Cancelled ? "CANCELLED" : dp ? "CHANGE_PENDING" : "CONFIRMED", S.Seat, S.Departure); }, "seats,datechange,cancel")); } catch (Exception e) { return Task.FromException<BookingDetailResponse>(e); } }
        public Task<BoardingPassesResponse> BoardingPassesAsync(string bookingId, CancellationToken ct = default) { try { return Task.FromResult(Read(() => { Observe("checkin"); return new BoardingPassesResponse(S.CheckedIn ? [AfterSalesTests.Pass()] : []); }, "checkin")); } catch (Exception e) { return Task.FromException<BoardingPassesResponse>(e); } }
        public Task<HomeResponse> HomeAsync(CancellationToken ct = default) => throw new NotSupportedException();
        public Task<BookingListResponse> ListBookingsAsync(string scope, string? pnr = null, string? cursor = null, int? limit = null, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<DateChangeQuotesResponse> QuoteDateChangeAsync(string bookingId, DateChangeQuotesRequest request, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<CancellationQuote> CancellationQuoteAsync(string bookingId, CancellationToken ct = default) => throw new NotSupportedException();

        // =================================================================================================
        private static readonly string[] Kinds = ["baggage", "seats", "datechange", "cancel", "checkin"];
        private static AfterSalesKind KindOf(string k) => k switch { "baggage" => AfterSalesKind.Baggage, "seats" => AfterSalesKind.Seats, "datechange" => AfterSalesKind.DateChange, "cancel" => AfterSalesKind.Cancel, _ => AfterSalesKind.CheckIn };

        private Task<EffectResult> Start(string kind, string param)
        {
            var c = KindOf(kind); var accountKey = user.Sub + "|" + kind;
            // Un deseo NUEVO es el que empieza sin operación sin confirmar; con una sin confirmar, cualquier envío es parte del MISMO deseo.
            if (!service.HasUnconfirmed(c, B) && held is null) wish[accountKey] = wish.GetValueOrDefault(accountKey) + 1;
            lastParams[accountKey] = param; currentKind = kind;
            var qk = user.Sub + "|" + kind + "|" + param;
            if (kind is "datechange" or "cancel" && !quotes.ContainsKey(qk)) quotes[qk] = time.GetUtcNow().AddSeconds(rng.Next(10, 900)); // la cotización se queda hasta que el servidor/la app la declaran vencida
            var future = quotes.GetValueOrDefault(qk, time.GetUtcNow().AddMinutes(30));
            return kind switch
            {
                "baggage" => service.AddBaggageAsync(B, new AddBaggageRequest("p1", "i1", int.Parse(param)), S.Bags),
                "seats" => service.ChangeSeatsAsync(B, new ChangeSeatsRequest([new SeatChange("p1", "s1", param)])),
                "datechange" => service.ConfirmDateChangeAsync(B, new DateChangeOffer(param, future, [AfterSalesTests.Segment(param == "co-a" ? "2027-01-12T15:00:00Z" : "2027-01-14T15:00:00Z")], new PriceDifference("1.00", "0.00", "5.00", "6.00"))),
                "cancel" => service.CancelAsync(B, new CancellationQuote(param, true, "90.00", "30.00", "USD", future), "OTHER", "Ana Pérez ana@example.com"),
                _ => service.CheckInAsync(B)
            };
        }

        private static string RandomParam(Random r, string kind) => kind switch
        {
            "baggage" => r.Next(1, 3).ToString(), "seats" => r.Next(2) == 0 ? "14C" : "14D", "datechange" => r.Next(2) == 0 ? "co-a" : "co-b", "cancel" => r.Next(2) == 0 ? "q-1" : "q-2", _ => "-"
        };

        public async Task<string?> RunAsync(int steps)
        {
            try
            {
                for (var step = 0; step < steps; step++)
                {
                    var action = rng.Next(100);
                    var kind = Kinds[rng.Next(Kinds.Length)];
                    var c = KindOf(kind);
                    if (action < 38 && held is null)
                    {
                        // El usuario pide algo; con probabilidad reintenta EXACTAMENTE lo mismo que dejó sin confirmar.
                        var param = service.HasUnconfirmed(c, B) && lastParams.TryGetValue(user.Sub + "|" + kind, out var last) && rng.Next(100) < 70 ? last : RandomParam(rng, kind);
                        log.Add($"{step}: pedir {kind}({param})"); var outcome = await Wrap(Start(kind, param)); log[^1] += $" → {outcome.Kind}"; await Complete(outcome, kind);
                    }
                    else if (action < 55) { log.Add($"{step}: verificar {kind}"); var r = await service.VerifyAsync(c, B); if (r.Kind == EffectKind.NotApplied && lastParams.ContainsKey(user.Sub + "|" + kind)) { } }
                    else if (action < 63 && held is null) { log.Add($"{step}: reiniciar la app"); intents = new PurchaseIntents(store, () => $"k{++ids}"); service = new AfterSalesService(this, intents, time, user, rules); }
                    else if (action < 70) { log.Add($"{step}: pasa el tiempo"); time.Advance(TimeSpan.FromMinutes(rng.Next(1, 20))); if (rng.Next(100) < 30) FinishAll(); }
                    else if (action < 78 && held is null)
                    {
                        // Una respuesta que tarda: se inicia, y más tarde (pasos siguientes) se suelta; entre tanto puede cambiar la sesión.
                        var param = RandomParam(rng, kind); gate = new TaskCompletionSource(); gateReached = false; heldKind = kind; heldEpoch = user.Epoch; log.Add($"{step}: pedir {kind}({param}) con respuesta retenida");
                        held = Wrap(Start(kind, param)); await Task.Yield();
                    }
                    else if (action < 86 && held is not null) { log.Add($"{step}: llega la respuesta retenida"); await Release(); }
                    else if (action < 93) { log.Add($"{step}: cierra sesión y entra otra cuenta"); user.SignIn(user.Sub == "acct-1" ? "acct-2" : "acct-1"); }
                    else if (action < 96) { log.Add($"{step}: cierra sesión"); user.SignOut(); user.SignIn("acct-1"); }
                    Check();
                }
                if (held is not null) await Release();
                Check();
                return null;
            }
            catch (Violation v) { return $"semilla {seed}: {v.Message}\n  pasos: {string.Join(" | ", log)}"; }
        }

        private async Task<EffectResult> Wrap(Task<EffectResult> task) { try { return await task.ConfigureAwait(false); } catch (StaleOperationException) { throw new Violation("una StaleOperationException salió sin capturar"); } }

        private async Task Release()
        {
            gate!.SetResult(); var task = held!; held = null;
            var result = await task.ConfigureAwait(false); gate = null;
            await Complete(result, heldKind, epochAtStart: heldEpoch);
        }

        private Task Complete(EffectResult result, string kind, int? epochAtStart = null)
        {
            if (result.Kind == EffectKind.QuoteExpired) quotes.Remove(user.Sub + "|" + kind + "|" + lastParams.GetValueOrDefault(user.Sub + "|" + kind)); // el usuario vuelve a cotizar
            if (epochAtStart is { } e && gateReached && e != user.Epoch && result.Kind is not (EffectKind.Discarded or EffectKind.NotAllowed))
                throw new Violation($"la respuesta de una época anterior no se descartó ({kind} → {result.Kind}, época {e} → {user.Epoch})");
            return Task.CompletedTask;
        }

        private void Check()
        {
            var stored = string.Join('\n', store.Values.Values);
            foreach (var forbidden in new[] { "Pérez", "ana@example", "Ana " }) if (stored.Contains(forbidden, StringComparison.Ordinal)) throw new Violation($"datos personales en el almacenamiento sin cifrar: «{forbidden}»");
            foreach (var kind in Kinds)
            {
                var machine = service.MachineFor(KindOf(kind), B);
                if (machine.State == OperationState.Sending && held is null) throw new Violation($"la máquina dice «enviando» ({kind}) sin nada en vuelo");
                var unconfirmed = service.HasUnconfirmed(KindOf(kind), B);
                if (machine.State != OperationState.Sending && (machine.State == OperationState.Unconfirmed) != unconfirmed)
                    throw new Violation($"la máquina ({machine.State}) y la intención guardada ({unconfirmed}) no coinciden para {kind}");
            }
        }
    }
}
