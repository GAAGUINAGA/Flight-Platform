using CommunityToolkit.Mvvm.ComponentModel;
using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Una pantalla que carga datos del usuario: etapas de espera (§2.8), error con «Reintentar» y descarte de lo que llega de otra sesión.</summary>
public abstract partial class Loadable(SessionReads reads) : ObservableObject
{
    protected SessionReads Reads => reads;
    [ObservableProperty] private LoadStage stage = LoadStage.Idle;
    [ObservableProperty] private string? errorMessage;
    [ObservableProperty] private bool canRetry;
    /// <summary>La cuenta no tiene sesión: la pantalla ofrece iniciar sesión en lugar de datos.</summary>
    [ObservableProperty] private bool needsLogin;
    [ObservableProperty] private string? notice;
    /// <summary>La reserva pedida no existe en esta cuenta (404: indistinguible de una ajena).</summary>
    [ObservableProperty] private bool notFound;
    /// <summary>El error del servidor de la última carga fallida (para decidir por su código, p. ej. un pase retirado).</summary>
    protected BffException? LastError { get; private set; }

    public bool IsLoading => Stage is LoadStage.Loading or LoadStage.Skeleton or LoadStage.WakingMessage or LoadStage.Retrying;
    public bool ShowSkeleton => Stage is LoadStage.Skeleton or LoadStage.WakingMessage or LoadStage.Retrying;
    public bool ShowWakingMessage => Stage is LoadStage.WakingMessage or LoadStage.Retrying;
    public bool HasError => !string.IsNullOrEmpty(ErrorMessage);
    public bool HasNotice => !string.IsNullOrEmpty(Notice);
    public string WakingText => Texts.Waking;
    partial void OnStageChanged(LoadStage value) { OnPropertyChanged(nameof(IsLoading)); OnPropertyChanged(nameof(ShowSkeleton)); OnPropertyChanged(nameof(ShowWakingMessage)); }
    partial void OnErrorMessageChanged(string? value) => OnPropertyChanged(nameof(HasError));
    partial void OnNoticeChanged(string? value) => OnPropertyChanged(nameof(HasNotice));

    private CancellationTokenSource? current;

    /// <summary>Carga con la política de lecturas. Devuelve null si falló (el error queda en <see cref="ErrorMessage"/>) o si la respuesta era de otra sesión.</summary>
    protected async Task<T?> LoadAsync<T>(Func<CancellationToken, Task<T>> operation) where T : class
    {
        current?.Cancel(); current = new CancellationTokenSource(); var token = current.Token;
        LastError = null; ErrorMessage = null; CanRetry = false; NotFound = false; NeedsLogin = !reads.SignedIn;
        if (NeedsLogin) { Stage = LoadStage.Idle; return null; }
        var progress = new Progress<LoadStage>(value => { if (!token.IsCancellationRequested) Stage = value; });
        try { var result = await reads.RunAsync(operation, progress, token).ConfigureAwait(true); Stage = LoadStage.Idle; return result; }
        catch (StaleOperationException) { Stage = LoadStage.Idle; return null; }
        catch (OperationCanceledException) { Stage = LoadStage.Idle; return null; }
        catch (BffException ex)
        {
            LastError = ex; Stage = LoadStage.Failed; CanRetry = ex.Retryable || ex.Warming;
            NeedsLogin = ex.IsUnauthenticated; NotFound = ex.Category == "NOT_FOUND";
            ErrorMessage = TripFormat.ErrorText(ex, reads.Runner);
            return null;
        }
    }

    /// <summary>Quita todo lo mostrado (cierre de sesión o cambio de cuenta): nada de otra cuenta queda a la vista.</summary>
    public abstract void Reset();
}
