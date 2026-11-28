using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>
/// Cliente fino de Supabase Auth (GoTrue) sobre HttpClient (D15). La autenticación va DIRECTO de la app a Supabase, sin pasar por el BFF.
/// Solo lleva la anon key (cabecera <c>apikey</c>); el access token se envía solo en el cierre de sesión.
/// </summary>
public sealed class SupabaseAuthClient(HttpClient http, AppConfig config, TimeProvider time)
{
    private Uri Url(string path) => new($"{config.SupabaseUrl.TrimEnd('/')}/auth/v1/{path}");

    private HttpRequestMessage Request(HttpMethod method, string path, object? body, string? bearer = null)
    {
        var request = new HttpRequestMessage(method, Url(path));
        request.Headers.Add("apikey", config.SupabaseAnonKey);
        if (bearer is not null) request.Headers.Authorization = new("Bearer", bearer);
        if (body is not null) request.Content = JsonContent.Create(body);
        return request;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        try { return await http.SendAsync(request, ct).ConfigureAwait(false); }
        catch (HttpRequestException ex) { throw new AuthException(AuthFailure.Network, "No pudimos conectarnos. Revisa tu conexión e inténtalo de nuevo.", ex); }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested) { throw new AuthException(AuthFailure.Network, "La conexión tardó demasiado. Inténtalo de nuevo.", ex); }
    }

    public async Task<Session> SignInWithPasswordAsync(string email, string password, CancellationToken ct = default)
        => await TokenAsync("password", new { email, password }, ct).ConfigureAwait(false);

    /// <summary>Renueva con el refresh token. 400/401 con <c>invalid_grant</c> = la sesión ya no sirve (AuthFailure.InvalidGrant).</summary>
    public async Task<Session> RefreshAsync(string refreshToken, CancellationToken ct = default)
        => await TokenAsync("refresh_token", new { refresh_token = refreshToken }, ct).ConfigureAwait(false);

    /// <summary>Canje del código del correo (PKCE): <c>grant_type=pkce</c>.</summary>
    public async Task<Session> ExchangeCodeAsync(string authCode, string codeVerifier, CancellationToken ct = default)
        => await TokenAsync("pkce", new { auth_code = authCode, code_verifier = codeVerifier }, ct).ConfigureAwait(false);

    private async Task<Session> TokenAsync(string grantType, object body, CancellationToken ct)
    {
        using var response = await SendAsync(Request(HttpMethod.Post, $"token?grant_type={grantType}", body), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw await FailureAsync(response, grantType, ct).ConfigureAwait(false);
        return await ReadSessionAsync(response, ct).ConfigureAwait(false) ?? throw new AuthException(AuthFailure.Other, "No pudimos iniciar la sesión.");
    }

    /// <summary>Registro. Devuelve la sesión solo si el proyecto no exige confirmar el correo (si lo exige, devuelve null y el usuario debe verificarlo).</summary>
    public async Task<Session?> SignUpAsync(string email, string password, string codeChallenge, CancellationToken ct = default)
    {
        var path = $"signup?redirect_to={Uri.EscapeDataString(AppConfig.AuthCallbackUri)}";
        using var response = await SendAsync(Request(HttpMethod.Post, path, new { email, password, code_challenge = codeChallenge, code_challenge_method = "s256" }), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw await FailureAsync(response, "signup", ct).ConfigureAwait(false);
        return await ReadSessionAsync(response, ct).ConfigureAwait(false);
    }

    public async Task RecoverAsync(string email, string codeChallenge, CancellationToken ct = default)
    {
        var path = $"recover?redirect_to={Uri.EscapeDataString(AppConfig.AuthCallbackUri)}";
        using var response = await SendAsync(Request(HttpMethod.Post, path, new { email, code_challenge = codeChallenge, code_challenge_method = "s256" }), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw await FailureAsync(response, "recover", ct).ConfigureAwait(false);
    }

    public async Task ResendVerificationAsync(string email, CancellationToken ct = default)
    {
        var path = $"resend?redirect_to={Uri.EscapeDataString(AppConfig.AuthCallbackUri)}";
        using var response = await SendAsync(Request(HttpMethod.Post, path, new { type = "signup", email }), ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw await FailureAsync(response, "resend", ct).ConfigureAwait(false);
    }

    /// <summary>Cierre local (<c>scope=local</c>: no cierra las sesiones de la web). Un fallo de red no impide cerrar la sesión en el teléfono.</summary>
    public async Task SignOutAsync(string accessToken, CancellationToken ct = default)
    {
        try
        {
            using var response = await SendAsync(Request(HttpMethod.Post, "logout?scope=local", null, accessToken), ct).ConfigureAwait(false);
            _ = response.StatusCode;
        }
        catch (AuthException) { /* sin red: el teléfono igual olvida la sesión */ }
    }

    private async Task<Session?> ReadSessionAsync(HttpResponseMessage response, CancellationToken ct)
    {
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
        var root = doc.RootElement;
        if (!root.TryGetProperty("access_token", out var access) || !root.TryGetProperty("refresh_token", out var refresh)) return null;
        long expires = root.TryGetProperty("expires_at", out var at) && at.TryGetInt64(out var absolute)
            ? absolute
            : time.GetUtcNow().ToUnixTimeSeconds() + (root.TryGetProperty("expires_in", out var ein) && ein.TryGetInt64(out var seconds) ? seconds : 3600);
        return new Session(access.GetString()!, refresh.GetString()!, expires);
    }

    /// <summary>Traduce el error de GoTrue a un mensaje en español sin repetir valores del usuario.</summary>
    private static async Task<AuthException> FailureAsync(HttpResponseMessage response, string operation, CancellationToken ct)
    {
        string text = string.Empty;
        try { text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false); } catch (Exception ex) when (ex is IOException or HttpRequestException) { /* sin cuerpo */ }
        string code = string.Empty, description = string.Empty;
        try
        {
            using var doc = JsonDocument.Parse(text);
            var root = doc.RootElement;
            code = (root.TryGetProperty("error_code", out var c) ? c.GetString() : null) ?? (root.TryGetProperty("error", out var e) ? e.GetString() : null) ?? string.Empty;
            description = (root.TryGetProperty("error_description", out var d) ? d.GetString() : null) ?? (root.TryGetProperty("msg", out var m) ? m.GetString() : null) ?? string.Empty;
        }
        catch (JsonException) { /* cuerpo no JSON */ }

        if (response.StatusCode == HttpStatusCode.TooManyRequests || code.Contains("rate_limit", StringComparison.OrdinalIgnoreCase))
            return new(AuthFailure.RateLimited, "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.");
        if (code == "email_not_confirmed" || description.Contains("not confirmed", StringComparison.OrdinalIgnoreCase))
            return new(AuthFailure.EmailNotConfirmed, "Confirma tu correo electrónico para continuar. Revisa tu bandeja de entrada.");
        if (code is "user_already_exists" or "email_exists")
            return new(AuthFailure.UserExists, "Ese correo ya tiene una cuenta. Inicia sesión o recupera tu contraseña.");
        if (code == "weak_password")
            return new(AuthFailure.WeakPassword, "La contraseña es muy débil. Usa al menos 8 caracteres.");
        if (operation is "refresh_token" or "pkce" && (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden || code is "invalid_grant" or "refresh_token_not_found" or "refresh_token_already_used" or "flow_state_not_found" or "flow_state_expired"))
            return new(AuthFailure.InvalidGrant, "Tu sesión venció. Inicia sesión de nuevo.");
        if (operation == "password" && (code is "invalid_credentials" or "invalid_grant" || description.Contains("Invalid login", StringComparison.OrdinalIgnoreCase)))
            return new(AuthFailure.InvalidCredentials, "Correo o contraseña incorrectos.");
        if ((int)response.StatusCode >= 500) return new(AuthFailure.Network, "El servicio de acceso no está disponible por ahora. Inténtalo en unos minutos.");
        return new(AuthFailure.Other, "No pudimos completar la operación. Revisa los datos e inténtalo de nuevo.");
    }
}
