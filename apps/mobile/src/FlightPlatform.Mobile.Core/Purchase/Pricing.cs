using System.Globalization;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Precios que la pantalla muestra a partir de la oferta elegida (el servidor congela el total real al retener). Importes en decimal, nunca float.</summary>
public static class Pricing
{
    public static CabinPricing? OptionFor(ItineraryOption itinerary, FareChoice? choice)
        => choice is null ? null : itinerary.PricingOptions.FirstOrDefault(o => o.CabinClass == choice.CabinClass && o.FareBrand == choice.FareBrand);

    public static string? PriceOfType(CabinPricing option, string passengerType) => option.PricePerPassengerType?.FirstOrDefault(p => p.PassengerType == passengerType)?.Price.Total;

    /// <summary>Total estimado: precio por tipo × cantidad, de todos los tramos. Null si falta algún precio o no se puede interpretar.</summary>
    public static Money? Estimate(Offer offer, IReadOnlyDictionary<string, FareChoice> selections, PassengerCounts counts)
    {
        decimal total = 0;
        (string Type, int Count)[] per = [(PassengerTypes.Adult, counts.Adults), (PassengerTypes.Youth, counts.Youths ?? 0), (PassengerTypes.Child, counts.Children ?? 0), (PassengerTypes.Infant, counts.Infants ?? 0)];
        foreach (var itinerary in offer.Itineraries)
        {
            selections.TryGetValue(itinerary.ItineraryId, out var choice);
            var option = OptionFor(itinerary, choice);
            if (option is null) return null;
            foreach (var (type, count) in per)
            {
                if (count == 0) continue;
                var price = PriceOfType(option, type) ?? (type == PassengerTypes.Infant ? "0.00" : null);
                if (price is null || !TryParse(price, out var amount)) return null;
                total += amount * count;
            }
        }
        return new Money(offer.GrandTotal.Currency, total.ToString("0.00", CultureInfo.InvariantCulture));
    }

    public static bool TryParse(string value, out decimal amount)
    {
        amount = 0;
        return value.Length is > 0 and <= 20 && value.All(c => c is >= '0' and <= '9' or '.') && decimal.TryParse(value, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out amount);
    }

    /// <summary>«USD 120.00», como la web (formatMoney).</summary>
    public static string Format(Money money) => $"{money.Currency} {money.Total}";

    public static string CabinLabel(string cabin) => cabin switch { "ECONOMY" => "Económica", "PREMIUM_ECONOMY" => "Premium Economy", "BUSINESS" => "Ejecutiva", "FIRST" => "Primera", _ => cabin };
}
