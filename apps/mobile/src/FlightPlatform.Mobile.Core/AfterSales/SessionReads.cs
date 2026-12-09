using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.AfterSales;

/// <summary>
/// Lecturas de recursos del USUARIO (reservas, pases) con la época de la sesión: si mientras esperaba la respuesta cerró sesión o entró otra cuenta, la respuesta se DESCARTA
/// (<see cref="StaleOperationException"/>) y nunca se muestra nada de la cuenta anterior. Usa la misma espera por arranque en frío que el resto de las lecturas.
/// </summary>
public sealed class SessionReads(ReadRunner runner, ICurrentUser? user = null)
{
    public ReadRunner Runner => runner;
    public string? Sub => user?.Sub;
    /// <summary>La época de la sesión: toda continuación asíncrona que publique algo del usuario la captura al empezar y la compara antes de publicar.</summary>
    public int Epoch => user?.Epoch ?? 0;
    public bool SignedIn => user is null || user.Sub is not null;

    public async Task<T> RunAsync<T>(Func<CancellationToken, Task<T>> operation, IProgress<LoadStage>? progress = null, CancellationToken ct = default)
    {
        var stamp = user?.Epoch ?? 0;
        using var cts = user is null ? CancellationTokenSource.CreateLinkedTokenSource(ct) : CancellationTokenSource.CreateLinkedTokenSource(ct, user.EpochToken);
        try
        {
            var result = await runner.RunAsync(operation, progress, cts.Token).ConfigureAwait(false);
            if (user is not null && user.Epoch != stamp) throw new StaleOperationException();
            return result;
        }
        catch (Exception) when (user is not null && user.Epoch != stamp) { throw new StaleOperationException(); }
    }
}
