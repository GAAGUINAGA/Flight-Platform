using System.Text.Json.Serialization;

namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>Sesión de Supabase. Se guarda cifrada (Keystore); el access token dura poco y el refresh token se rota en cada renovación.</summary>
public sealed record Session(
    [property: JsonPropertyName("access_token")] string AccessToken,
    [property: JsonPropertyName("refresh_token")] string RefreshToken,
    [property: JsonPropertyName("expires_at")] long ExpiresAtUnix)
{
    public JwtClaims Claims => JwtClaims.TryRead(AccessToken, out var claims) ? claims : new JwtClaims(null, null, false, null, null);
}

public enum AuthFailure { InvalidCredentials, EmailNotConfirmed, WeakPassword, SamePassword, LinkExpired, UserExists, InvalidGrant, RateLimited, Network, Other }

/// <summary>Error de autenticación con mensaje en español para el usuario. Nunca contiene la contraseña ni los tokens.</summary>
public sealed class AuthException(AuthFailure failure, string message, Exception? inner = null) : Exception(message, inner)
{
    public AuthFailure Failure { get; } = failure;
}

/// <summary>Almacenamiento cifrado (SecureStorage / Android Keystore en la app; en memoria en las pruebas).</summary>
public interface ISecureStore
{
    Task<string?> GetAsync(string key);
    Task SetAsync(string key, string value);
    void Remove(string key);
}

/// <summary>Preferencias NO secretas (identificador del dispositivo).</summary>
public interface IPreferenceStore
{
    string? Get(string key);
    void Set(string key, string value);
}

/// <summary>Resultado de procesar el enlace del correo (<see cref="SessionManager.HandleCallbackAsync"/>).</summary>
public enum CallbackOutcome { Ignored, SignedIn, PasswordRecovery }
