using System.Text.Json;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// H4 (auditoría MOVIL #1, decisión del humano): el cliente C# se mantiene escrito a mano (sin generarlo desde el OpenAPI: un generador agrega herramienta y dependencia
/// sin beneficio para el tamaño de la app). En su lugar, cada ejemplo de contracts/mobile/examples/ (petición y todas las respuestas, incluidas las de error) se
/// deserializa con los DTO del BffClient en modo ESTRICTO: falla si falta un campo requerido, si un campo no nulo llega nulo o si sobra un campo que el DTO no conoce.
/// Las mismas JSON las valida el BFF contra el esquema del OpenAPI (apps/mobile-bff/test/openapi-contract.test.ts): así DTO y contrato no se separan.
/// </summary>
public class ContractExamplesTests
{
    private static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
    };

    // operationId → (tipo de la petición, tipo de la respuesta 200). Toda respuesta que no sea 200 es un ErrorEnvelope.
    private static readonly Dictionary<string, (Type? Request, Type Ok)> Map = new()
    {
        ["health"] = (null, typeof(HealthResponse)),
        ["getConfig"] = (null, typeof(PublicConfig)),
        ["listAirports"] = (null, typeof(AirportsResponse)),
        ["searchFlights"] = (typeof(SearchRequest), typeof(SearchResponse)),
        ["getFlightStatus"] = (null, typeof(FlightStatus)),
        ["getMe"] = (null, typeof(MeResponse)),
        ["validatePassengers"] = (typeof(ValidatePassengersRequest), typeof(ValidatePassengersResponse)),
        ["getSeatMaps"] = (null, typeof(SeatMapsResponse)),
        ["createHold"] = (typeof(HoldRequest), typeof(HoldResponse)),
        ["getHold"] = (null, typeof(HoldStatusResponse)),
        ["releaseHold"] = (null, typeof(ReleaseHoldResponse)),
        ["createBooking"] = (typeof(CreateBookingRequest), typeof(BookingResponse)),
        ["listBookings"] = (null, typeof(BookingListResponse)),
        ["getHome"] = (null, typeof(HomeResponse)),
        ["getBookingDetail"] = (null, typeof(BookingDetailResponse)),
        ["getBaggageOptions"] = (null, typeof(BaggageOptionsResponse)),
        ["addBaggage"] = (typeof(AddBaggageRequest), typeof(AddBaggageResponse)),
        ["changeSeats"] = (typeof(ChangeSeatsRequest), typeof(ChangeSeatsResponse)),
        ["quoteDateChange"] = (typeof(DateChangeQuotesRequest), typeof(DateChangeQuotesResponse)),
        ["confirmDateChange"] = (typeof(ConfirmDateChangeRequest), typeof(BookingResponse)),
        ["getCancellationQuote"] = (null, typeof(CancellationQuote)),
        ["cancelBooking"] = (typeof(CancelBookingRequest), typeof(CancelBookingResponse)),
        ["checkIn"] = (null, typeof(CheckInResponse)),
        ["getBoardingPasses"] = (null, typeof(BoardingPassesResponse)),
    };

    private static string ExamplesDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json"))) dir = dir.Parent;
        return Path.GetFullPath(Path.Combine(dir?.FullName ?? throw new InvalidOperationException("No se encontró apps/mobile (global.json)"), "..", "..", "contracts", "mobile", "examples"));
    }

    public static TheoryData<string> Examples()
    {
        var data = new TheoryData<string>();
        foreach (var file in Directory.EnumerateFiles(ExamplesDir(), "*.json").OrderBy(f => f)) data.Add(Path.GetFileNameWithoutExtension(file));
        return data;
    }

    [Fact]
    public void EveryOperationOfTheContractHasAnExampleAndEveryExampleHasADto()
    {
        var files = Directory.EnumerateFiles(ExamplesDir(), "*.json").Select(f => Path.GetFileNameWithoutExtension(f)).Order().ToArray();
        Assert.Equal(Map.Keys.Order().ToArray(), files);
    }

    [Theory]
    [MemberData(nameof(Examples))]
    public void TheExampleDeserializesStrictlyWithTheClientDtos(string operation)
    {
        var (requestType, okType) = Map[operation];
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(ExamplesDir(), operation + ".json")));
        var root = doc.RootElement;
        Assert.Equal(requestType is not null, root.TryGetProperty("request", out var request));
        if (requestType is not null) Assert.NotNull(request.Deserialize(requestType, Strict));

        var responses = root.GetProperty("responses").EnumerateObject().ToList();
        Assert.Contains(responses, r => r.Name == "200");
        Assert.True(responses.Count > 1, "faltan los ejemplos de error");
        foreach (var response in responses)
        {
            var type = response.Name == "200" ? okType : typeof(ErrorEnvelope);
            var value = response.Value.Deserialize(type, Strict);
            Assert.NotNull(value);
            if (response.Name != "200") Assert.NotNull(((ErrorEnvelope)value!).Error); // el cuerpo de error siempre trae `error`
        }
    }

    [Fact]
    public void TheStrictModeRejectsAMissingRequiredFieldAnUnknownFieldAndAnUnexpectedNull()
    {
        // Control de la propia prueba: sin esto, un modo no estricto pasaría todo en silencio.
        Assert.NotNull(JsonSerializer.Deserialize<PublicConfig>("""{"minAppVersion":"0.1.0","envName":"x","checkIn":{"openHours":48,"closeMinutes":60},"testPaymentScenarios":false}""", Strict));
        Assert.ThrowsAny<JsonException>(() => JsonSerializer.Deserialize<PublicConfig>("""{"minAppVersion":"0.1.0","envName":"x","checkIn":{"openHours":48,"closeMinutes":60}}""", Strict)); // falta un requerido
        Assert.ThrowsAny<JsonException>(() => JsonSerializer.Deserialize<PublicConfig>("""{"minAppVersion":"0.1.0","envName":"x","checkIn":{"openHours":48,"closeMinutes":60},"testPaymentScenarios":false,"nuevo":1}""", Strict)); // sobra uno
        Assert.ThrowsAny<JsonException>(() => JsonSerializer.Deserialize<PublicConfig>("""{"minAppVersion":null,"envName":"x","checkIn":{"openHours":48,"closeMinutes":60},"testPaymentScenarios":false}""", Strict)); // nulo en un campo no nulo
    }
}
