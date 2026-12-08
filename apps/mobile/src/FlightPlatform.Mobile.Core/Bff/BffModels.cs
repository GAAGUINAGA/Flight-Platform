using System.Text.Json.Serialization;

namespace FlightPlatform.Mobile.Core.Bff;

// DTOs del BFF (/mobile/v1). La forma exacta la fija contracts/mobile/mobile-bff-openapi.yaml (NO es el contrato con el socio).

public sealed record PublicConfig(string MinAppVersion, string EnvName, CheckInWindow CheckIn, bool TestPaymentScenarios);
public sealed record CheckInWindow(int OpenHours, int CloseMinutes);
public sealed record HealthResponse(string Bff, string? Gateway);
public sealed record MeResponse(string UserId, bool EmailVerified, string? Name);

/// <summary>Un aeropuerto del buscador (E25): la misma tabla de la web, con su zona IANA para calcular «hoy» en el origen.</summary>
public sealed record AirportInfo(string Iata, string City, string Name, string Country, string Zone)
{
    /// <summary>«Quito (UIO)», igual que en la web.</summary>
    [JsonIgnore] public string Label => $"{City} ({Iata})";
    /// <summary>El selector de MAUI muestra <c>ToString()</c>.</summary>
    public override string ToString() => Label;
}
public sealed record AirportsResponse(IReadOnlyList<AirportInfo> Airports);

public sealed record ItineraryQuery(string Origin, string Destination, string DepartureDate);
public sealed record PassengerCounts(int Adults, int? Youths = null, int? Children = null, int? Infants = null);
public sealed record SearchRequest(IReadOnlyList<ItineraryQuery> Itineraries, PassengerCounts Passengers);

public sealed record Money(string Currency, string Total)
{
    /// <summary>El importe como número, o <c>false</c> si no es un decimal sin signo (el contrato lo exige). La app nunca muestra un importe que no pueda interpretar (auditoría MOVIL #6, H6.4).</summary>
    public bool TryAmount(out decimal amount)
    {
        amount = 0;
        return Total.Length is > 0 and <= 20 && Total.All(c => c is >= '0' and <= '9' or '.') && decimal.TryParse(Total, System.Globalization.NumberStyles.AllowDecimalPoint, System.Globalization.CultureInfo.InvariantCulture, out amount);
    }
}
public sealed record Airline(string? Code, string? Name);
public sealed record FlightEndpoint(string IataCode, DateTimeOffset At, string? Terminal);
public sealed record FlightSegment(string SegmentId, string FlightNumber, FlightEndpoint Departure, FlightEndpoint Arrival, int? LayoverMinutes, string? MarketingCarrier, string? OperatingCarrier, string? Aircraft, int? DurationMinutes, string? Status);
public sealed record FareRules(bool IsRefundable, bool IsChangeable);
public sealed record BaggageAllowance(bool? PersonalItemIncluded = null, int? CarryOnIncluded = null, int? CheckedBaggageIncluded = null);
public sealed record PassengerPrice(string PassengerType, Money Price);
public sealed record CabinPricing(string CabinClass, string FareBrand, int AvailableSeats, FareRules FareRules, BaggageAllowance? BaggageAllowance, IReadOnlyList<PassengerPrice>? PricePerPassengerType, Money? ExtraCheckedBaggagePrice = null);
public sealed record ItineraryOption(string ItineraryId, int TotalDurationMinutes, int StopsCount, IReadOnlyList<FlightSegment> Segments, IReadOnlyList<CabinPricing> PricingOptions);
public sealed record Offer(string OfferId, Airline? Airline, IReadOnlyList<ItineraryOption> Itineraries, Money GrandTotal);
public sealed record SearchResponse(int TotalOffers, IReadOnlyList<Offer> Offers);

public sealed record FlightStatusEndpoint(string IataCode, string? Terminal, string? Gate, DateTimeOffset ScheduledAt, DateTimeOffset? EstimatedAt, DateTimeOffset? ActualAt);
public sealed record FlightStatus(string FlightNumber, DateOnly? Date, string Status, int? DelayMinutes, FlightStatusEndpoint? Departure, FlightStatusEndpoint? Arrival, string? MarketingCarrier = null, string? OperatingCarrier = null, string? Aircraft = null, DateTimeOffset? UpdatedAt = null);

/// <summary>Un campo con error (§2.4): ruta original, pasajero, control de la interfaz y motivo de una lista cerrada.</summary>
public sealed record FieldError(string Path, string Field, string UiField, int? PassengerIndex = null, string? PassengerId = null, int? ItemIndex = null, string? Reason = null, string? Message = null);
public sealed record ErrorEnvelope([property: JsonPropertyName("error")] ErrorBody? Error);
public sealed record ErrorBody(string Code, string Category, string Message, bool Retryable, string? CorrelationId, IReadOnlyList<FieldError>? Fields, [property: JsonConverter(typeof(RetryAfterSecondsConverter))] int? RetryAfterSeconds = null, bool? Warming = null);

/// <summary>
/// `retryAfterSeconds` viene de datos externos (el Retry-After del Gateway): el contrato lo acota a 1..3600, pero un valor fuera de rango, decimal o de otro tipo
/// NUNCA debe hacer perder el error estructurado (auditoría MOVIL #5, H4.4). Se limita a 1..3600; lo que no es un número se descarta (null).
/// </summary>
public sealed class RetryAfterSecondsConverter : JsonConverter<int?>
{
    public const int Min = 1, Max = 3600;
    public override bool HandleNull => true;
    public override int? Read(ref System.Text.Json.Utf8JsonReader reader, Type typeToConvert, System.Text.Json.JsonSerializerOptions options)
    {
        if (reader.TokenType == System.Text.Json.JsonTokenType.Number)
        {
            if (reader.TryGetInt64(out var whole)) return (int)Math.Clamp(whole, Min, Max);
            var real = reader.GetDouble();
            return double.IsNaN(real) ? null : (int)Math.Clamp(Math.Floor(real), Min, Max);
        }
        reader.Skip(); // null, cadena, objeto, arreglo…: se descarta
        return null;
    }
    public override void Write(System.Text.Json.Utf8JsonWriter writer, int? value, System.Text.Json.JsonSerializerOptions options)
    { if (value is { } v) writer.WriteNumberValue(v); else writer.WriteNullValue(); }
}

// E24 (validación de pasajeros con las reglas compartidas): se usa desde M2 (compra). Los DTO están aquí para que la prueba de ejemplos (contracts/mobile/examples) cubra todo el contrato de M1.
public sealed record PassengerContactInput(string? Email = null, string? Phone = null);
public sealed record PassengerInput(string PassengerId, string PassengerType, string BirthDate, string? AssociatedAdultId = null, string? FirstName = null, string? LastName = null, string? DocumentNumber = null,
    string? Nationality = null, string? DocumentExpiryDate = null, string? Gender = null, PassengerContactInput? Contact = null, IReadOnlyList<System.Text.Json.JsonElement>? AssignedSeats = null);
public sealed record ValidatePassengersRequest(IReadOnlyList<PassengerInput> Passengers, PassengerCounts Expected);
public sealed record ValidatePassengersResponse(bool Valid, IReadOnlyList<FieldError> Fields);
