using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Una intención de negocio: UNA Idempotency-Key (UUID v4) y el mismo X-Correlation-Id en la retención y en la reserva.</summary>
public sealed record Intent(string Action, string IdempotencyKey, string CorrelationId);

/// <summary>
/// Las intenciones de la compra (§2.9). Se guardan en almacenamiento persistente (preferencias, SIN cifrar) ANTES de enviar, y por eso contienen SOLO:
/// la clave de idempotencia, el identificador de la correlación, el <c>holdId</c>, el <c>sub</c> del dueño y un hash SHA-256 de la petición canónica.
/// **Nunca datos del pasajero** (decisión del humano, auditoría MOVIL #11 H6): nombres, documentos, fechas y contactos viven solo en memoria.
/// Una intención (un hold, unos datos, un dueño) tiene UNA sola clave durante toda su vida; hay clave nueva solo con otro hold, otros datos u otro dueño.
/// Tras un resultado definitivo (éxito o rechazo del negocio) se cierra; tras uno incierto (sin red, plazo, 5xx, «en curso», clave en conflicto) se conserva.
/// </summary>
public sealed class PurchaseIntents(IPreferenceStore store, Func<string>? newId = null)
{
    private const string Prefix = "gabatair.purchase.intent.";
    private readonly Func<string> generate = newId ?? (() => Guid.NewGuid().ToString());

    private sealed record Stored(string Sub, string? HoldId, string RequestHash, string IdempotencyKey, string CorrelationId);

    /// <summary>SHA-256 (hex) de la petición canónica: sirve para reconocer «los mismos datos» sin guardarlos.</summary>
    public static string Hash(string canonicalRequest) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonicalRequest)));

    /// <summary>La intención de <paramref name="action"/> para este dueño, hold y datos: la misma si coinciden, una nueva (ya guardada) si no.</summary>
    public Intent Begin(string action, string canonicalRequest, string sub, string? holdId = null, string? correlationId = null)
    {
        var hash = Hash(canonicalRequest);
        var current = Read(action);
        if (current is not null && current.Sub == sub && current.HoldId == holdId && current.RequestHash == hash) return new Intent(action, current.IdempotencyKey, current.CorrelationId);
        var created = new Stored(sub, holdId, hash, generate(), correlationId ?? generate());
        store.Set(Prefix + action, JsonSerializer.Serialize(created, BffClient.Json)); // ANTES de enviar
        return new Intent(action, created.IdempotencyKey, created.CorrelationId);
    }

    /// <summary>Cierra la intención salvo que el resultado sea incierto.</summary>
    public void Settle(string action, Exception? error = null)
    {
        if (error is not null && IsUncertain(error)) return;
        store.Set(Prefix + action, "");
    }

    public void Clear() { store.Set(Prefix + "hold", ""); store.Set(Prefix + "booking", ""); }

    public bool Has(string action) => Read(action) is not null;

    /// <summary>¿Hay una compra de ESTE hold y dueño cuyo resultado se desconoce? (la intención sigue guardada).</summary>
    public bool HasPending(string action, string sub, string holdId) => Read(action) is { } s && s.Sub == sub && s.HoldId == holdId;

    /// <summary>¿La operación pudo haberse aplicado? Red, plazo, 5xx del servicio, o 409 de la clave (con Retry-After: en curso; sin él: en conflicto, que el servidor ya tiene la clave). Un 503 «despertando» no llegó a enviarse, pero se trata igual (conservar la clave es inocuo).</summary>
    public static bool IsUncertain(Exception error) => error is not BffException ex
        || ex.Category is "UNAVAILABLE" or "INTERNAL"
        || ex.Code == "IDEMPOTENCY_KEY_REUSED";

    private Stored? Read(string action)
    {
        var raw = store.Get(Prefix + action);
        if (string.IsNullOrEmpty(raw)) return null;
        try { return JsonSerializer.Deserialize<Stored>(raw, BffClient.Json); } catch (JsonException) { return null; }
    }
}
