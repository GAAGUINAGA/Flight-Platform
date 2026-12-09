using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Writes;

/// <summary>Se interrumpió el envío ANTES de que llegara al servidor (la cotización venció o la retención ya no existe). Nada se aplicó.</summary>
public sealed class WriteAbortedException() : InvalidOperationException("El envío se canceló antes de llegar al servidor.");

/// <summary>Lo que dice la CONSULTA de estado tras un 409 con Retry-After o una respuesta perdida.</summary>
public enum Finding
{
    /// <summary>El servidor RETIRÓ los pases (<see cref="BoardingPassRetirement"/>): ni «se aplicó» ni «no se realizó».</summary>
    Retired,
    /// <summary>Se aplicó.</summary>
    Applied,
    /// <summary>El servidor aún la procesa (o todavía no se ve aplicada): se sigue esperando.</summary>
    Processing,
    /// <summary>La consulta EXITOSA muestra que no se aplicó (y el servidor no la tiene en curso).</summary>
    NotApplied,
    /// <summary>La retención / el recurso ya no existe: no se aplicó ni se puede aplicar.</summary>
    Gone,
    /// <summary>La consulta falló o no concluye: se queda «sin confirmar».</summary>
    Unknown
}

/// <summary>
/// EL motor de escrituras de la app (decisión del humano, auditoría MOVIL #17). Lo usan la compra (E11) y todas las escrituras de postventa y check-in (E15, E16, E18, E20, E21).
/// Reúne lo que tienen en común y que nunca debe diferir entre ellas:
///  · el envío con la espera «despertando» (un 503 que no llegó al servidor) y la comprobación de «¿sigue siendo válido enviar?» ANTES de CADA intento;
///  · la espera tras un 409 con Retry-After, que CONSULTA el estado entre esperas y nunca reenvía a ciegas.
/// Las invariantes (una escritura sin resolver por reserva y una compra por cuenta, clave única por intención, época de la sesión, persistencia sin PII) las aplican
/// <see cref="Purchase.PurchaseIntents"/> y los servicios que lo usan; el modelo de pruebas las comprueba y demuestra con mutaciones que cada una hace falta.
/// </summary>
public static class WriteEngine
{
    public static readonly TimeSpan WarmingBudget = TimeSpan.FromSeconds(90);
    public static readonly TimeSpan WarmingEvery = TimeSpan.FromSeconds(5);

    /// <summary>Envía una escritura. Solo repite si el BFF dice que estaba «despertando» (no llegó al Gateway); con la misma clave repetirla es inocuo. <paramref name="mustStop"/> se evalúa antes de CADA intento.</summary>
    public static async Task<T> SendAsync<T>(TimeProvider time, Func<Task<T>> operation, CancellationToken ct, Func<bool>? mustStop = null)
    {
        var started = time.GetTimestamp();
        for (;;)
        {
            if (mustStop?.Invoke() == true) throw new WriteAbortedException();
            try { return await operation().ConfigureAwait(false); }
            catch (BffException ex) when (ex.Warming && time.GetElapsedTime(started) + WarmingEvery <= WarmingBudget)
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Max(WarmingEvery.TotalSeconds, ex.RetryAfterSeconds ?? 0)), time, ct).ConfigureAwait(false);
            }
        }
    }

    /// <summary>
    /// 409 con Retry-After («en curso»): espera y CONSULTA el estado, una y otra vez. Nunca reenvía: si la consulta dice «aplicada» o «ya no existe», termina; si dice «procesando», espera más
    /// (hasta <paramref name="attempts"/>); si falla, «desconocido». El llamador decide qué hacer con cada hallazgo.
    /// </summary>
    public static async Task<Finding> WaitAndCheckAsync(TimeProvider time, BffException first, int attempts, int maxWaitSeconds, Func<CancellationToken, Task<Finding>> check, CancellationToken ct)
    {
        var last = first;
        for (var attempt = 0; attempt < attempts; attempt++)
        {
            await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(last.RetryAfterSeconds ?? 1, 1, maxWaitSeconds)), time, ct).ConfigureAwait(false);
            var finding = await check(ct).ConfigureAwait(false);
            if (finding is not (Finding.Processing or Finding.NotApplied)) return finding; // «no se aplicó todavía» tras un 409 en curso = el servidor sigue con ella
        }
        return Finding.Processing;
    }
}
