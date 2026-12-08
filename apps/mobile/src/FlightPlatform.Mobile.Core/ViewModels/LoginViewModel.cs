using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Acceso: inicio de sesión, registro, reenvío de la verificación y recuperación. Solo validaciones de forma; el resto lo decide Supabase.</summary>
public sealed partial class LoginViewModel(SessionManager session) : ObservableObject
{
    [ObservableProperty] private string email = string.Empty;
    [ObservableProperty] private string password = string.Empty;
    [NotifyPropertyChangedFor(nameof(SubmitText))]
    [NotifyPropertyChangedFor(nameof(ToggleText))]
    [NotifyPropertyChangedFor(nameof(Heading))]
    [NotifyPropertyChangedFor(nameof(Subheading))]
    [ObservableProperty] private bool isSignUp;
    /// <summary>Modo de recuperación («Recuperar contraseña» del pie y del menú): solo el correo y el botón que envía el enlace.</summary>
    [NotifyPropertyChangedFor(nameof(SubmitText))]
    [NotifyPropertyChangedFor(nameof(ToggleText))]
    [NotifyPropertyChangedFor(nameof(Heading))]
    [NotifyPropertyChangedFor(nameof(Subheading))]
    [NotifyPropertyChangedFor(nameof(ShowPassword))]
    [ObservableProperty] private bool isRecovery;
    [NotifyPropertyChangedFor(nameof(IsNotBusy))]
    [ObservableProperty] private bool isBusy;
    [NotifyPropertyChangedFor(nameof(HasMessage))]
    [ObservableProperty] private string? message;
    [ObservableProperty] private bool messageIsError;

    public bool IsNotBusy => !IsBusy;
    public bool HasMessage => !string.IsNullOrEmpty(Message);
    public bool ShowPassword => !IsRecovery;
    public string Heading => IsRecovery ? "Recupera tu contraseña" : "Accede a tu cuenta";
    public string Subheading => IsRecovery ? "Escribe tu correo y te enviamos un enlace para crear una contraseña nueva." : IsSignUp ? "Crea una cuenta para buscar y reservar vuelos." : "Inicia sesión para buscar y reservar vuelos.";
    public string SubmitText => IsRecovery ? "Enviar enlace" : IsSignUp ? "Crear cuenta" : "Ingresar";
    public string ToggleText => IsRecovery ? "Volver a iniciar sesión" : IsSignUp ? "Ya tengo cuenta" : "Crear una cuenta";

    /// <summary>Abre la pantalla en el modo de la ruta (<c>?mode=signin|signup|recover</c>); un valor desconocido es el inicio de sesión.</summary>
    public void ApplyMode(string? mode)
    {
        IsRecovery = mode == "recover";
        IsSignUp = mode == "signup";
        Message = null;
    }

    [RelayCommand] private void ToggleMode() { if (IsRecovery) { IsRecovery = false; IsSignUp = false; } else IsSignUp = !IsSignUp; Message = null; }

    [RelayCommand]
    private async Task SubmitAsync()
    {
        if (IsBusy) return;
        if (IsRecovery) { await RecoverAsync().ConfigureAwait(true); return; }
        if (!ShapeRules.IsEmail(Email)) { Fail("Escribe un correo electrónico válido."); return; }
        if (string.IsNullOrEmpty(Password)) { Fail("Escribe tu contraseña."); return; }
        if (IsSignUp && !ShapeRules.IsStrongEnoughPassword(Password)) { Fail($"Usa una contraseña de al menos {ShapeRules.MinPasswordLength} caracteres."); return; }
        IsBusy = true; Message = null;
        try
        {
            var normalized = ShapeRules.NormalizeEmail(Email);
            if (IsSignUp)
            {
                var signedIn = await session.SignUpAsync(normalized, Password).ConfigureAwait(true);
                if (!signedIn) Info("Te enviamos un correo para confirmar tu cuenta. Ábrelo desde este teléfono para continuar.");
            }
            else await session.SignInAsync(normalized, Password).ConfigureAwait(true);
            Password = string.Empty;
        }
        catch (AuthException ex) { Fail(ex.Message); }
        finally { IsBusy = false; }
    }

    [RelayCommand]
    private async Task RecoverAsync()
    {
        if (IsBusy) return;
        if (!ShapeRules.IsEmail(Email)) { Fail("Escribe tu correo para enviarte el enlace de recuperación."); return; }
        IsBusy = true;
        try { await session.RecoverPasswordAsync(ShapeRules.NormalizeEmail(Email)).ConfigureAwait(true); Info("Si el correo existe, te enviamos un enlace para recuperar tu contraseña."); }
        catch (AuthException ex) { Fail(ex.Message); }
        finally { IsBusy = false; }
    }

    [RelayCommand]
    private async Task ResendAsync()
    {
        if (!ShapeRules.IsEmail(Email)) { Fail("Escribe tu correo para reenviar la confirmación."); return; }
        IsBusy = true;
        try { await session.ResendVerificationAsync(ShapeRules.NormalizeEmail(Email)).ConfigureAwait(true); Info("Reenviamos el correo de confirmación."); }
        catch (AuthException ex) { Fail(ex.Message); }
        finally { IsBusy = false; }
    }

    private void Fail(string text) { Message = text; MessageIsError = true; }
    private void Info(string text) { Message = text; MessageIsError = false; }
}
