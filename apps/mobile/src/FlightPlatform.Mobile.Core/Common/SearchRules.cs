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
