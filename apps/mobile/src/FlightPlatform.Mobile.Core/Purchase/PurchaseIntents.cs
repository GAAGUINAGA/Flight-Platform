using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Una intención de negocio: UNA Idempotency-Key (UUID v4) y el mismo X-Correlation-Id en la retención y en la reserva.</summary>
public sealed record Intent(string Action, string IdempotencyKey, string CorrelationId, string? Probe = null);

/// <summary>
/// Las intenciones de la compra (§2.9). Se guardan en almacenamiento persistente (preferencias, SIN cifrar) ANTES de enviar, y por eso contienen SOLO:
/// la clave de idempotencia, el identificador de la correlación, el <c>holdId</c>, el <c>sub</c> del dueño y un hash SHA-256 de la petición canónica.
/// **Nunca datos del pasajero** (decisión del humano, auditoría MOVIL #11 H6): nombres, documentos, fechas y contactos viven solo en memoria.
/// Una intención (un hold, unos datos, un dueño) tiene UNA sola clave durante toda su vida; hay clave nueva solo con otro hold, otros datos u otro dueño.
/// Tras un resultado definitivo (éxito o rechazo del negocio) se cierra; tras uno incierto (sin red, plazo, 5xx, «en curso», clave en conflicto) se conserva.
/// </summary>
public sealed class PurchaseIntents
{
    private const string Prefix = "gabatair.purchase.intent.";
    private readonly IPreferenceStore store;
    private readonly Func<string> generate;

    public PurchaseIntents(IPreferenceStore store, Func<string>? newId = null)
    {
        this.store = store;
        generate = newId ?? (() => Guid.NewGuid().ToString());
        // Versiones anteriores guardaban una sola ranura sin dueño (y la primera, hasta los datos del pasajero): se borran.
        store.Set(Prefix + "hold", ""); store.Set(Prefix + "booking", "");
    }

    /// <summary>Lo que se ve de una intención sin resolver: nada de datos personales.</summary>
    public sealed record Pending(string HoldId, string IdempotencyKey, string CorrelationId, string RequestHash, string? Probe = null);

    private sealed record Stored(string Sub, string? HoldId, string RequestHash, string IdempotencyKey, string CorrelationId, string? Probe = null);

    /// <summary>SHA-256 (hex) de la petición canónica: sirve para reconocer «los mismos datos» sin guardarlos.</summary>
    public static string Hash(string canonicalRequest) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonicalRequest)));

    // Una ranura por cuenta: así una cuenta tiene COMO MÁXIMO una intención sin resolver y otra cuenta del mismo dispositivo nunca ve ni toca la de la primera.
    private static string Slot(string action, string sub) => $"{Prefix}{action}.{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sub)))[..16]}";

    /// <summary>La intención de <paramref name="action"/> para este dueño, hold y datos: la misma si coinciden, una nueva (ya guardada) si no.</summary>
    public Intent Begin(string action, string canonicalRequest, string sub, string? holdId = null, string? correlationId = null, string? probe = null)
    {
        var hash = Hash(canonicalRequest);
        var current = Read(action, sub);
        if (current is not null && current.Sub == sub && current.HoldId == holdId && current.RequestHash == hash) return new Intent(action, current.IdempotencyKey, current.CorrelationId, current.Probe);
        var created = new Stored(sub, holdId, hash, generate(), correlationId ?? generate(), probe);
        store.Set(Slot(action, sub), JsonSerializer.Serialize(created, BffClient.Json)); // ANTES de enviar
        return new Intent(action, created.IdempotencyKey, created.CorrelationId, created.Probe);
    }

    /// <summary>El dato SIN datos personales que sirve para verificar después si la operación se aplicó (p. ej. las maletas que había antes), o null.</summary>
    public string? ProbeOf(string action, string sub) => Read(action, sub) is { } s && s.Sub == sub ? s.Probe : null;

    /// <summary>Cambia el dato de verificación de una intención guardada (p. ej. «el servidor sigue procesando»).</summary>
    public void SetProbe(string action, string sub, string? probe)
    {
        if (Read(action, sub) is { } s && s.Sub == sub) store.Set(Slot(action, sub), JsonSerializer.Serialize(s with { Probe = probe }, BffClient.Json));
    }

    /// <summary>Cierra la intención salvo que el resultado sea incierto.</summary>
    public void Settle(string action, string sub, Exception? error = null)
    {
        if (error is not null && IsUncertain(error)) return;
        store.Set(Slot(action, sub), "");
    }

    /// <summary>Cierra una intención porque se RESOLVIÓ (E09: aplicada, vencida o liberada).</summary>
    public void Close(string action, string sub) => store.Set(Slot(action, sub), "");

    public bool Has(string action, string sub) => Read(action, sub) is not null;

    /// <summary>¿La intención guardada es de ESTA petición (mismos datos y dueño)? Si no, enviar otra con otra clave podría duplicar el efecto.</summary>
    public bool Matches(string action, string sub, string canonicalRequest) => Read(action, sub) is { } s && s.Sub == sub && s.RequestHash == Hash(canonicalRequest);

    /// <summary>La compra de esta cuenta cuyo resultado se desconoce, si la hay (como máximo una).</summary>
    public Pending? PendingBooking(string sub) => Read("booking", sub) is { HoldId: { } hold } s ? new Pending(hold, s.IdempotencyKey, s.CorrelationId, s.RequestHash, s.Probe) : null;

    /// <summary>¿Hay una compra de ESTE hold y dueño cuyo resultado se desconoce? (la intención sigue guardada).</summary>
    public bool HasPending(string action, string sub, string holdId) => Read(action, sub) is { } s && s.Sub == sub && s.HoldId == holdId;

    /// <summary>¿La operación pudo haberse aplicado? Red, plazo, 5xx del servicio, o 409 de la clave (con Retry-After: en curso; sin él: en conflicto, que el servidor ya tiene la clave). Un 503 «despertando» no llegó a enviarse, pero se trata igual (conservar la clave es inocuo).</summary>
    public static bool IsUncertain(Exception error) => error is not BffException ex
        || ex.Category is "UNAVAILABLE" or "INTERNAL"
        || ex.Code == "IDEMPOTENCY_KEY_REUSED";

    private Stored? Read(string action, string sub)
    {
        var raw = store.Get(Slot(action, sub));
        if (string.IsNullOrEmpty(raw)) return null;
        try { return JsonSerializer.Deserialize<Stored>(raw, BffClient.Json); } catch (JsonException) { return null; }
    }
}
