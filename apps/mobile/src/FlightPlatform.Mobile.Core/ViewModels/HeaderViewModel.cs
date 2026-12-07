using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Auth;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>
/// Estado de la cabecera y del menú de la marca (la de la web: logotipo, «Iniciar sesión» o «Cerrar sesión», y el menú). Es único para toda la app.
/// La cabecera cambia sola cuando cambia la sesión; la navegación la hace la pantalla (este modelo no conoce Shell).
/// </summary>
public sealed partial class HeaderViewModel : ObservableObject
{
    private readonly SessionManager session;

    public HeaderViewModel(SessionManager session)
    {
        this.session = session;
        session.SignedInChanged += _ => { OnPropertyChanged(nameof(IsSignedIn)); OnPropertyChanged(nameof(IsSignedOut)); };
    }

    public bool IsSignedIn => session.IsSignedIn;
    public bool IsSignedOut => !IsSignedIn;

    [ObservableProperty] private bool menuOpen;

    [RelayCommand] private void OpenMenu() => MenuOpen = true;
    [RelayCommand] private void CloseMenu() => MenuOpen = false;

    [RelayCommand]
    private async Task SignOutAsync()
    {
        MenuOpen = false;
        try { await session.SignOutAsync().ConfigureAwait(true); }
        catch (AuthException) { /* sin red no se pudo avisar al servidor: la sesión local no se pierde, se reintenta desde la cuenta */ }
    }
}
