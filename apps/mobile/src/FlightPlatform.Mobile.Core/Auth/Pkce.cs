using System.Security.Cryptography;
using System.Text;

namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>PKCE (RFC 7636, S256) para los enlaces del correo con el esquema propio gabatair://. El verifier solo vive en el almacenamiento seguro.</summary>
public static class Pkce
{
    public static string NewVerifier()
    {
        // 32 bytes aleatorios → 43 caracteres base64url (el mínimo del RFC).
        return Base64Url(RandomNumberGenerator.GetBytes(32));
    }

    public static string ChallengeFor(string verifier) => Base64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

    public static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
