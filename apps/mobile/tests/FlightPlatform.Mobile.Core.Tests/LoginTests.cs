using System.Net;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>Pantalla de acceso: los tres modos de la ruta (<c>?mode=signin|signup|recover</c>) y el de recuperación, que abre «Recuperar contraseña» del pie y del menú.</summary>
public class LoginViewModelTests
{
    private static (LoginViewModel Vm, List<string> Requests) Make()
    {
        var requests = new List<string>();
        var handler = new ScriptedHandler((request, _) => { requests.Add(request.RequestUri!.AbsolutePath); return T.Json(HttpStatusCode.OK, "{}"); });
        var time = T.Time();
        var session = new SessionManager(new SupabaseAuthClient(new HttpClient(handler), T.Config(), time), new MemoryStore(), time);
        return (new LoginViewModel(session), requests);
    }

    [Theory]
    [InlineData("signin", false, false)]
    [InlineData("signup", true, false)]
    [InlineData("recover", false, true)]
    [InlineData(null, false, false)]
    [InlineData("otra-cosa", false, false)]
    public void TheRouteModeSelectsTheScreenMode(string? mode, bool signUp, bool recovery)
    {
        var (vm, _) = Make();
        vm.Message = "mensaje anterior";
        vm.ApplyMode(mode);
        Assert.Equal(signUp, vm.IsSignUp); Assert.Equal(recovery, vm.IsRecovery); Assert.Null(vm.Message);
    }

    [Fact]
    public void RecoveryModeShowsOnlyTheEmailAndASendButton()
    {
        var (vm, _) = Make();
        vm.ApplyMode("recover");
        Assert.False(vm.ShowPassword); Assert.Equal("Recupera tu contraseña", vm.Heading); Assert.Equal("Enviar enlace", vm.SubmitText); Assert.Equal("Volver a iniciar sesión", vm.ToggleText);
        vm.ApplyMode("signin");
        Assert.True(vm.ShowPassword); Assert.Equal("Accede a tu cuenta", vm.Heading); Assert.Equal("Ingresar", vm.SubmitText);
    }

    [Fact]
    public async Task SubmittingInRecoveryModeAsksForTheLinkWithoutAPassword()
    {
        var (vm, requests) = Make();
        vm.ApplyMode("recover"); vm.Email = "ana@example.com";
        await vm.SubmitCommand.ExecuteAsync(null);
        Assert.Contains(requests, r => r.EndsWith("/recover")); Assert.DoesNotContain(requests, r => r.EndsWith("/token"));
        Assert.False(vm.MessageIsError); Assert.Contains("recuperar tu contraseña", vm.Message);
    }

    [Fact]
    public async Task RecoveryNeedsAValidEmailAndNeverSendsAnything()
    {
        var (vm, requests) = Make();
        vm.ApplyMode("recover"); vm.Email = "no-es-correo";
        await vm.SubmitCommand.ExecuteAsync(null);
        Assert.Empty(requests); Assert.True(vm.MessageIsError);
    }

    [Fact]
    public void GoingBackFromRecoveryReturnsToSignIn()
    {
        var (vm, _) = Make();
        vm.ApplyMode("recover");
        vm.ToggleModeCommand.Execute(null);
        Assert.False(vm.IsRecovery); Assert.False(vm.IsSignUp); Assert.Equal("Ingresar", vm.SubmitText);
    }
}
