using System.Globalization;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Textos de «Mis viajes» (los de la web: estados y acciones de la reserva, el estado de un vuelo, las horas de cada aeropuerto).</summary>
public static class TripFormat
{
    public static string StatusLabel(string status) => status switch
    {
        "CONFIRMED" => "Confirmada", "TICKET_ISSUING" => "Emitiendo boletos", "PENDING" or "PENDING_PAYMENT" => "Pendiente", "FAILED" => "No se pudo completar",
        "CANCELLED" => "Cancelada", "CHANGE_PENDING" => "Cambio en proceso", "CANCELLATION_PENDING" => "Cancelación en proceso", _ => status
    };

    public static string FlightStatusLabel(string status) => status switch
    {
        "SCHEDULED" => "Programado", "ON_TIME" => "A tiempo", "DELAYED" => "Retrasado", "BOARDING" => "Embarcando", "DEPARTED" => "Despegó", "IN_FLIGHT" => "En vuelo",
        "ARRIVED" or "LANDED" => "Aterrizó", "CANCELLED" => "Cancelado", "DIVERTED" => "Desviado", _ => status
    };

    public static string ActionLabel(string action) => action switch
    {
        BookingActions.CheckIn => "Check-in", BookingActions.ChangeSeats => "Cambiar asientos", BookingActions.AddBaggage => "Agregar equipaje", BookingActions.ChangeDate => "Cambiar fecha",
        BookingActions.Cancel => "Cancelar reserva", BookingActions.IssueTickets => "Emitir boletos", _ => action
    };

    /// <summary>La hora de cada aeropuerto tal como la manda el servidor (con su desfase): «10/01/2027 10:00».</summary>
    public static string Time(DateTimeOffset at) => at.ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture);
    /// <summary>Un INSTANTE (vencimiento de una cotización): se muestra en la hora del teléfono. Las horas de vuelo se muestran con el desfase que trae el servidor (hora del aeropuerto).</summary>
    public static string Moment(DateTimeOffset at) => at.ToLocalTime().ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture);
    public static string Time(DateTimeOffset? at) => at is { } value ? Time(value) : "—";
    public static string Date(string? isoDate) => DateOnly.TryParseExact(isoDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture) : "";
    public static string Route(BookingListItem item) => item.Origin is null || item.Destination is null ? "" : $"{item.Origin} → {item.Destination}";
    public static string SegmentRoute(BookingSegment s) => $"{s.Departure.IataCode} → {s.Arrival.IataCode}";
    public static string Money(Money m) => Pricing.Format(m);
    public static string Amount(string amount, string currency) => Pricing.Format(new Money(currency, amount));

    /// <summary>El aviso de un agregador con partes caídas: lo demás se muestra igual (nunca todo-o-nada).</summary>
    public static string? DegradedNotice(IReadOnlyList<DegradedPart> degraded) => degraded.Count == 0 ? null
        : degraded.Any(d => d.Retryable) ? "Algunos datos no se pudieron cargar. Se muestra lo demás; desliza para actualizar." : "Algunos datos no están disponibles por ahora.";

    /// <summary>El mensaje de un error de lectura listo para mostrar (en español; nunca el cuerpo crudo).</summary>
    public static string ErrorText(BffException ex, ReadRunner runner)
        => ex.IsUnauthenticated ? "Inicia sesión para ver tus viajes."
         : Texts.AsksForLongWait(ex, runner.Options.ColdRetryBudget) ? Texts.WaitBeforeRetrying(ex.RetryAfterSeconds!.Value)
         : ex.Warming ? "El servicio sigue despertando. Intenta de nuevo en unos segundos."
         : ex.Category == "NOT_FOUND" ? "No encontramos esa reserva en tu cuenta."
         : ex.Message;
}
