using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Una intención de negocio: UNA Idempotency-Key (UUID v4) por intento, y el mismo X-Correlation-Id en la retención y en la reserva.</summary>
public sealed record Intent(string Action, string Signature, string IdempotencyKey, string CorrelationId);

/// <summary>
/// Las intenciones de la compra (§2.9). La clave se guarda en almacenamiento persistente ANTES de enviar y se reutiliza en cada reintento de ESE intento (mismos datos):
/// si la app se cierra a mitad de una compra, el reintento no duplica. Una acción nueva, o la misma con otros datos (otra firma), usa una clave nueva.
/// Tras un resultado definitivo (éxito o rechazo del negocio) la intención se cierra; tras uno incierto (sin red, plazo, 5xx, «en curso») se conserva.
/// </summary>
public sealed class PurchaseIntents(IPreferenceStore store, Func<string>? newId = null)
{
    private const string Prefix = "gabatair.purchase.intent.";
    private readonly Func<string> generate = newId ?? (() => Guid.NewGuid().ToString());

    private sealed record Stored(string Signature, string IdempotencyKey, string CorrelationId);

    /// <summary>La intención de <paramref name="action"/> para estos datos: la misma si la firma coincide, una nueva (ya guardada) si no.</summary>
    public Intent Begin(string action, string signature, string? correlationId = null)
    {
        var current = Read(action);
        if (current is not null && current.Signature == signature) return new Intent(action, signature, current.IdempotencyKey, current.CorrelationId);
        var created = new Stored(signature, generate(), correlationId ?? generate());
        store.Set(Prefix + action, JsonSerializer.Serialize(created, BffClient.Json)); // ANTES de enviar
        return new Intent(action, signature, created.IdempotencyKey, created.CorrelationId);
    }

    /// <summary>Cierra la intención salvo que el resultado sea incierto.</summary>
    public void Settle(string action, Exception? error = null)
    {
        if (error is not null && IsUncertain(error)) return;
        store.Set(Prefix + action, "");
    }

    public void Clear() { store.Set(Prefix + "hold", ""); store.Set(Prefix + "booking", ""); }

    public bool Has(string action) => Read(action) is not null;

    /// <summary>¿La operación pudo haberse aplicado? Red, plazo, 5xx del servicio, o «ya se está procesando» (409 con Retry-After). Un 503 «despertando» no llegó a enviarse, pero se trata igual (conservar la clave es inocuo).</summary>
    public static bool IsUncertain(Exception error) => error is not BffException ex
        || ex.Category is "UNAVAILABLE" or "INTERNAL"
        || (ex.Code == "IDEMPOTENCY_KEY_REUSED" && ex.RetryAfterSeconds is not null);

    private Stored? Read(string action)
    {
        var raw = store.Get(Prefix + action);
        if (string.IsNullOrEmpty(raw)) return null;
        try { return JsonSerializer.Deserialize<Stored>(raw, BffClient.Json); } catch (JsonException) { return null; }
    }
}
