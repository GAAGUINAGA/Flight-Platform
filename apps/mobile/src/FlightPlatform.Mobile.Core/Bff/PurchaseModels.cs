namespace FlightPlatform.Mobile.Core.Bff;

// DTOs de la compra (M2: E04 y E08–E11). La forma exacta la fija contracts/mobile/mobile-bff-openapi.yaml; la app NUNCA envía importes ni referencias de pago.

public sealed record SeatInfo(string SeatNumber, string Status, IReadOnlyList<string> Characteristics);
public sealed record SeatRow(int RowNumber, IReadOnlyList<SeatInfo> Seats);
public sealed record SeatCabin(string CabinClass, IReadOnlyList<SeatRow> Rows);
public sealed record SeatMap(string SegmentId, IReadOnlyList<SeatCabin> Cabins);
/// <summary>Un tramo del mapa: <see cref="SeatMap"/> es null cuando esa parte no pudo cargarse (viene en <c>degraded</c>); la compra no exige asiento.</summary>
public sealed record SeatMapEntry(string SegmentId, SeatMap? SeatMap = null);
public sealed record SeatMapsData(IReadOnlyList<SeatMapEntry> SeatMaps);
public sealed record DegradedPart(string Part, string Code, bool Retryable);
public sealed record SeatMapsResponse(SeatMapsData Data, IReadOnlyList<DegradedPart> Degraded);

public sealed record SeatAssignment(string SegmentId, string SeatNumber);
public sealed record HoldSelection(string ItineraryId, string CabinClass, string FareBrand);
public sealed record HoldRequest(string OfferId, IReadOnlyList<HoldSelection> Selections, PassengerCounts Passengers, IReadOnlyList<SeatAssignment>? Seats = null);
public sealed record HoldResponse(string HoldId, string Status, DateTimeOffset ExpiresAt, int TtlMinutes, Money LockedPrice);
/// <summary>Estado de la retención (E09). <c>CONSUMED</c> = la compra ya se aplicó.</summary>
public sealed record HoldStatusResponse(string HoldId, string Status, int RemainingSeconds, Money LockedPrice, DateTimeOffset? ExpiresAt = null);
public sealed record ReleaseHoldResponse(string HoldId, bool Released);

public sealed record BookingPassengerInput(string PassengerId, string PassengerType, string FirstName, string LastName, string DocumentType, string DocumentNumber, string Nationality,
    string BirthDate, string Gender, PassengerContactInput Contact, string? AssociatedAdultId = null, string? DocumentExpiryDate = null, IReadOnlyList<SeatAssignment>? AssignedSeats = null);
public sealed record CreateBookingRequest(string HoldId, IReadOnlyList<BookingPassengerInput> Passengers, string? PaymentScenario = null);

public sealed record BookingEndpoint(string IataCode, DateTimeOffset At, string? Terminal = null);
public sealed record BookingSegment(string SegmentId, string FlightNumber, BookingEndpoint Departure, BookingEndpoint Arrival, string? MarketingCarrier = null, string? OperatingCarrier = null);
public sealed record BookingItinerary(IReadOnlyList<BookingSegment> Segments, string? ItineraryId = null);
public sealed record BookingPassenger(string PassengerId, string PassengerType, string FirstName, string LastName, string DocumentNumberMasked);
public sealed record BookingSummary(string BookingId, string Pnr, string Status, Money GrandTotal, DateTimeOffset CreatedAt, string? HoldId = null, IReadOnlyList<BookingItinerary>? Itineraries = null, IReadOnlyList<BookingPassenger>? Passengers = null);
/// <summary><c>COMPLETED</c> = reserva confirmada; <c>PENDING</c> = se está emitiendo (el servidor respondió 202).</summary>
public sealed record BookingResponse(string Outcome, BookingSummary Booking);
