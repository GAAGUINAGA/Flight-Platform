using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>
/// Cuenta regresiva de la retención (la web: <c>HoldTimer</c>). El tiempo sale del servidor (E09) y solo se descuenta lo transcurrido; al llegar a cero se CONSULTA de nuevo
/// y vence cuando el servidor lo confirma (410 o un estado distinto de HELD). Si vence: mensaje y vuelta a la búsqueda, sin reintentos a ciegas. La pantalla llama a
/// <see cref="Tick"/> cada segundo.
/// </summary>
public sealed partial class HoldBannerViewModel(PurchaseService purchase, TimeProvider time, INavigator? nav = null) : ObservableObject
{
    private readonly HoldClock clock = new(time);
    private bool confirming;

    [ObservableProperty] private string label = "";
    [ObservableProperty] private bool isActive;
    [ObservableProperty] private bool isLow;
    [ObservableProperty] private bool isExpired;
    /// <summary>El contador llegó a 00:00 y el servidor aún no confirmó nada (E09 en curso o fallida): NO se puede pagar (MOVIL #11, H3). Vuelve a false cuando E09 da más tiempo.</summary>
    [ObservableProperty] private bool isAtZero;
    [ObservableProperty] private string? error;
    [ObservableProperty] private string announcement = "";
    public Money? LockedPrice { get; private set; }
    public bool HasError => !string.IsNullOrEmpty(Error);
    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));

    /// <summary>Consulta al servidor (E09) y fija la línea base.</summary>
    public async Task RefreshAsync()
    {
        if (purchase.Session.Hold is null) { clock.MarkExpired(); Publish(); return; }
        try
        {
            var status = await purchase.HoldStatusAsync().ConfigureAwait(true);
            LockedPrice = status.LockedPrice;
            Error = null;
            clock.Set(status.Status, status.RemainingSeconds);
        }
        catch (BffException ex) when (ex.Category == "GONE" || ex.Code == "HOLD_EXPIRED") { clock.MarkExpired(); }
        catch (BffException ex) { Error = ex.Message; }
        catch (StaleOperationException) { return; } // la respuesta es de otra sesión: no toca nada
        Publish();
    }

    public void Tick()
    {
        Publish();
        if (clock.NeedsConfirmation && !confirming) { confirming = true; _ = ConfirmAsync(); }
    }

    /// <summary>Vencida: se limpia la compra y se vuelve a la búsqueda (sin reintentar a ciegas).</summary>
    [RelayCommand]
    private async Task SearchAgainAsync()
    {
        await purchase.ReleaseAsync().ConfigureAwait(true);
        purchase.Session.Reset();
        if (nav is not null) await nav.GoToAsync(Routes.Search).ConfigureAwait(true);
    }

    private async Task ConfirmAsync() { try { await RefreshAsync().ConfigureAwait(true); } finally { confirming = false; } }

    private void Publish()
    {
        IsActive = clock.Phase == HoldPhase.Active && !clock.NeedsConfirmation;
        IsExpired = clock.Phase == HoldPhase.Expired;
        IsAtZero = clock.NeedsConfirmation;
        IsLow = clock.IsLow;
        Label = clock.Label;
        Announcement = clock.IsLow ? "Queda menos de un minuto para completar la compra." : "";
    }
}
