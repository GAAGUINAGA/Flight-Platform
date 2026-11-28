using System.Diagnostics;
using System.Net;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.Bff;

public static class BffRequestOptions
{
    public static readonly HttpRequestOptionsKey<bool> RequiresAuth = new("gabatair.requires_auth");
    public static readonly HttpRequestOptionsKey<string> CorrelationId = new("gabatair.correlation_id");
}

/// <summary>
/// Añade el token a las rutas autenticadas y, ante un 401, renueva UNA vez y reintenta (un 401 significa que la operación no se procesó, así que
/// reenviarla es seguro incluso con efectos). La renovación va en un solo vuelo en <see cref="SessionManager"/>.
/// </summary>
public sealed class AuthHandler(SessionManager session) : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        if (!request.Options.TryGetValue(BffRequestOptions.RequiresAuth, out var needs) || !needs) return await base.SendAsync(request, ct).ConfigureAwait(false);
        var token = await session.GetAccessTokenAsync(ct).ConfigureAwait(false);
        if (token is null) return Unauthenticated(request);

        // El cuerpo se guarda en memoria para poder reenviarlo tras renovar.
        byte[]? body = request.Content is null ? null : await request.Content.ReadAsByteArrayAsync(ct).ConfigureAwait(false);
        var contentType = request.Content?.Headers.ContentType;
        request.Headers.Authorization = new("Bearer", token);
        var response = await base.SendAsync(request, ct).ConfigureAwait(false);
        if (response.StatusCode != HttpStatusCode.Unauthorized) return response;

        var renewed = await session.RenewAfterUnauthorizedAsync(token, ct).ConfigureAwait(false);
        if (renewed is null) return response;
        response.Dispose();
        using var retry = new HttpRequestMessage(request.Method, request.RequestUri);
        foreach (var header in request.Headers.Where(h => h.Key != "Authorization")) retry.Headers.TryAddWithoutValidation(header.Key, header.Value);
        foreach (var option in request.Options) retry.Options.TryAdd(option.Key, option.Value);
        retry.Headers.Authorization = new("Bearer", renewed);
        if (body is not null) { retry.Content = new ByteArrayContent(body); retry.Content.Headers.ContentType = contentType; }
        return await base.SendAsync(retry, ct).ConfigureAwait(false);
    }

    private static HttpResponseMessage Unauthenticated(HttpRequestMessage request) => new(HttpStatusCode.Unauthorized)
    {
        RequestMessage = request,
        Content = new StringContent("""{"error":{"code":"UNAUTHENTICATED","category":"UNAUTHENTICATED","message":"Inicia sesión para continuar.","retryable":false,"retryAfterSeconds":null,"fields":[]}}""", System.Text.Encoding.UTF8, "application/json")
    };
}

/// <summary>Cabeceras de correlación y dispositivo: un X-Correlation-Id por intención, el identificador (no personal) del dispositivo y <c>traceparent</c> si hay una actividad en curso.</summary>
public sealed class CorrelationHandler(DeviceFingerprint device, AppConfig config) : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var correlation = request.Options.TryGetValue(BffRequestOptions.CorrelationId, out var id) && !string.IsNullOrEmpty(id) ? id : Guid.NewGuid().ToString();
        request.Headers.TryAddWithoutValidation("X-Correlation-Id", correlation);
        request.Headers.TryAddWithoutValidation("X-Device-Fingerprint", device.Value);
        request.Headers.TryAddWithoutValidation("X-App-Version", config.AppVersion);
        request.Headers.TryAddWithoutValidation("Accept", "application/json");
        var activity = Activity.Current;
        if (activity is { IdFormat: ActivityIdFormat.W3C } && activity.Id is { } traceparent) request.Headers.TryAddWithoutValidation("traceparent", traceparent);
        return base.SendAsync(request, ct);
    }
}

/// <summary>Convierte un error del BFF (cuerpo §2.4) en <see cref="BffException"/>. Nunca muestra el cuerpo crudo.</summary>
public sealed class ErrorHandler : DelegatingHandler
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        HttpResponseMessage response;
        try { response = await base.SendAsync(request, ct).ConfigureAwait(false); }
        catch (HttpRequestException ex) { throw BffException.Network(ex); }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested) { throw BffException.Network(ex, timedOut: true); }
        if (response.IsSuccessStatusCode) return response;

        var status = (int)response.StatusCode;
        ErrorBody? body = null;
        try { body = (await System.Net.Http.Json.HttpContentJsonExtensions.ReadFromJsonAsync<ErrorEnvelope>(response.Content, Json, ct).ConfigureAwait(false))?.Error; }
        catch (Exception ex) when (ex is JsonException or NotSupportedException or IOException) { /* cuerpo que no es del BFF (p. ej. un 502 del balanceador) */ }
        response.Dispose();
        if (body is null)
            return status is 502 or 503 or 504
                ? throw new BffException("GATEWAY_UNAVAILABLE", "UNAVAILABLE", "El servicio no está disponible por ahora.", retryable: true, httpStatus: status, warming: true)
                : throw new BffException("UNKNOWN_ERROR", "INTERNAL", "Ocurrió un error inesperado. Inténtalo de nuevo.", retryable: false, httpStatus: status);
        throw new BffException(body.Code, body.Category, body.Message, body.Retryable, body.RetryAfterSeconds, body.Warming ?? false, body.CorrelationId, body.Fields, status);
    }
}
