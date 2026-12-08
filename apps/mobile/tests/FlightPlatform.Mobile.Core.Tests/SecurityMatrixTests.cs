using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// Matriz de seguridad (M2, defecto 2): recorre TODAS las operaciones de contracts/mobile/mobile-bff-openapi.yaml y comprueba, con el BffClient REAL y sus handlers, que el
/// token sale (Authorization: Bearer) en las que declaran bearerAuth y NO sale en las públicas. Una operación del contrato sin método en el cliente hace fallar la prueba.
/// </summary>
public class SecurityMatrixTests
{
    private static readonly JsonSerializerOptions Web = BffClient.Json;

    private static T Example<T>(string operation)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json"))) dir = dir.Parent;
        var path = Path.GetFullPath(Path.Combine(dir!.FullName, "..", "..", "contracts", "mobile", "examples", operation + ".json"));
        using var doc = JsonDocument.Parse(File.ReadAllText(path));
        return doc.RootElement.GetProperty("request").Deserialize<T>(Web)!;
    }

    /// <summary>Cada operationId del contrato → la llamada del cliente que la implementa.</summary>
    private static readonly Dictionary<string, Func<BffClient, Task>> Calls = new()
    {
        ["health"] = c => c.HealthAsync(false),
        ["getConfig"] = c => c.GetConfigAsync(),
        ["listAirports"] = c => c.AirportsAsync(),
        ["searchFlights"] = c => c.SearchAsync(Example<SearchRequest>("searchFlights")),
        ["getFlightStatus"] = c => c.FlightStatusAsync("FP100", new DateOnly(2027, 1, 10)),
        ["getMe"] = c => c.MeAsync(),
        ["validatePassengers"] = c => c.ValidatePassengersAsync(Example<ValidatePassengersRequest>("validatePassengers")),
        ["getSeatMaps"] = c => c.SeatMapsAsync("offer-1", ["seg-1"]),
        ["createHold"] = c => c.CreateHoldAsync(Example<HoldRequest>("createHold"), Guid.NewGuid().ToString()),
        ["getHold"] = c => c.GetHoldAsync(Guid.NewGuid().ToString()),
        ["releaseHold"] = c => c.ReleaseHoldAsync(Guid.NewGuid().ToString()),
        ["createBooking"] = c => c.CreateBookingAsync(Example<CreateBookingRequest>("createBooking"), Guid.NewGuid().ToString()),
        ["listBookings"] = c => c.ListBookingsAsync("upcoming"),
        ["getHome"] = c => c.HomeAsync(),
        ["getBookingDetail"] = c => c.BookingDetailAsync("11111111-1111-4111-8111-111111111111"),
        ["getBaggageOptions"] = c => c.BaggageOptionsAsync("11111111-1111-4111-8111-111111111111"),
        ["addBaggage"] = c => c.AddBaggageAsync("11111111-1111-4111-8111-111111111111", Example<AddBaggageRequest>("addBaggage"), Guid.NewGuid().ToString()),
        ["changeSeats"] = c => c.ChangeSeatsAsync("11111111-1111-4111-8111-111111111111", Example<ChangeSeatsRequest>("changeSeats"), Guid.NewGuid().ToString()),
        ["quoteDateChange"] = c => c.QuoteDateChangeAsync("11111111-1111-4111-8111-111111111111", Example<DateChangeQuotesRequest>("quoteDateChange")),
        ["confirmDateChange"] = c => c.ConfirmDateChangeAsync("11111111-1111-4111-8111-111111111111", Example<ConfirmDateChangeRequest>("confirmDateChange"), Guid.NewGuid().ToString()),
        ["getCancellationQuote"] = c => c.CancellationQuoteAsync("11111111-1111-4111-8111-111111111111"),
        ["cancelBooking"] = c => c.CancelBookingAsync("11111111-1111-4111-8111-111111111111", Example<CancelBookingRequest>("cancelBooking"), Guid.NewGuid().ToString()),
        ["checkIn"] = c => c.CheckInAsync("11111111-1111-4111-8111-111111111111", Guid.NewGuid().ToString()),
        ["getBoardingPasses"] = c => c.BoardingPassesAsync("11111111-1111-4111-8111-111111111111"),
    };

    /// <summary>operationId → ¿exige bearerAuth? Leído del YAML (sin dependencias): `operationId:` y, dentro de la misma operación, `security: [{ bearerAuth`.</summary>
    private static Dictionary<string, bool> ContractSecurity()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json"))) dir = dir.Parent;
        var lines = File.ReadAllLines(Path.GetFullPath(Path.Combine(dir!.FullName, "..", "..", "contracts", "mobile", "mobile-bff-openapi.yaml")));
        var result = new Dictionary<string, bool>(); string? current = null;
        foreach (var line in lines)
        {
            var op = Regex.Match(line, @"^      operationId:\s*(\w+)");
            if (op.Success) { current = op.Groups[1].Value; result[current] = false; continue; }
            if (Regex.IsMatch(line, @"^  (/|\S)") || Regex.IsMatch(line, @"^    (get|post|put|delete|patch):")) { if (!Regex.IsMatch(line, @"^      ")) current = null; }
            if (current is not null && Regex.IsMatch(line, @"^      security:\s*\[\s*\{\s*bearerAuth")) result[current] = true;
        }
        return result;
    }

    public static TheoryData<string> Operations()
    {
        var data = new TheoryData<string>();
        foreach (var op in ContractSecurity().Keys.Order()) data.Add(op);
        return data;
    }

    [Fact]
    public void TheContractSecurityIsReadCorrectly()
    {
        var security = ContractSecurity();
        Assert.True(security.Count >= 24, "no se leyeron todas las operaciones del contrato");
        foreach (var protectedOp in new[] { "getMe", "validatePassengers", "createHold", "getHold", "releaseHold", "createBooking", "listBookings", "getHome", "getBookingDetail", "addBaggage", "changeSeats", "confirmDateChange", "cancelBooking", "checkIn", "getBoardingPasses" }) Assert.True(security[protectedOp], protectedOp);
        foreach (var publicOp in new[] { "health", "getConfig", "listAirports", "searchFlights", "getFlightStatus", "getSeatMaps" }) Assert.False(security[publicOp], publicOp);
    }

    [Theory]
    [MemberData(nameof(Operations))]
    public async Task TheRealClientSendsTheBearerTokenExactlyWhenTheContractRequiresIt(string operation)
    {
        Assert.True(Calls.TryGetValue(operation, out var call), $"La operación «{operation}» del contrato no tiene método en el cliente (BffClient): añádelo y a esta tabla.");
        var requiresAuth = ContractSecurity()[operation];
        var f = new BffClientTests.Fixture((_, _) => T.Json(HttpStatusCode.OK, "{}"));
        try { await call!((BffClient)f.Client); } catch (Exception) { /* la respuesta «{}» no es válida para el DTO: aquí solo importa la petición que salió */ }
        var (request, _) = Assert.Single(f.Bff.Calls);
        if (requiresAuth)
        {
            Assert.NotNull(request.Headers.Authorization);
            Assert.Equal("Bearer", request.Headers.Authorization!.Scheme);
            Assert.False(string.IsNullOrWhiteSpace(request.Headers.Authorization.Parameter));
        }
        else Assert.Null(request.Headers.Authorization);
    }

    [Fact]
    public void EveryClientCallIsCoveredByTheTableAndTheContract()
    {
        Assert.Equal(ContractSecurity().Keys.Order().ToArray(), Calls.Keys.Order().ToArray());
    }

    [Theory]
    [InlineData("validatePassengers")]
    [InlineData("createHold")]
    [InlineData("createBooking")]
    public async Task WithoutASessionAProtectedCallFailsAsUnauthenticatedWithoutReachingTheBff(string operation)
    {
        var f = new BffClientTests.Fixture((_, _) => T.Json(HttpStatusCode.OK, "{}"));
        f.Store.Values.Remove(SessionManager.StoreKey);
        await f.Session.RestoreAsync();
        var ex = await Assert.ThrowsAsync<BffException>(() => Calls[operation]((BffClient)f.Client));
        Assert.Equal("UNAUTHENTICATED", ex.Code);
        Assert.Empty(f.Bff.Calls);
    }

    [Fact]
    public async Task A401InTheMiddleOfAPurchaseRenewsTheSessionOnceAndRetriesWithTheSameKeyAndTheNewToken()
    {
        var calls = 0;
        var f = new BffClientTests.Fixture((request, _) => ++calls == 1 ? T.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"UNAUTHENTICATED","category":"UNAUTHENTICATED","message":"x","retryable":false,"retryAfterSeconds":null,"fields":[]}}""") : T.Json(HttpStatusCode.OK, "{}"));
        var key = Guid.NewGuid().ToString();
        try { await f.Client.CreateBookingAsync(Example<CreateBookingRequest>("createBooking"), key, "corr-1"); } catch (Exception) { /* «{}» no es una reserva válida: importa la petición */ }
        Assert.Equal(2, f.Bff.Calls.Count);
        Assert.Equal(1, f.Refreshes);
        var first = f.Bff.Calls[0]; var second = f.Bff.Calls[1];
        Assert.NotEqual(first.Request.Headers.Authorization!.Parameter, second.Request.Headers.Authorization!.Parameter);
        Assert.Equal(key, second.Request.Headers.GetValues("Idempotency-Key").Single());
        Assert.Equal(first.Body, second.Body);
    }

    [Fact]
    public async Task IfTheRenewalIsRejectedThe401ReachesTheAppAsUnauthenticatedAndTheSessionEnds()
    {
        var f = new BffClientTests.Fixture((_, _) => T.Json(HttpStatusCode.Unauthorized, """{"error":{"code":"UNAUTHENTICATED","category":"UNAUTHENTICATED","message":"x","retryable":false,"retryAfterSeconds":null,"fields":[]}}"""));
        f.Auth.Respond = (_, _) => T.Json(HttpStatusCode.BadRequest, """{"error":"invalid_grant","error_description":"Invalid Refresh Token"}""");
        var ended = new List<bool>(); f.Session.SignedInChanged += ended.Add;
        var ex = await Assert.ThrowsAsync<BffException>(() => f.Client.ValidatePassengersAsync(Example<ValidatePassengersRequest>("validatePassengers")));
        Assert.True(ex.IsUnauthenticated);
        Assert.False(f.Session.IsSignedIn); Assert.True(f.Session.EndedByServer); Assert.Contains(false, ended);
    }
}
