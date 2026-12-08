using System.Text;
using System.Text.Json;

namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>
/// Lectura de los claims de un JWT SIN verificar la firma. Solo para la interfaz (mostrar el nombre, el aviso de correo sin confirmar):
/// el servidor (BFF y Gateway) valida siempre el token. Nunca se decide nada de seguridad con esto.
/// </summary>
public sealed record JwtClaims(string? Subject, string? Role, bool EmailVerified, long? ExpiresAtUnix, string? Name)
{
    public static bool TryRead(string? jwt, out JwtClaims claims)
    {
        claims = new JwtClaims(null, null, false, null, null);
        var parts = jwt?.Split('.');
        if (parts is not { Length: 3 }) return false;
        try
        {
            var payload = parts[1].Replace('-', '+').Replace('_', '/');
            payload = payload.PadRight(payload.Length + (4 - payload.Length % 4) % 4, '=');
            using var doc = JsonDocument.Parse(Convert.FromBase64String(payload));
            var root = doc.RootElement;
            string? Str(string name) => root.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
            long? exp = root.TryGetProperty("exp", out var e) && e.TryGetInt64(out var seconds) ? seconds : null;
            var verified = root.TryGetProperty("email_verified", out var ev) && ev.ValueKind == JsonValueKind.True;
            string? name = null;
            if (root.TryGetProperty("user_metadata", out var meta) && meta.ValueKind == JsonValueKind.Object)
                name = (meta.TryGetProperty("full_name", out var f) && f.ValueKind == JsonValueKind.String ? f.GetString() : null)
                       ?? (meta.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null);
            claims = new JwtClaims(Str("sub"), Str("role"), verified, exp, name);
            return true;
        }
        catch (Exception ex) when (ex is FormatException or JsonException or ArgumentException) { return false; }
    }

    public static string Encode(object payload)
    {
        static string B64(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return $"{B64(Encoding.UTF8.GetBytes("{\"alg\":\"none\"}"))}.{B64(JsonSerializer.SerializeToUtf8Bytes(payload))}.x";
    }
}
