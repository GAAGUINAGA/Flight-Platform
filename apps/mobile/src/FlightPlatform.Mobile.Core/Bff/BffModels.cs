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

public sealed record Money(string Currency, string Total);
public sealed record Airline(string? Code, string? Name);
public sealed record FlightEndpoint(string IataCode, DateTimeOffset At, string? Terminal);
public sealed record FlightSegment(string SegmentId, string FlightNumber, FlightEndpoint Departure, FlightEndpoint Arrival, int? LayoverMinutes, string? MarketingCarrier, string? OperatingCarrier, string? Aircraft, int? DurationMinutes, string? Status);
public sealed record FareRules(bool IsRefundable, bool IsChangeable);
public sealed record BaggageAllowance(bool? PersonalItemIncluded, int? CarryOnIncluded, int? CheckedBaggageIncluded);
public sealed record PassengerPrice(string PassengerType, Money Price);
public sealed record CabinPricing(string CabinClass, string FareBrand, int AvailableSeats, FareRules FareRules, BaggageAllowance? BaggageAllowance, IReadOnlyList<PassengerPrice>? PricePerPassengerType);
public sealed record ItineraryOption(string ItineraryId, int TotalDurationMinutes, int StopsCount, IReadOnlyList<FlightSegment> Segments, IReadOnlyList<CabinPricing> PricingOptions);
public sealed record Offer(string OfferId, Airline? Airline, IReadOnlyList<ItineraryOption> Itineraries, Money GrandTotal);
public sealed record SearchResponse(int TotalOffers, IReadOnlyList<Offer> Offers);

public sealed record FlightStatusEndpoint(string IataCode, string? Terminal, string? Gate, DateTimeOffset ScheduledAt, DateTimeOffset? EstimatedAt, DateTimeOffset? ActualAt);
public sealed record FlightStatus(string FlightNumber, string? Date, string Status, int? DelayMinutes, FlightStatusEndpoint? Departure, FlightStatusEndpoint? Arrival);

/// <summary>Un campo con error (§2.4): ruta original, pasajero, control de la interfaz y motivo de una lista cerrada.</summary>
public sealed record FieldError(string Path, int? PassengerIndex, string? PassengerId, string Field, string UiField, int? ItemIndex, string? Reason, string? Message);
public sealed record ErrorEnvelope([property: JsonPropertyName("error")] ErrorBody? Error);
public sealed record ErrorBody(string Code, string Category, string Message, bool Retryable, int? RetryAfterSeconds, string? CorrelationId, bool? Warming, IReadOnlyList<FieldError>? Fields);
