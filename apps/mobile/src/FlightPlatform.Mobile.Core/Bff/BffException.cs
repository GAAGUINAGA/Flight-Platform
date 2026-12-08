namespace FlightPlatform.Mobile.Core.Bff;

/// <summary>Error del BFF (cuerpo §2.4) o de la red. La app decide por <see cref="Category"/> y <see cref="Code"/>, no por el estado HTTP.</summary>
public sealed class BffException(string code, string category, string message, bool retryable, int? retryAfterSeconds = null, bool warming = false, string? correlationId = null, IReadOnlyList<FieldError>? fields = null, int httpStatus = 0, Exception? inner = null)
    : Exception(message, inner)
{
    public string Code { get; } = code;
    public string Category { get; } = category;
    public bool Retryable { get; } = retryable;
    public int? RetryAfterSeconds { get; } = retryAfterSeconds;
    /// <summary>El BFF o el Gateway están despertando (arranque en frío): se muestra una espera, no un error.</summary>
    public bool Warming { get; } = warming;
    public string? CorrelationId { get; } = correlationId;
    public IReadOnlyList<FieldError> Fields { get; } = fields ?? [];
    public int HttpStatus { get; } = httpStatus;

    public bool IsUnauthenticated => Category == "UNAUTHENTICATED";

    /// <summary>Fallo de red o de plazo del propio teléfono (no llegó respuesta del BFF).</summary>
    public static BffException Network(Exception? inner = null, bool timedOut = false) => new(
        timedOut ? "CLIENT_TIMEOUT" : "NETWORK_ERROR", "UNAVAILABLE",
        timedOut ? "El servicio tardó demasiado en responder." : "No pudimos conectarnos. Revisa tu conexión.", retryable: true, inner: inner);
}
