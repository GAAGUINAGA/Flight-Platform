using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>
/// «Define tu nueva contraseña»: la pantalla a la que lleva el enlace de recuperación (como <c>NewPasswordPage</c> de la web). Dos campos con las reglas de la web
/// (mínimo 8 caracteres y que coincidan); la contraseña se envía a Supabase (<c>PUT /auth/v1/user</c>) y solo si la acepta se abre la sesión.
/// </summary>
public sealed partial class NewPasswordViewModel(SessionManager session) : ObservableObject
{
    [ObservableProperty] private string newPassword = string.Empty;
    [ObservableProperty] private string repeat = string.Empty;
    [NotifyPropertyChangedFor(nameof(IsNotBusy))]
    [ObservableProperty] private bool isBusy;
    [NotifyPropertyChangedFor(nameof(HasMessage))]
    [ObservableProperty] private string? message;
    [ObservableProperty] private bool messageIsError;
    /// <summary>La contraseña cambió y la sesión quedó abierta: se muestra la confirmación y el botón para entrar.</summary>
    [NotifyPropertyChangedFor(nameof(IsForm))]
    [ObservableProperty] private bool done;
    /// <summary>El enlace venció o ya se usó (no hay sesión de recuperación): se ofrece pedir uno nuevo.</summary>
    [NotifyPropertyChangedFor(nameof(IsForm))]
    [ObservableProperty] private bool linkExpired;

    public bool IsNotBusy => !IsBusy;
    public bool HasMessage => !string.IsNullOrEmpty(Message);
    public bool IsForm => !Done && !LinkExpired;
    public string Heading => "Define tu nueva contraseña";

    /// <summary>Se llama al abrir la pantalla: sin sesión de recuperación el enlace ya no sirve.</summary>
    public void Open()
    {
        NewPassword = string.Empty; Repeat = string.Empty; Message = null; Done = false;
        LinkExpired = !session.HasPendingRecovery;
        if (LinkExpired) Fail("El enlace venció o ya se usó. Solicita uno nuevo.");
    }

    [RelayCommand]
    private async Task SubmitAsync()
    {
        if (IsBusy) return;
        if (!ShapeRules.IsStrongEnoughPassword(NewPassword)) { Fail($"Usa al menos {ShapeRules.MinPasswordLength} caracteres."); return; }
        if (NewPassword != Repeat) { Fail("Las contraseñas no coinciden."); return; }
        IsBusy = true; Message = null;
        try
        {
            await session.SetNewPasswordAsync(NewPassword).ConfigureAwait(true);
            NewPassword = string.Empty; Repeat = string.Empty;
            Done = true; Info("Tu contraseña se cambió y tu sesión quedó abierta.");
        }
        catch (AuthException ex)
        {
            if (ex.Failure is AuthFailure.LinkExpired or AuthFailure.InvalidGrant) LinkExpired = true;
            Fail(ex.Message);
        }
        finally { IsBusy = false; }
    }

    /// <summary>Confirmada la contraseña nueva: la interfaz pasa a «con sesión» y se vuelve al inicio.</summary>
    [RelayCommand] private void Enter() => session.EnterAfterRecovery();

    /// <summary>El usuario abandona la pantalla sin cambiar la contraseña: la sesión de recuperación se descarta.</summary>
    [RelayCommand] private void Cancel() { session.CancelRecovery(); NewPassword = string.Empty; Repeat = string.Empty; }

    private void Fail(string text) { Message = text; MessageIsError = true; }
    private void Info(string text) { Message = text; MessageIsError = false; }
}
