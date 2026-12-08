using System.Text.RegularExpressions;

namespace FlightPlatform.Mobile.Core.Common;

/// <summary>
/// Validaciones de FORMA locales (D3): obligatorios y formatos básicos, nunca más estrictas que el servidor. Las reglas de negocio de los
/// pasajeros (edad, conjunto, teléfono por país) NO están aquí: las ejecuta el BFF (E24) y, al final, el servidor.
/// </summary>
public static partial class ShapeRules
{
    public const int MinPasswordLength = 8;

    [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")] private static partial Regex EmailRegex();
    [GeneratedRegex(@"^[A-Za-z]{3}$")] private static partial Regex IataRegex();

    public static bool IsEmail(string? value) => value is { Length: <= 254 } text && EmailRegex().IsMatch(text.Trim());
    public static string NormalizeEmail(string value) => value.Trim();
    public static bool IsIata(string? value) => value is not null && IataRegex().IsMatch(value.Trim());
    public static string NormalizeIata(string value) => value.Trim().ToUpperInvariant();
    public static bool IsStrongEnoughPassword(string? value) => value is { Length: >= MinPasswordLength };
}
