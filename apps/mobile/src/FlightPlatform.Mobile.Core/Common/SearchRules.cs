namespace FlightPlatform.Mobile.Core.Common;

public enum TripType { RoundTrip, OneWay, MultiCity }

/// <summary>
/// Reglas del buscador (scope: ui, D11), las MISMAS de la web (`platform/web/src/search/search-model.ts`); el BFF las vuelve a aplicar en E03 y es la autoridad.
/// No hay fecha máxima: la web tampoco la tiene. «Hoy» es el de la zona del aeropuerto de origen, no el del teléfono.
/// </summary>
public static class SearchRules
{
    public const int MaxLegs = 6;
    public const int MaxPassengers = 9;
    /// <summary>Zona que usa la web mientras no hay origen elegido (UIO).</summary>
    public const string DefaultZone = "America/Guayaquil";

    public static DateOnly TodayAt(string? zoneId, DateTimeOffset now)
    {
        TimeZoneInfo zone;
        try { zone = TimeZoneInfo.FindSystemTimeZoneById(string.IsNullOrEmpty(zoneId) ? DefaultZone : zoneId); }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException) { zone = TimeZoneInfo.Utc; }
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, zone).DateTime);
    }

    /// <summary>
    /// Cantidad escrita en el recuadro numérico: como en la web (<c>Math.max(0, Math.trunc(Number(value) || 0))</c>), lo que no es número cuenta 0 y los decimales se truncan.
    /// Tope técnico de 99 solo para no desbordar: el error «hasta 9 pasajeros» lo da <see cref="PassengersError"/>.
    /// </summary>
    public static int ParseCount(string? text) =>
        double.TryParse(text, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var number) && !double.IsNaN(number) && !double.IsInfinity(number)
            ? (int)Math.Min(99, Math.Max(0, Math.Truncate(number)))
            : 0;

    /// <summary>Mensaje de error de las cantidades, o null si son válidas (mismas reglas y textos que la web).</summary>
    public static string? PassengersError(int adults, int youths, int children, int infants)
    {
        if (adults < 0 || youths < 0 || children < 0 || infants < 0) return "Revisa la cantidad de pasajeros.";
        if (adults < 1) return "Debe viajar al menos un adulto.";
        if (infants > adults) return "Cada infante debe viajar con un adulto.";
        if (adults + youths + children + infants > MaxPassengers) return $"Puedes buscar hasta {MaxPassengers} pasajeros.";
        return null;
    }
}
