namespace FlightPlatform.Mobile.Core.Bff;

/// <summary>Etapas de la pantalla de espera (§2.8): una espera con explicación, nunca un error.</summary>
public enum LoadStage { Idle, Loading, Skeleton, WakingMessage, Retrying, Failed }

/// <summary>Plazos y esperas de §2.8. Todos reemplazables en las pruebas.</summary>
public sealed record ColdStartOptions
{
    public TimeSpan NormalTimeout { get; init; } = TimeSpan.FromSeconds(25);
    /// <summary>Plazo mientras la app esté en «primer contacto» (hasta que una llamada responda bien).</summary>
    public TimeSpan FirstContactTimeout { get; init; } = TimeSpan.FromSeconds(90);
    public TimeSpan SkeletonAfter { get; init; } = TimeSpan.FromSeconds(1.5);
    public TimeSpan WakingMessageAfter { get; init; } = TimeSpan.FromSeconds(8);
    /// <summary>Tiempo total que el reintento automático espera un arranque en frío antes de mostrar el error.</summary>
    public TimeSpan ColdRetryBudget { get; init; } = TimeSpan.FromSeconds(90);
    public TimeSpan ColdRetryEvery { get; init; } = TimeSpan.FromSeconds(5);
    public int NormalMaxAttempts { get; init; } = 3;
    public TimeSpan NormalBaseDelay { get; init; } = TimeSpan.FromMilliseconds(500);
}

/// <summary>«Primer contacto»: la app asume arranque en frío hasta que el BFF responde bien una vez; vuelve a asumirlo tras 10 min sin éxito.</summary>
public sealed class FirstContactTracker(TimeProvider time)
{
    public static readonly TimeSpan ColdAfter = TimeSpan.FromMinutes(10);
    private long? lastOk;
    public bool IsFirstContact => lastOk is null || time.GetElapsedTime(lastOk.Value) > ColdAfter;
    public void MarkOk() => lastOk = time.GetTimestamp();
}

/// <summary>
/// Ejecuta una LECTURA con la política del diseño (§2.5 y §2.8). Las operaciones con efectos NO pasan por aquí: jamás se reintentan solas.
///  - Normal: hasta 3 intentos con retroceso exponencial desde 500 ms con jitter (ante UNAVAILABLE, red o plazo).
///  - Primer contacto o <c>warming</c>: reintenta cada 5 s (con retroceso suave) hasta 90 s en total y solo entonces falla.
/// Informa las etapas de la pantalla de espera: esqueleto a 1,5 s, mensaje «estamos despertando el servicio» a 8 s.
/// </summary>
public sealed class ReadRunner(TimeProvider time, FirstContactTracker firstContact, ColdStartOptions? options = null, Func<double>? jitter = null)
{
    private readonly ColdStartOptions o = options ?? new ColdStartOptions();
    public ColdStartOptions Options => o;
    private readonly Func<double> random = jitter ?? Random.Shared.NextDouble;

    public async Task<T> RunAsync<T>(Func<CancellationToken, Task<T>> operation, IProgress<LoadStage>? progress = null, CancellationToken ct = default)
    {
        var started = time.GetTimestamp();
        var cold = firstContact.IsFirstContact;
        using var stages = CancellationTokenSource.CreateLinkedTokenSource(ct);
        progress?.Report(LoadStage.Loading);
        var reporter = ReportStagesAsync(progress, stages.Token);
        try
        {
            for (var attempt = 1; ; attempt++)
            {
                BffException failure;
                try
                {
                    using var timeout = new CancellationTokenSource(cold ? o.FirstContactTimeout : o.NormalTimeout, time);
                    using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, timeout.Token);
                    var result = await operation(linked.Token).ConfigureAwait(false);
                    firstContact.MarkOk();
                    return result;
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested) { failure = BffException.Network(timedOut: true); }
                catch (BffException ex) when (ex is { Retryable: true } or { Warming: true }) { failure = ex; }

                // Un Retry-After mayor que la ventana de espera de §2.8 (90 s) no se espera dentro de la pantalla de carga: no reintenta sola y la pantalla muestra el mensaje de espera (MOVIL #6, H6.5).
                if (failure.RetryAfterSeconds is { } requested && TimeSpan.FromSeconds(requested) > o.ColdRetryBudget) throw failure;
                var coldMode = cold || failure.Warming;
                var elapsed = time.GetElapsedTime(started);
                TimeSpan delay;
                if (coldMode)
                {
                    delay = TimeSpan.FromSeconds(Math.Max(o.ColdRetryEvery.TotalSeconds * (1 + Math.Min(attempt - 1, 4) * 0.25), failure.RetryAfterSeconds ?? 0));
                    if (elapsed + delay > o.ColdRetryBudget) throw failure;
                }
                else
                {
                    if (attempt >= o.NormalMaxAttempts) throw failure;
                    delay = TimeSpan.FromMilliseconds(o.NormalBaseDelay.TotalMilliseconds * Math.Pow(2, attempt - 1) * (0.5 + random()));
                    if (failure.RetryAfterSeconds is { } retryAfter) delay = TimeSpan.FromSeconds(Math.Max(delay.TotalSeconds, retryAfter));
                }
                progress?.Report(LoadStage.Retrying);
                await Task.Delay(delay, time, ct).ConfigureAwait(false);
            }
        }
        finally { await stages.CancelAsync().ConfigureAwait(false); try { await reporter.ConfigureAwait(false); } catch (OperationCanceledException) { /* terminó la operación */ } }
    }

    private async Task ReportStagesAsync(IProgress<LoadStage>? progress, CancellationToken stop)
    {
        if (progress is null) return;
        await Task.Delay(o.SkeletonAfter, time, stop).ConfigureAwait(false);
        progress.Report(LoadStage.Skeleton);
        await Task.Delay(o.WakingMessageAfter - o.SkeletonAfter, time, stop).ConfigureAwait(false);
        progress.Report(LoadStage.WakingMessage);
    }
}
