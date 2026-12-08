namespace FlightPlatform.Mobile.Core.Bff;

// DTOs de M3 (E07, E12–E22). La forma exacta la fija contracts/mobile/mobile-bff-openapi.yaml; la app NUNCA envía importes ni referencias de pago.

/// <summary>Acciones que el servidor ofrece hoy. La app no deduce reglas de negocio: solo ofrece lo que llega aquí.</summary>
public static class BookingActions
{
    public const string Cancel = "CANCEL", CheckIn = "CHECK_IN", ChangeSeats = "CHANGE_SEATS", AddBaggage = "ADD_BAGGAGE", ChangeDate = "CHANGE_DATE", IssueTickets = "ISSUE_TICKETS";
}
public static class BookingStatuses
{
    public const string Cancelled = "CANCELLED", CancellationPending = "CANCELLATION_PENDING", ChangePending = "CHANGE_PENDING", Confirmed = "CONFIRMED", Failed = "FAILED";
}

public sealed record BookingListItem(string BookingId, string Pnr, string Status, Money GrandTotal, IReadOnlyList<string> AvailableActions, string? Origin = null, string? Destination = null, string? DepartureDate = null)
{
    public bool Offers(string action) => AvailableActions.Contains(action);
}
public sealed record BookingListResponse(IReadOnlyList<BookingListItem> Items, string? NextCursor);

public sealed record ExtraBaggage(string ItineraryId, int Quantity);
public sealed record BookingDetailItinerary(string ItineraryId, IReadOnlyList<BookingSegment> Segments, string? CabinClass = null, string? FareBrand = null);
public sealed record BookingDetailPassenger(string PassengerId, string PassengerType, string FirstName, string LastName, string DocumentNumberMasked, IReadOnlyList<SeatAssignment> AssignedSeats, IReadOnlyList<ExtraBaggage> ExtraBaggage);
public sealed record BookingTicket(string TicketId, string PassengerId, string Status, string? ETicketNumber = null);
public sealed record BookingDetail(string BookingId, string Pnr, string Status, Money GrandTotal, DateTimeOffset CreatedAt, IReadOnlyList<BookingDetailItinerary> Itineraries, IReadOnlyList<BookingDetailPassenger> Passengers,
    IReadOnlyList<BookingTicket> Tickets, IReadOnlyList<string> AvailableActions, DateTimeOffset? UpdatedAt = null, string? HoldId = null)
{
    public bool Offers(string action) => AvailableActions.Contains(action);
}

/// <summary><see cref="Barcode"/> es EXACTAMENTE lo que se codifica en el QR: nunca se transforma.</summary>
public sealed record BoardingPass(string PassengerId, string SegmentId, string Seat, string Barcode, string BarcodeType, string? BoardingGroup = null, string? BoardingPosition = null, string? Gate = null);
public sealed record BoardingPassesResponse(IReadOnlyList<BoardingPass> Passes);
public sealed record SegmentFlightStatus(string SegmentId, FlightStatus? FlightStatus = null);
/// <summary><see cref="Passes"/> null = no se pudieron cargar (viene en <c>degraded</c>); vacío = aún no hay pases.</summary>
public sealed record BookingDetailData(BookingDetail Booking, IReadOnlyList<BoardingPass>? Passes, IReadOnlyList<SegmentFlightStatus> Flights);
public sealed record BookingDetailResponse(BookingDetailData Data, IReadOnlyList<DegradedPart> Degraded);

public sealed record NextTrip(BookingListItem Booking, string? SegmentId = null, string? FlightNumber = null, BookingEndpoint? Departure = null, BookingEndpoint? Arrival = null, FlightStatus? FlightStatus = null);
public sealed record HomeData(IReadOnlyList<BookingListItem> Bookings, NextTrip? NextTrip = null);
public sealed record HomeResponse(HomeData Data, IReadOnlyList<DegradedPart> Degraded);

public sealed record BaggageOption(string PassengerId, string ItineraryId, Money Price, int MaxAllowed, int AlreadyPurchased);
public sealed record BaggageOptionsResponse(IReadOnlyList<BaggageOption> Options);
public sealed record AddBaggageRequest(string PassengerId, string ItineraryId, int Quantity);
public sealed record AddBaggageResponse(string Outcome, string PassengerId, string ItineraryId, int? TotalBaggage = null);

public sealed record SeatChange(string PassengerId, string SegmentId, string SeatNumber);
public sealed record ChangeSeatsRequest(IReadOnlyList<SeatChange> Seats);
public sealed record ChangedSeat(string PassengerId, string SegmentId, string SeatNumber, string Status, string? PreviousSeatNumber = null);
public sealed record ChangeSeatsResponse(string BookingId, IReadOnlyList<ChangedSeat> Seats);

public sealed record DateChange(string ItineraryId, string NewDepartureDate);
public sealed record DateChangeQuotesRequest(IReadOnlyList<DateChange> Changes);
public sealed record PriceDifference(string FareDifference, string TaxDifference, string ChangeFee, string TotalToPay)
{
    /// <summary>Hay algo que pagar (el total que dio el servidor es mayor que cero). Lo decide el servidor: la app solo lo lee.</summary>
    public bool HasPayment => decimal.TryParse(TotalToPay, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var v) && v > 0m;
}
public sealed record DateChangeOffer(string ChangeOfferId, DateTimeOffset ExpiresAt, IReadOnlyList<BookingSegment> Segments, PriceDifference PriceDifference);
public sealed record DateChangeQuotesResponse(IReadOnlyList<DateChangeOffer> Offers);
public sealed record ConfirmDateChangeRequest(string ChangeOfferId, bool WithPayment);

public sealed record CancellationQuote(string QuoteId, bool IsRefundable, string RefundAmount, string PenaltyAmount, string Currency, DateTimeOffset ExpiresAt);
public sealed record CancelBookingRequest(string QuoteId, string ReasonCode, string? Reason = null);
public sealed record CancelRefund(string Amount, string PenaltyAmount, string Currency, string Status);
public sealed record CancelBookingResponse(string BookingId, string Pnr, string Status, DateTimeOffset? CancelledAt = null, CancelRefund? Refund = null);

public sealed record CheckInSegment(string SegmentId, string Status, string? Seat = null);
public sealed record CheckInPassenger(string PassengerId, string Status, IReadOnlyList<CheckInSegment> Segments);
public sealed record CheckInResult(string BookingId, string Status, IReadOnlyList<CheckInPassenger> Passengers);
public sealed record CheckInData(CheckInResult CheckIn, IReadOnlyList<BoardingPass>? Passes);
public sealed record CheckInResponse(CheckInData Data, IReadOnlyList<DegradedPart> Degraded);
