using System.Globalization;

namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Fechas escritas como AAAA-MM-DD (la web usa un selector de fecha; en el teléfono se escribe con teclado numérico y los guiones se ponen solos).</summary>
public static class DateInput
{
    /// <summary>Solo dígitos (máx. 8), con los guiones donde van: «19900520» → «1990-05-20».</summary>
    public static string Format(string? typed)
    {
        var digits = new string((typed ?? "").Where(char.IsAsciiDigit).Take(8).ToArray());
        return digits.Length <= 4 ? digits : digits.Length <= 6 ? $"{digits[..4]}-{digits[4..]}" : $"{digits[..4]}-{digits[4..6]}-{digits[6..]}";
    }

    public static bool TryParse(string? value, out DateOnly date) => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);
}
