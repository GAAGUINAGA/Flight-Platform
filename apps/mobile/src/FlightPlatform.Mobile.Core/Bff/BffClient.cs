using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace FlightPlatform.Mobile.Core.Bff;

public interface IBffClient
{
    Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default);
    Task<PublicConfig> GetConfigAsync(CancellationToken ct = default);
    Task<AirportsResponse> AirportsAsync(CancellationToken ct = default);
    Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default);
    Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default);
    Task<MeResponse> MeAsync(CancellationToken ct = default);
    Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest request, CancellationToken ct = default);
    Task<SeatMapsResponse> SeatMapsAsync(string offerId, IReadOnlyList<string> segmentIds, CancellationToken ct = default);
    /// <summary>Operaciones con efectos: UNA sola petición, con la Idempotency-Key del intento. Nunca pasan por <see cref="ReadRunner"/>.</summary>
    Task<HoldResponse> CreateHoldAsync(HoldRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default);
    Task<HoldStatusResponse> GetHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default);
    Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default);
    Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default);
}

/// <summary>Mis reservas y postventa (M3). Aparte de <see cref="IBffClient"/> para que ese contrato no crezca con cada fase.</summary>
public interface IAfterSalesClient
{
    // Las lecturas pasan por ReadRunner; las escrituras llevan la Idempotency-Key del intento y nunca se reintentan solas.
    Task<HomeResponse> HomeAsync(CancellationToken ct = default);
    Task<BookingListResponse> ListBookingsAsync(string scope, string? pnr = null, string? cursor = null, int? limit = null, CancellationToken ct = default);
    Task<BookingDetailResponse> BookingDetailAsync(string bookingId, CancellationToken ct = default);
    Task<BaggageOptionsResponse> BaggageOptionsAsync(string bookingId, CancellationToken ct = default);
    Task<AddBaggageResponse> AddBaggageAsync(string bookingId, AddBaggageRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default);
    Task<ChangeSeatsResponse> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default);
    Task<DateChangeQuotesResponse> QuoteDateChangeAsync(string bookingId, DateChangeQuotesRequest request, CancellationToken ct = default);
    Task<BookingResponse> ConfirmDateChangeAsync(string bookingId, ConfirmDateChangeRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default);
    Task<CancellationQuote> CancellationQuoteAsync(string bookingId, CancellationToken ct = default);
    Task<CancelBookingResponse> CancelBookingAsync(string bookingId, CancelBookingRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default);
    Task<CheckInResponse> CheckInAsync(string bookingId, string idempotencyKey, string? correlationId = null, CancellationToken ct = default);
    Task<BoardingPassesResponse> BoardingPassesAsync(string bookingId, CancellationToken ct = default);
}

/// <summary>
/// Cliente tipado del BFF (/mobile/v1). Cada método hace UNA petición; los reintentos de lecturas y la espera por arranque en frío viven en
/// <see cref="ReadRunner"/> (las operaciones con efectos, que llegan en M2, nunca se reintentan solas). Las cabeceras, el token y los errores los
/// ponen los handlers (<see cref="CorrelationHandler"/>, <see cref="AuthHandler"/>, <see cref="ErrorHandler"/>).
/// </summary>
public sealed class BffClient(HttpClient http) : IBffClient, IAfterSalesClient
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    private static HttpRequestMessage Get(string path, bool auth = false, string? correlationId = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, path);
        Mark(request, auth, correlationId);
        return request;
    }

    private static void Mark(HttpRequestMessage request, bool auth, string? correlationId)
    {
        if (auth) request.Options.Set(BffRequestOptions.RequiresAuth, true);
        if (correlationId is not null) request.Options.Set(BffRequestOptions.CorrelationId, correlationId);
    }

    private async Task<T> ReadAsync<T>(HttpRequestMessage request, CancellationToken ct)
    {
        using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
        // Un cuerpo que los DTO no pueden leer (un campo con otro tipo, una fecha que no se interpreta) es un error de la app con su mensaje, nunca una excepción sin controlar (MOVIL #6, H6.1/H6.2).
        try
        {
            return await response.Content.ReadFromJsonAsync<T>(Json, ct).ConfigureAwait(false)
                   ?? throw new BffException("INVALID_RESPONSE", "INTERNAL", "Ocurrió un error inesperado. Inténtalo de nuevo.", retryable: false);
        }
        catch (Exception ex) when (ex is System.Text.Json.JsonException or NotSupportedException)
        {
            throw new BffException("INVALID_RESPONSE", "INTERNAL", "Ocurrió un error inesperado. Inténtalo de nuevo.", retryable: false, inner: ex);
        }
    }

    public Task<HealthResponse> HealthAsync(bool deep, CancellationToken ct = default) => ReadAsync<HealthResponse>(Get(deep ? "mobile/v1/health?deep=1" : "mobile/v1/health"), ct);
    public Task<PublicConfig> GetConfigAsync(CancellationToken ct = default) => ReadAsync<PublicConfig>(Get("mobile/v1/config"), ct);
    public Task<AirportsResponse> AirportsAsync(CancellationToken ct = default) => ReadAsync<AirportsResponse>(Get("mobile/v1/airports"), ct);
    public Task<MeResponse> MeAsync(CancellationToken ct = default) => ReadAsync<MeResponse>(Get("mobile/v1/me", auth: true), ct);

    public Task<FlightStatus> FlightStatusAsync(string flightNumber, DateOnly date, CancellationToken ct = default)
        => ReadAsync<FlightStatus>(Get($"mobile/v1/flights/{Uri.EscapeDataString(flightNumber)}/status?date={date:yyyy-MM-dd}"), ct);

    /// <summary>La búsqueda es un POST de SOLO LECTURA: se puede reintentar. La app nunca envía precios.</summary>
    public Task<SearchResponse> SearchAsync(SearchRequest request, string? correlationId = null, CancellationToken ct = default)
    {
        var message = new HttpRequestMessage(HttpMethod.Post, "mobile/v1/flights/search") { Content = JsonContent.Create(request, options: Json) };
        Mark(message, auth: false, correlationId);
        return ReadAsync<SearchResponse>(message, ct);
    }

    public Task<ValidatePassengersResponse> ValidatePassengersAsync(ValidatePassengersRequest request, CancellationToken ct = default)
    {
        var message = new HttpRequestMessage(HttpMethod.Post, "mobile/v1/passengers/validate") { Content = JsonContent.Create(request, options: Json) };
        Mark(message, auth: true, null); // el contrato lo declara con bearerAuth (hallazgo M2: salía sin token y el BFF respondía 401)
        return ReadAsync<ValidatePassengersResponse>(message, ct);
    }

    public Task<SeatMapsResponse> SeatMapsAsync(string offerId, IReadOnlyList<string> segmentIds, CancellationToken ct = default)
        => ReadAsync<SeatMapsResponse>(Get($"mobile/v1/offers/{Uri.EscapeDataString(offerId)}/seatmaps?segmentIds={Uri.EscapeDataString(string.Join(',', segmentIds))}"), ct);

    private static HttpRequestMessage Effect(HttpMethod method, string path, object? body, string? idempotencyKey, string? correlationId)
    {
        var request = new HttpRequestMessage(method, path);
        if (body is not null) request.Content = JsonContent.Create(body, body.GetType(), options: Json);
        if (idempotencyKey is not null) request.Headers.TryAddWithoutValidation("Idempotency-Key", idempotencyKey);
        Mark(request, auth: true, correlationId);
        return request;
    }

    public Task<HoldResponse> CreateHoldAsync(HoldRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<HoldResponse>(Effect(HttpMethod.Post, "mobile/v1/holds", request, idempotencyKey, correlationId), ct);
    public Task<HoldStatusResponse> GetHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<HoldStatusResponse>(Effect(HttpMethod.Get, $"mobile/v1/holds/{Uri.EscapeDataString(holdId)}", null, null, correlationId), ct);
    public Task<ReleaseHoldResponse> ReleaseHoldAsync(string holdId, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<ReleaseHoldResponse>(Effect(HttpMethod.Delete, $"mobile/v1/holds/{Uri.EscapeDataString(holdId)}", null, null, correlationId), ct);
    public Task<BookingResponse> CreateBookingAsync(CreateBookingRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<BookingResponse>(Effect(HttpMethod.Post, "mobile/v1/bookings", request, idempotencyKey, correlationId), ct);

    private static string Booking(string bookingId, string tail = "") => $"mobile/v1/bookings/{Uri.EscapeDataString(bookingId)}{tail}";
    public Task<HomeResponse> HomeAsync(CancellationToken ct = default) => ReadAsync<HomeResponse>(Get("mobile/v1/home", auth: true), ct);
    public Task<BookingListResponse> ListBookingsAsync(string scope, string? pnr = null, string? cursor = null, int? limit = null, CancellationToken ct = default)
    {
        var query = new List<string> { $"scope={Uri.EscapeDataString(scope)}" };
        if (!string.IsNullOrEmpty(pnr)) query.Add($"pnr={Uri.EscapeDataString(pnr)}");
        if (!string.IsNullOrEmpty(cursor)) query.Add($"cursor={Uri.EscapeDataString(cursor)}");
        if (limit is { } l) query.Add($"limit={l}");
        return ReadAsync<BookingListResponse>(Get($"mobile/v1/bookings?{string.Join('&', query)}", auth: true), ct);
    }
    public Task<BookingDetailResponse> BookingDetailAsync(string bookingId, CancellationToken ct = default) => ReadAsync<BookingDetailResponse>(Get(Booking(bookingId), auth: true), ct);
    public Task<BaggageOptionsResponse> BaggageOptionsAsync(string bookingId, CancellationToken ct = default) => ReadAsync<BaggageOptionsResponse>(Get(Booking(bookingId, "/baggage-options"), auth: true), ct);
    public Task<AddBaggageResponse> AddBaggageAsync(string bookingId, AddBaggageRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<AddBaggageResponse>(Effect(HttpMethod.Post, Booking(bookingId, "/baggage"), request, idempotencyKey, correlationId), ct);
    public Task<ChangeSeatsResponse> ChangeSeatsAsync(string bookingId, ChangeSeatsRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<ChangeSeatsResponse>(Effect(HttpMethod.Put, Booking(bookingId, "/seats"), request, idempotencyKey, correlationId), ct);
    public Task<DateChangeQuotesResponse> QuoteDateChangeAsync(string bookingId, DateChangeQuotesRequest request, CancellationToken ct = default)
        => ReadAsync<DateChangeQuotesResponse>(Effect(HttpMethod.Post, Booking(bookingId, "/date-change/quotes"), request, null, null), ct);
    public Task<BookingResponse> ConfirmDateChangeAsync(string bookingId, ConfirmDateChangeRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<BookingResponse>(Effect(HttpMethod.Post, Booking(bookingId, "/date-change"), request, idempotencyKey, correlationId), ct);
    public Task<CancellationQuote> CancellationQuoteAsync(string bookingId, CancellationToken ct = default) => ReadAsync<CancellationQuote>(Get(Booking(bookingId, "/cancellation-quote"), auth: true), ct);
    public Task<CancelBookingResponse> CancelBookingAsync(string bookingId, CancelBookingRequest request, string idempotencyKey, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<CancelBookingResponse>(Effect(HttpMethod.Post, Booking(bookingId, "/cancel"), request, idempotencyKey, correlationId), ct);
    public Task<CheckInResponse> CheckInAsync(string bookingId, string idempotencyKey, string? correlationId = null, CancellationToken ct = default)
        => ReadAsync<CheckInResponse>(Effect(HttpMethod.Post, Booking(bookingId, "/check-in"), new Dictionary<string, string>(), idempotencyKey, correlationId), ct);
    public Task<BoardingPassesResponse> BoardingPassesAsync(string bookingId, CancellationToken ct = default) => ReadAsync<BoardingPassesResponse>(Get(Booking(bookingId, "/boarding-passes"), auth: true), ct);
}
