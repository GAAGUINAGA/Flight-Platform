namespace FlightPlatform.Mobile.Core.Common;

/// <summary>
/// Configuración de la app, inyectada al compilar desde propiedades de MSBuild NO versionadas (local.build.props o -p:).
/// En la app SOLO pueden ir la URL del BFF, la URL de Supabase y la anon key (pública por diseño): jamás la service_role.
/// </summary>
public sealed record AppConfig(string BffBaseUrl, string SupabaseUrl, string SupabaseAnonKey, string AppVersion)
{
    /// <summary>Esquema propio para los enlaces del correo (PKCE).</summary>
    public const string AuthCallbackUri = "gabatair://auth/callback";

    public bool IsComplete => Uri.TryCreate(BffBaseUrl, UriKind.Absolute, out _) && Uri.TryCreate(SupabaseUrl, UriKind.Absolute, out _) && SupabaseAnonKey.Length > 0;

    /// <summary>Una clave con rol <c>service_role</c> nunca debe estar en la app: se detecta mirando el claim <c>role</c> del JWT.</summary>
    public bool LooksLikeServiceRoleKey => Auth.JwtClaims.TryRead(SupabaseAnonKey, out var claims) && string.Equals(claims.Role, "service_role", StringComparison.OrdinalIgnoreCase);
}
