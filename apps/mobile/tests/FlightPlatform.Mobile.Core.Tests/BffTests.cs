using System.Net;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

public class BffClientTests
{
    internal sealed class Fixture
    {
        public FakeTimeProvider Time = T.Time();
        public MemoryStore Store = new();
        public SessionManager Session;
        public ScriptedHandler Auth;
        public ScriptedHandler Bff;
        public IBffClient Client;
        public int Refreshes;

        public Fixture(Func<HttpRequestMessage, string?, HttpResponseMessage> bffResponse, int secondsLeft = 3000)
        {
            Auth = new ScriptedHandler((_, _) =>
            {
                var n = Interlocked.Increment(ref Refreshes);
                return T.Json(HttpStatusCode.OK, T.SessionJson(T.Jwt(Time.GetUtcNow().ToUnixTimeSeconds() + 3600).Replace("x", "x") + "", $"r{n + 1}", Time.GetUtcNow().ToUnixTimeSeconds() + 3600));
            });
            Session = new SessionManager(new SupabaseAuthClient(new HttpClient(Auth), T.Config(), Time), Store, Time);
            Store.Values[SessionManager.StoreKey] = System.Text.Json.JsonSerializer.Serialize(T.SessionAt(Time, secondsLeft));
            Bff = new ScriptedHandler(bffResponse);
            var chain = new ErrorHandler { InnerHandler = new CorrelationHandler(new DeviceFingerprint(Store), T.Config()) { InnerHandler = new AuthHandler(Session) { InnerHandler = Bff } } };
            Client = new BffClient(new HttpClient(chain) { BaseAddress = new Uri("http://bff.test/") });
        }
    }

    [Fact]
    public async Task SearchSendsCorrelationDeviceAndVersionHeadersButNoTokenAndNoPrices()
    {
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.OK, """{"totalOffers":0,"offers":[]}"""));
        await f.Client.SearchAsync(new SearchRequest([new("UIO", "GYE", "2027-01-10")], new PassengerCounts(1)), "corr-1");
        var (request, body) = Assert.Single(f.Bff.Calls);
        Assert.Equal("http://bff.test/mobile/v1/flights/search", request.RequestUri!.ToString());
        Assert.Equal("corr-1", request.Headers.GetValues("X-Correlation-Id").Single());
        Assert.Matches("^[A-Za-z0-9._:-]{8,128}$", request.Headers.GetValues("X-Device-Fingerprint").Single());
        Assert.Equal("0.1.0", request.Headers.GetValues("X-App-Version").Single());
        Assert.Null(request.Headers.Authorization);
        Assert.DoesNotContain("price", body!, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("\"departureDate\":\"2027-01-10\"", body);
    }

    [Fact]
    public async Task TheDeviceIdIsCreatedOnceAndPersisted()
    {
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.OK, """{"bff":"UP"}"""));
        await f.Client.HealthAsync(false); await f.Client.HealthAsync(false);
        var ids = f.Bff.Calls.Select(c => c.Request.Headers.GetValues("X-Device-Fingerprint").Single()).Distinct().ToList();
        Assert.Single(ids);
        Assert.Equal(ids[0], f.Store.Values[DeviceFingerprint.Key]);
    }

    [Fact]
    public async Task AuthenticatedRoutesCarryTheBearerToken()
    {
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.OK, """{"userId":"u-1","emailVerified":true,"name":"Ana"}"""));
        var me = await f.Client.MeAsync();
        Assert.Equal("Ana", me.Name);
        Assert.Equal(f.Session.Current!.AccessToken, f.Bff.Calls.Single().Request.Headers.Authorization!.Parameter);
    }

    [Fact]
    public async Task A401RenewsTheTokenOnceAndRepeatsTheRequest()
    {
        var calls = 0;
        var f = new Fixture((request, _) => ++calls == 1
            ? T.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"UNAUTHENTICATED","category":"UNAUTHENTICATED","message":"Inicia sesión para continuar.","retryable":false,"fields":[]}}""")
            : T.Json(HttpStatusCode.OK, """{"userId":"u-1","emailVerified":true,"name":"Ana"}"""));
        var me = await f.Client.MeAsync();
        Assert.Equal("u-1", me.UserId);
        Assert.Equal(2, f.Bff.Calls.Count);
        Assert.Equal(1, f.Refreshes);
        Assert.NotEqual(f.Bff.Calls[0].Request.Headers.Authorization!.Parameter, f.Bff.Calls[1].Request.Headers.Authorization!.Parameter);
    }

    [Fact]
    public async Task ASecond401AfterRenewingIsNotRetriedAgain()
    {
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"UNAUTHENTICATED","category":"UNAUTHENTICATED","message":"Inicia sesión para continuar.","retryable":false,"fields":[]}}"""));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.MeAsync());
        Assert.True(ex.IsUnauthenticated);
        Assert.Equal(2, f.Bff.Calls.Count);
    }

    [Fact]
    public async Task WithoutASessionAuthenticatedRoutesFailWithoutCallingTheBff()
    {
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.OK, "{}"));
        await f.Session.SignOutAsync();
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.MeAsync());
        Assert.True(ex.IsUnauthenticated);
        Assert.Empty(f.Bff.Calls);
    }

    [Fact]
    public async Task ErrorBodiesBecomeBffExceptionsWithFields()
    {
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.BadRequest,
            """{"error":{"code":"VALIDATION_FAILED","category":"VALIDATION","message":"Revisa los datos ingresados.","retryable":false,"retryAfterSeconds":null,"correlationId":"c-9","fields":[{"path":"passengers.1.contact.email","passengerIndex":1,"passengerId":"p2","field":"contact.email","uiField":"email","itemIndex":null,"reason":"INVALID_FORMAT"}]}}"""));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.SearchAsync(new SearchRequest([new("UIO", "GYE", "2027-01-10")], new PassengerCounts(1))));
        Assert.Equal("VALIDATION_FAILED", ex.Code); Assert.Equal("VALIDATION", ex.Category); Assert.False(ex.Retryable); Assert.Equal("c-9", ex.CorrelationId);
        var field = Assert.Single(ex.Fields);
        Assert.Equal(("email", 1, "p2", "INVALID_FORMAT"), (field.UiField, field.PassengerIndex, field.PassengerId, field.Reason));
    }

    [Fact]
    public async Task WarmingErrorsCarryTheWarmingFlagAndRetryAfter()
    {
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.ServiceUnavailable,
            """{"error":{"code":"GATEWAY_UNAVAILABLE","category":"UNAVAILABLE","message":"x","retryable":true,"retryAfterSeconds":5,"warming":true,"fields":[]}}"""));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.HealthAsync(true));
        Assert.True(ex.Warming); Assert.True(ex.Retryable); Assert.Equal(5, ex.RetryAfterSeconds);
    }

    // Auditoría MOVIL #5, H4.4: el Retry-After del Gateway llega como dato externo; un valor fuera de rango no puede hacer perder el error estructurado.
    // Auditoría MOVIL #6, H6.1/H6.2: un 200 que los DTO no pueden leer es un error de la app con su mensaje, nunca una JsonException sin controlar.
    [Theory]
    [InlineData("\"carryOnIncluded\":\"abc\"")]
    [InlineData("\"carryOnIncluded\":1.5")]
    [InlineData("\"personalItemIncluded\":\"yes\"")]
    public async Task AnUnreadableSuccessBodyBecomesABffExceptionNotAJsonException(string baggageField)
    {
        var body = "{\"totalOffers\":1,\"offers\":[{\"offerId\":\"o1\",\"airline\":{\"code\":\"GA\",\"name\":\"GabatAIR\"},\"grandTotal\":{\"currency\":\"USD\",\"total\":\"120.00\"},\"itineraries\":[{\"itineraryId\":\"i1\",\"totalDurationMinutes\":55,\"stopsCount\":0,"
            + "\"segments\":[{\"segmentId\":\"s1\",\"flightNumber\":\"GA101\",\"departure\":{\"iataCode\":\"UIO\",\"at\":\"2027-01-10T10:00:00-05:00\"},\"arrival\":{\"iataCode\":\"GYE\",\"at\":\"2027-01-10T10:55:00-05:00\"},\"marketingCarrier\":\"GA\",\"operatingCarrier\":\"GA\"}],"
            + "\"pricingOptions\":[{\"cabinClass\":\"ECONOMY\",\"fareBrand\":\"BASIC\",\"availableSeats\":9,\"fareRules\":{\"isRefundable\":false,\"isChangeable\":true},\"baggageAllowance\":{" + baggageField + "},\"pricePerPassengerType\":[]}]}]}]}";
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.OK, body));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.SearchAsync(new SearchRequest([new("UIO", "GYE", "2027-01-10")], new PassengerCounts(1))));
        Assert.Equal("INVALID_RESPONSE", ex.Code); Assert.False(ex.Retryable); Assert.IsAssignableFrom<System.Text.Json.JsonException>(ex.InnerException);
    }

    [Theory]
    [InlineData("2027-01-10t10:00:00-05:00")] [InlineData("2027-01-10T10:00:00z")] [InlineData("2027-01-10T10:00:00+23:00")] [InlineData("ayer")]
    public async Task AFlightStatusWithAnUnreadableInstantBecomesABffException(string scheduledAt)
    {
        var body = "{\"flightNumber\":\"GA101\",\"date\":\"2027-01-10\",\"marketingCarrier\":\"GA\",\"operatingCarrier\":\"GA\",\"status\":\"SCHEDULED\",\"departure\":{\"iataCode\":\"UIO\",\"scheduledAt\":\"" + scheduledAt + "\"},\"arrival\":{\"iataCode\":\"GYE\",\"scheduledAt\":\"2027-01-10T10:55:00-05:00\"}}";
        var f = new Fixture((_, _) => T.Json(HttpStatusCode.OK, body));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.FlightStatusAsync("GA101", new DateOnly(2027, 1, 10)));
        Assert.Equal("INVALID_RESPONSE", ex.Code);
    }

    [Theory]
    [InlineData("2147483648", 3600)] [InlineData("9223372036854775807", 3600)] [InlineData("99999999999999999999999", 3600)] [InlineData("3601", 3600)]
    [InlineData("-5", 1)] [InlineData("0", 1)] [InlineData("1.5", 1)] [InlineData("7.9", 7)] [InlineData("1e3", 1000)] [InlineData("42", 42)] [InlineData("null", null)]
    [InlineData("\"7\"", null)] [InlineData("\"Wed, 21 Oct 2026 07:28:00 GMT\"", null)] [InlineData("true", null)] [InlineData("{}", null)] [InlineData("[1]", null)]
    public async Task ARateLimitWithAnyRetryAfterKeepsItsStructuredError(string raw, int? expected)
    {
        var f = new Fixture((_, _) => T.Json((HttpStatusCode)429,
            "{\"error\":{\"code\":\"RATE_LIMIT_EXCEEDED\",\"category\":\"RATE_LIMITED\",\"message\":\"x\",\"retryable\":true,\"retryAfterSeconds\":" + raw + ",\"correlationId\":\"c-1\",\"fields\":[]}}"));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.HealthAsync(false));
        Assert.Equal("RATE_LIMIT_EXCEEDED", ex.Code); Assert.Equal("RATE_LIMITED", ex.Category); Assert.True(ex.Retryable); Assert.Equal("c-1", ex.CorrelationId); Assert.Equal(expected, ex.RetryAfterSeconds);
    }

    [Theory]
    [InlineData(502)] [InlineData(503)] [InlineData(504)]
    public async Task ABalancerErrorWithoutOurBodyIsTreatedAsWarming(int status)
    {
        var f = new Fixture((_, _) => T.Json((HttpStatusCode)status, "<html>Bad gateway</html>"));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.HealthAsync(false));
        Assert.True(ex.Warming); Assert.Equal("UNAVAILABLE", ex.Category);
    }

    [Fact]
    public async Task NetworkFailuresBecomeRetryableUnavailable()
    {
        var f = new Fixture((_, _) => throw new HttpRequestException("sin red"));
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.HealthAsync(false));
        Assert.Equal(("NETWORK_ERROR", "UNAVAILABLE", true), (ex.Code, ex.Category, ex.Retryable));
    }
}

public class ReadRunnerTests
{
    private static BffException Unavailable(bool warming = false, int? retryAfter = null) => new("GATEWAY_UNAVAILABLE", "UNAVAILABLE", "x", true, retryAfter, warming);

    private static (ReadRunner Runner, FakeTimeProvider Time, FirstContactTracker Tracker) Make(bool warm = true)
    {
        var time = T.Time(); var tracker = new FirstContactTracker(time);
        if (warm) tracker.MarkOk();
        return (new ReadRunner(time, tracker, jitter: () => 0.5), time, tracker);
    }

    [Fact]
    public async Task WarmReadsGetThreeAttemptsWithExponentialBackoffThenFail()
    {
        var (runner, time, _) = Make(); var calls = 0;
        var task = runner.RunAsync<int>(_ => { calls++; throw Unavailable(); });
        var ex = await Assert.ThrowsAsync<BffException>(() => T.Drive(task, time));
        Assert.Equal(3, calls); Assert.True(ex.Retryable);
    }

    [Fact]
    public async Task ANonRetryableErrorIsNotRetried()
    {
        var (runner, time, _) = Make(); var calls = 0;
        var task = runner.RunAsync<int>(_ => { calls++; throw new BffException("VALIDATION_FAILED", "VALIDATION", "x", false); });
        await Assert.ThrowsAsync<BffException>(() => T.Drive(task, time));
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task FirstContactRetriesEvery5SecondsUntil90SecondsThenFails()
    {
        var (runner, time, _) = Make(warm: false); var calls = 0;
        var task = runner.RunAsync<int>(_ => { calls++; throw Unavailable(warming: true); });
        var ex = await Assert.ThrowsAsync<BffException>(() => T.Drive(task, time, TimeSpan.FromSeconds(1)));
        Assert.True(ex.Warming);
        Assert.InRange(calls, 10, 20); // ~ cada 5 s durante 90 s
    }

    [Fact]
    public async Task ARetryDuringTheWakeUpSucceedsAndEndsFirstContactMode()
    {
        var (runner, time, tracker) = Make(warm: false); var calls = 0;
        var task = runner.RunAsync(_ => ++calls < 4 ? throw Unavailable(warming: true) : Task.FromResult(42));
        Assert.Equal(42, await T.Drive(task, time, TimeSpan.FromSeconds(1)));
        Assert.Equal(4, calls); Assert.False(tracker.IsFirstContact);
    }

    [Fact]
    public async Task AWarmingAnswerIsRetriedLongEvenWhenWarm()
    {
        var (runner, time, _) = Make(); var calls = 0;
        var task = runner.RunAsync(_ => ++calls < 3 ? throw Unavailable(warming: true) : Task.FromResult("ok"));
        Assert.Equal("ok", await T.Drive(task, time, TimeSpan.FromSeconds(1)));
        Assert.Equal(3, calls);
    }

    [Fact]
    public async Task RetryAfterFromTheServerIsHonored()
    {
        var (runner, time, _) = Make(warm: false); var stamps = new List<DateTimeOffset>();
        var task = runner.RunAsync<int>(_ => { stamps.Add(time.GetUtcNow()); throw Unavailable(warming: true, retryAfter: 20); });
        await Assert.ThrowsAsync<BffException>(() => T.Drive(task, time, TimeSpan.FromSeconds(1)));
        Assert.True((stamps[1] - stamps[0]).TotalSeconds >= 20);
    }

    // Auditoría MOVIL #6, H6.5: la lectura NO espera sola más que la ventana de §2.8 (90 s).
    [Theory]
    [InlineData(false, 3600)] [InlineData(false, 91)] [InlineData(true, 3600)] [InlineData(true, 91)]
    public async Task ARetryAfterBeyondTheWindowIsNeverWaitedFor(bool warming, int retryAfter)
    {
        var (runner, time, _) = Make(warm: !warming); var calls = 0;
        var task = runner.RunAsync<int>(_ => { calls++; throw Unavailable(warming: warming, retryAfter: retryAfter); });
        var ex = await Assert.ThrowsAsync<BffException>(() => T.Drive(task, time, TimeSpan.FromSeconds(1)));
        Assert.Equal(1, calls); Assert.Equal(retryAfter, ex.RetryAfterSeconds); Assert.True(time.GetUtcNow() - T.Now < TimeSpan.FromSeconds(5), "no debe esperar");
    }

    [Fact]
    public async Task ARetryAfterInsideTheWindowIsHonoredAndTheReadRetries()
    {
        var (runner, time, _) = Make(warm: true); var calls = 0;
        var task = runner.RunAsync(_ => ++calls < 2 ? throw Unavailable(retryAfter: 60) : Task.FromResult(7));
        Assert.Equal(7, await T.Drive(task, time, TimeSpan.FromSeconds(1)));
        Assert.Equal(2, calls); Assert.True(time.GetUtcNow() - T.Now >= TimeSpan.FromSeconds(60));
    }

    [Fact]
    public async Task StagesGoLoadingThenSkeletonAt1_5sThenWakingMessageAt8sThenRetrying()
    {
        var (runner, time, _) = Make(warm: false); var stages = new List<LoadStage>(); var calls = 0;
        var progress = new SyncProgress(stages.Add);
        var task = runner.RunAsync(_ => ++calls < 3 ? throw Unavailable(warming: true) : Task.FromResult(1), progress);
        await T.Drive(task, time, TimeSpan.FromMilliseconds(500));
        Assert.Equal(LoadStage.Loading, stages[0]);
        Assert.True(stages.IndexOf(LoadStage.Skeleton) > 0);
        Assert.True(stages.IndexOf(LoadStage.WakingMessage) > stages.IndexOf(LoadStage.Skeleton));
        Assert.Contains(LoadStage.Retrying, stages);
    }

    [Fact]
    public async Task AFastSuccessNeverShowsTheSkeleton()
    {
        var (runner, time, _) = Make(); var stages = new List<LoadStage>();
        await T.Drive(runner.RunAsync(_ => Task.FromResult(1), new SyncProgress(stages.Add)), time);
        Assert.DoesNotContain(LoadStage.Skeleton, stages); Assert.DoesNotContain(LoadStage.WakingMessage, stages);
    }

    [Fact]
    public async Task TheUserCanCancelTheWait()
    {
        var (runner, time, _) = Make(warm: false);
        using var cts = new CancellationTokenSource();
        var task = runner.RunAsync<int>(_ => throw Unavailable(warming: true), null, cts.Token);
        await Task.Yield(); cts.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => T.Drive(task, time, TimeSpan.FromSeconds(1)));
    }

    [Fact]
    public void FirstContactReturnsAfter10MinutesWithoutSuccess()
    {
        var time = T.Time(); var tracker = new FirstContactTracker(time);
        Assert.True(tracker.IsFirstContact);
        tracker.MarkOk(); Assert.False(tracker.IsFirstContact);
        time.Advance(TimeSpan.FromMinutes(9)); Assert.False(tracker.IsFirstContact);
        time.Advance(TimeSpan.FromMinutes(2)); Assert.True(tracker.IsFirstContact);
    }

    private sealed class SyncProgress(Action<LoadStage> report) : IProgress<LoadStage> { public void Report(LoadStage value) => report(value); }
}
