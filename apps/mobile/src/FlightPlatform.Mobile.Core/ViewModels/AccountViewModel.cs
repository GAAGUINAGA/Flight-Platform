using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Cuenta: quién soy (E06), aviso de correo sin confirmar y cierre de sesión.</summary>
public sealed partial class AccountViewModel(SessionManager session, IBffClient bff, ReadRunner runner) : ObservableObject
{
    [NotifyPropertyChangedFor(nameof(HasName))]
    [ObservableProperty] private string? name;
    [NotifyPropertyChangedFor(nameof(EmailUnverified))]
    [ObservableProperty] private bool emailVerified = true;
    [NotifyPropertyChangedFor(nameof(HasError))]
    [ObservableProperty] private string? error;
    [ObservableProperty] private bool isBusy;

    public bool HasName => !string.IsNullOrEmpty(Name);
    public bool HasError => !string.IsNullOrEmpty(Error);
    public bool EmailUnverified => !EmailVerified;

    [RelayCommand]
    public async Task LoadAsync()
    {
        IsBusy = true; Error = null;
        try
        {
            var me = await runner.RunAsync(ct => bff.MeAsync(ct)).ConfigureAwait(true);
            Name = me.Name; EmailVerified = me.EmailVerified;
        }
        catch (BffException ex) { Error = ex.Message; }
        finally { IsBusy = false; }
    }

    [RelayCommand] private Task SignOutAsync() => session.SignOutAsync();
}
