using System.Text.Json;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// Auditoría MOVIL #6 (H6.1 y H6.2): el esquema del contrato y los DTO de la app no pueden separarse. <c>contracts/mobile/corpus/</c> guarda, por operación y estado,
/// cuerpos que el validador de salida del BFF ACEPTA (ejemplos, instancias mínimas y máximas, valores límite de cada campo y recorridos aleatorios con semilla; los genera
/// <c>apps/mobile-bff/test/corpus.test.ts</c> y jest exige que el archivo coincida). Aquí se deserializa TODO el corpus con los DTO de la app en modo ESTRICTO:
/// ninguno puede lanzar <see cref="JsonException"/>, y la app nunca muestra un importe o una fecha que no pueda interpretar.
/// </summary>
public class CorpusTests
{
    private static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow,
        // Lo opcional del contrato puede faltar en el cuerpo (el BFF no envía lo que el Gateway no trae): el lector de producción (`BffClient.Json`) lo deja en null. Lo obligatorio nunca falta: el validador lo exige.
        RespectRequiredConstructorParameters = false,
        RespectNullableAnnotations = true,
    };

    private static readonly Dictionary<string, Type> Ok = new()
    {
        ["health"] = typeof(HealthResponse), ["getConfig"] = typeof(PublicConfig), ["listAirports"] = typeof(AirportsResponse), ["searchFlights"] = typeof(SearchResponse),
        ["getFlightStatus"] = typeof(FlightStatus), ["getMe"] = typeof(MeResponse), ["validatePassengers"] = typeof(ValidatePassengersResponse),
        ["getSeatMaps"] = typeof(SeatMapsResponse), ["createHold"] = typeof(HoldResponse), ["getHold"] = typeof(HoldStatusResponse), ["releaseHold"] = typeof(ReleaseHoldResponse), ["createBooking"] = typeof(BookingResponse),
        ["listBookings"] = typeof(BookingListResponse), ["getHome"] = typeof(HomeResponse), ["getBookingDetail"] = typeof(BookingDetailResponse), ["getBaggageOptions"] = typeof(BaggageOptionsResponse), ["addBaggage"] = typeof(AddBaggageResponse),
        ["changeSeats"] = typeof(ChangeSeatsResponse), ["quoteDateChange"] = typeof(DateChangeQuotesResponse), ["confirmDateChange"] = typeof(BookingResponse), ["getCancellationQuote"] = typeof(CancellationQuote),
        ["cancelBooking"] = typeof(CancelBookingResponse), ["checkIn"] = typeof(CheckInResponse), ["getBoardingPasses"] = typeof(BoardingPassesResponse),
    };

    private static string CorpusDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json"))) dir = dir.Parent;
        return Path.GetFullPath(Path.Combine(dir?.FullName ?? throw new InvalidOperationException("No se encontró apps/mobile (global.json)"), "..", "..", "contracts", "mobile", "corpus"));
    }

    public static TheoryData<string> Operations()
    {
        var data = new TheoryData<string>();
        foreach (var file in Directory.EnumerateFiles(CorpusDir(), "*.json").OrderBy(f => f)) data.Add(Path.GetFileNameWithoutExtension(file));
        return data;
    }

    [Fact]
    public void EveryOperationHasACorpusAndEveryCorpusHasADto()
    {
        var files = Directory.EnumerateFiles(CorpusDir(), "*.json").Select(f => Path.GetFileNameWithoutExtension(f)).Order().ToArray();
        Assert.Equal(Ok.Keys.Order().ToArray(), files);
    }

    [Theory]
    [MemberData(nameof(Operations))]
    public void EveryAcceptedBodyDeserializesWithTheClientDtosWithoutJsonException(string operation)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(CorpusDir(), operation + ".json")));
        var cases = doc.RootElement.GetProperty("cases").EnumerateArray().ToList();
        Assert.True(cases.Count >= 6, $"{operation}: el corpus es demasiado corto ({cases.Count})");
        var statuses = new HashSet<int>();
        foreach (var c in cases)
        {
            var name = c.GetProperty("name").GetString()!; var status = c.GetProperty("status").GetInt32(); var body = c.GetProperty("body").GetRawText(); statuses.Add(status);
            var type = status == 200 ? Ok[operation] : typeof(ErrorEnvelope);
            object? value;
            try { value = JsonSerializer.Deserialize(body, type, Strict); }
            catch (JsonException ex) { throw new Xunit.Sdk.XunitException($"{operation} · {name}: JsonException ({ex.Message}) con {body[..Math.Min(400, body.Length)]}"); }
            Assert.NotNull(value);
            Interpret(operation, name, value!);
        }
        Assert.Contains(200, statuses);
        Assert.True(statuses.Count > 1, "el corpus debe tener también cuerpos de error");
    }

    /// <summary>Lo que la app hace con el dato: importes que se interpretan, fechas ya tipadas, y el reintento acotado.</summary>
    private static void Interpret(string operation, string name, object value)
    {
        switch (value)
        {
            case SearchResponse search:
                foreach (var offer in search.Offers)
                {
                    Assert.True(OfferFormatter.IsReadable(offer), $"{name}: importe ilegible");
                    Assert.True(offer.GrandTotal.TryAmount(out var total) && total >= 0, $"{name}: grandTotal");
                    var row = OfferFormatter.Row(offer); Assert.StartsWith(offer.GrandTotal.Currency + " ", row.Price);
                    foreach (var itinerary in offer.Itineraries) foreach (var segment in itinerary.Segments) { Assert.NotEqual(default, segment.Departure.At); Assert.NotEqual(default, segment.Arrival.At); }
                }
                break;
            case FlightStatus status:
                Assert.NotNull(status.Date); Assert.NotEqual(default, status.Departure!.ScheduledAt); Assert.NotEqual(default, status.Arrival!.ScheduledAt);
                break;
            case ErrorEnvelope { Error: { } error }:
                if (error.RetryAfterSeconds is { } seconds) Assert.InRange(seconds, RetryAfterSecondsConverter.Min, RetryAfterSecondsConverter.Max);
                break;
        }
    }
}
