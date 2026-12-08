using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Purchase;

public enum ProblemAction { None, Retry, ChooseSeats, FixPassengers, Search, SignIn }

/// <summary>Un problema de la compra listo para mostrar: el texto (en español, el del servidor) y lo que el usuario puede hacer. Nunca el cuerpo crudo ni el estado HTTP.</summary>
public sealed record PurchaseProblem(string Message, ProblemAction Action, string? Detail = null)
{
    public static readonly HashSet<string> SeatCodes = ["SEAT_TAKEN", "SEAT_CABIN_MISMATCH", "INFANT_SEAT_NOT_ALLOWED"];
    public static readonly HashSet<string> PassengerCodes = ["VALIDATION_FAILED", "DOCUMENT_EXPIRED", "PASSPORT_REQUIRED_INTERNATIONAL", "INFANT_WITHOUT_ADULT", "PASSENGER_COUNT_MISMATCH"];
    public static readonly HashSet<string> LostSelectionCodes = ["HOLD_EXPIRED", "OFFER_NO_LONGER_AVAILABLE", "QUOTE_EXPIRED"];

    public static PurchaseProblem From(BffException ex)
    {
        if (ex.IsUnauthenticated) return new("Inicia sesión para continuar.", ProblemAction.SignIn);
        if (ex.Warming) return new("El servicio sigue despertando. Inténtalo de nuevo en unos segundos.", ProblemAction.Retry);
        if (LostSelectionCodes.Contains(ex.Code) || ex.Category == "GONE") return new(ex.Message, ProblemAction.Search);
        if (SeatCodes.Contains(ex.Code)) return new(ex.Message, ProblemAction.ChooseSeats);
        if (PassengerCodes.Contains(ex.Code) || ex.Fields.Count > 0) return new(ex.Message, ProblemAction.FixPassengers);
        if (ex.Code == "IDEMPOTENCY_KEY_REUSED" && ex.RetryAfterSeconds is null) return new("No pudimos procesar la compra por un error de la aplicación. No se hizo ningún cobro. Inténtalo de nuevo.", ProblemAction.None, ex.CorrelationId);
        return new(ex.Message, ex.Retryable ? ProblemAction.Retry : ProblemAction.None, ex.CorrelationId);
    }
}
