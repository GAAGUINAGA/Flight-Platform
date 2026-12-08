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
}

/// <summary>
/// Cliente tipado del BFF (/mobile/v1). Cada método hace UNA petición; los reintentos de lecturas y la espera por arranque en frío viven en
/// <see cref="ReadRunner"/> (las operaciones con efectos, que llegan en M2, nunca se reintentan solas). Las cabeceras, el token y los errores los
/// ponen los handlers (<see cref="CorrelationHandler"/>, <see cref="AuthHandler"/>, <see cref="ErrorHandler"/>).
/// </summary>
public sealed class BffClient(HttpClient http) : IBffClient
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
}
