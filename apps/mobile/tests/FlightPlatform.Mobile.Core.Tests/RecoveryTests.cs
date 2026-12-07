using System.Net;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>
/// H6 (auditoría MOVIL #1): el enlace de recuperación NO abre la sesión sin más: lleva a «Define tu nueva contraseña» (dos campos, reglas de la web), la contraseña se
/// envía a Supabase con <c>PUT /auth/v1/user</c> y solo si la acepta se abre la sesión («Entrar»). Cliente, SessionManager y ViewModel.
/// </summary>
public class RecoveryTests
{
    private sealed class Rig
    {
        public MemoryStore Store = new();
        public Microsoft.Extensions.Time.Testing.FakeTimeProvider Time = T.Time();
        public Func<HttpRequestMessage, string?, HttpResponseMessage>? OnUser;
        public ScriptedHandler Handler;
        public SessionManager Manager;
        public List<bool> SignedInEvents = [];

        public Rig()
        {
            Handler = new ScriptedHandler((request, body) =>
            {
                var path = request.RequestUri!.AbsolutePath;
                if (path.EndsWith("/user") && request.Method == HttpMethod.Put) return OnUser?.Invoke(request, body) ?? T.Json(HttpStatusCode.OK, """{"id":"u-1","email":"ana@example.com"}""");
                if (path.EndsWith("/recover")) return T.Json(HttpStatusCode.OK, "{}");
                return T.Json(HttpStatusCode.OK, T.SessionJson("recovery-access", "recovery-refresh", Time.GetUtcNow().ToUnixTimeSeconds() + 3600));
            });
            Manager = new SessionManager(new SupabaseAuthClient(new HttpClient(Handler), T.Config(), Time), Store, Time);
            Manager.SignedInChanged += s => SignedInEvents.Add(s);
        }

        /// <summary>Pide el enlace y vuelve con él, como en el teléfono.</summary>
        public async Task<CallbackOutcome> RequestAndOpenLinkAsync(string query = "code=RECOVERYCODE")
        {
            await Manager.RecoverPasswordAsync("ana@example.com");
            return await Manager.HandleCallbackAsync(new Uri($"gabatair://auth/callback?{query}"));
        }
    }

    [Fact]
    public async Task TheRecoveryLinkExchangesTheCodeButDoesNotOpenTheSession()
    {
        var r = new Rig();
        Assert.Equal(CallbackOutcome.PasswordRecovery, await r.RequestAndOpenLinkAsync());
        Assert.True(r.Manager.HasPendingRecovery);
        Assert.False(r.Manager.IsSignedIn); Assert.Null(r.Manager.Current);
        Assert.DoesNotContain(SessionManager.StoreKey, r.Store.Values.Keys); // la sesión de recuperación no se guarda
        Assert.Empty(r.SignedInEvents); // la interfaz sigue «sin sesión»
        Assert.DoesNotContain(SessionManager.VerifierKey, r.Store.Values.Keys); Assert.DoesNotContain(SessionManager.FlowKey, r.Store.Values.Keys);
        Assert.Contains(r.Handler.Calls, c => c.Body is not null && c.Body.Contains("auth_code")); // el código sí se canjeó, con el verifier de la petición
    }

    [Fact]
    public async Task ARecoveryLinkIsRecognizedByTheFlowTheAppStartedOrByTypeRecovery()
    {
        var byType = new Rig(); await byType.Store.SetAsync(SessionManager.VerifierKey, "v");
        Assert.Equal(CallbackOutcome.PasswordRecovery, await byType.Manager.HandleCallbackAsync(new Uri("gabatair://auth/callback?code=X&type=recovery")));
        // Un registro (signup) sigue abriendo la sesión: la recuperación no cambia la confirmación de cuenta.
        var signUp = new Rig(); await signUp.Store.SetAsync(SessionManager.VerifierKey, "v"); await signUp.Store.SetAsync(SessionManager.FlowKey, "signup");
        Assert.Equal(CallbackOutcome.SignedIn, await signUp.Manager.HandleCallbackAsync(new Uri("gabatair://auth/callback?code=X")));
        Assert.True(signUp.Manager.IsSignedIn); Assert.False(signUp.Manager.HasPendingRecovery);
    }

    [Fact]
    public async Task TheNewPasswordGoesToSupabaseWithPutUserAndTheRecoveryTokenThenTheSessionOpens()
    {
        var r = new Rig(); await r.RequestAndOpenLinkAsync();
        await r.Manager.SetNewPasswordAsync("nueva-contrasena-1");
        var put = r.Handler.Calls.Single(c => c.Request.Method == HttpMethod.Put);
        Assert.Equal("/auth/v1/user", put.Request.RequestUri!.AbsolutePath);
        Assert.Equal("Bearer recovery-access", put.Request.Headers.Authorization!.ToString()); // el token de la sesión del enlace
        Assert.True(put.Request.Headers.Contains("apikey"));
        Assert.Equal("nueva-contrasena-1", JsonDocument.Parse(put.Body!).RootElement.GetProperty("password").GetString());
        Assert.Single(JsonDocument.Parse(put.Body!).RootElement.EnumerateObject()); // solo la contraseña
        Assert.True(r.Manager.IsSignedIn); Assert.False(r.Manager.HasPendingRecovery);
        Assert.Contains("recovery-access", r.Store.Values[SessionManager.StoreKey]); // ahora sí se guarda
        Assert.Empty(r.SignedInEvents); // la interfaz entra cuando el usuario confirma…
        r.Manager.EnterAfterRecovery();
        Assert.Equal([true], r.SignedInEvents); // …y solo una vez
        r.Manager.EnterAfterRecovery();
        Assert.Single(r.SignedInEvents);
    }

    [Theory]
    [InlineData(422, """{"error_code":"same_password","msg":"New password should be different from the old password."}""", AuthFailure.SamePassword, "La nueva contraseña debe ser distinta de la anterior.", true)]
    [InlineData(422, """{"error_code":"weak_password","msg":"Password should be at least 8 characters."}""", AuthFailure.WeakPassword, "La contraseña es demasiado débil. Usa al menos 8 caracteres y evita contraseñas comunes.", true)]
    [InlineData(401, """{"error_code":"bad_jwt","msg":"invalid JWT"}""", AuthFailure.LinkExpired, "El enlace venció o ya se usó. Solicita uno nuevo.", false)]
    [InlineData(429, """{"error_code":"over_request_rate_limit"}""", AuthFailure.RateLimited, "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.", true)]
    public async Task SupabaseRefusalsAreShownInSpanishAndOnlyAnExpiredLinkDiscardsTheRecoverySession(int status, string body, AuthFailure failure, string message, bool canRetry)
    {
        var r = new Rig(); r.OnUser = (_, _) => T.Json((HttpStatusCode)status, body);
        await r.RequestAndOpenLinkAsync();
        var ex = await Assert.ThrowsAsync<AuthException>(() => r.Manager.SetNewPasswordAsync("nueva-contrasena-1"));
        Assert.Equal(failure, ex.Failure); Assert.Equal(message, ex.Message);
        Assert.False(r.Manager.IsSignedIn); Assert.DoesNotContain(SessionManager.StoreKey, r.Store.Values.Keys); // sin contraseña aceptada no hay sesión
        Assert.Equal(canRetry, r.Manager.HasPendingRecovery);
    }

    [Fact]
    public async Task WithoutARecoverySessionTheLinkIsExpired()
    {
        var r = new Rig();
        var ex = await Assert.ThrowsAsync<AuthException>(() => r.Manager.SetNewPasswordAsync("nueva-contrasena-1"));
        Assert.Equal(AuthFailure.LinkExpired, ex.Failure); Assert.Empty(r.Handler.Calls);
    }

    [Fact]
    public async Task CancellingDropsTheRecoverySessionAndSigningOutClearsTheFlow()
    {
        var r = new Rig(); await r.RequestAndOpenLinkAsync(); r.Manager.CancelRecovery();
        Assert.False(r.Manager.HasPendingRecovery); Assert.False(r.Manager.IsSignedIn);
        await r.Manager.RecoverPasswordAsync("ana@example.com"); Assert.Contains(SessionManager.FlowKey, r.Store.Values.Keys);
        await r.Manager.SignOutAsync(); Assert.DoesNotContain(SessionManager.FlowKey, r.Store.Values.Keys);
    }

    // ---- ViewModel ----
    private static (NewPasswordViewModel Vm, Rig Rig) MakeVm() { var rig = new Rig(); return (new NewPasswordViewModel(rig.Manager), rig); }

    [Fact]
    public async Task WithoutALinkOpenedTheScreenOffersANewOne()
    {
        var (vm, rig) = MakeVm(); vm.Open();
        Assert.True(vm.LinkExpired); Assert.False(vm.IsForm); Assert.True(vm.MessageIsError); Assert.Contains("venció", vm.Message);
        await vm.SubmitCommand.ExecuteAsync(null); Assert.Empty(rig.Handler.Calls);
    }

    [Theory]
    [InlineData("corta", "corta", "Usa al menos 8 caracteres.")]
    [InlineData("larga-de-verdad", "otra-distinta-1", "Las contraseñas no coinciden.")]
    public async Task TheTwoFieldsFollowTheWebRulesAndNothingIsSentWhenTheyFail(string password, string repeat, string message)
    {
        var (vm, rig) = MakeVm(); await rig.RequestAndOpenLinkAsync(); vm.Open();
        Assert.True(vm.IsForm);
        vm.NewPassword = password; vm.Repeat = repeat;
        await vm.SubmitCommand.ExecuteAsync(null);
        Assert.Equal(message, vm.Message); Assert.True(vm.MessageIsError);
        Assert.DoesNotContain(rig.Handler.Calls, c => c.Request.Method == HttpMethod.Put);
        Assert.True(rig.Manager.HasPendingRecovery);
    }

    [Fact]
    public async Task ASavedPasswordConfirmsAndEntersOnlyWhenTheUserTapsEnter()
    {
        var (vm, rig) = MakeVm(); await rig.RequestAndOpenLinkAsync(); vm.Open();
        vm.NewPassword = "nueva-contrasena-1"; vm.Repeat = "nueva-contrasena-1";
        await vm.SubmitCommand.ExecuteAsync(null);
        Assert.True(vm.Done); Assert.False(vm.MessageIsError); Assert.Contains("se cambió", vm.Message);
        Assert.Equal(string.Empty, vm.NewPassword); Assert.Equal(string.Empty, vm.Repeat); // la contraseña no se queda en memoria de la pantalla
        Assert.True(rig.Manager.IsSignedIn); Assert.Empty(rig.SignedInEvents);
        vm.EnterCommand.Execute(null);
        Assert.Equal([true], rig.SignedInEvents);
    }

    [Fact]
    public async Task ARefusedPasswordKeepsTheFormToTryAgainButAnExpiredLinkClosesIt()
    {
        var (vm, rig) = MakeVm(); await rig.RequestAndOpenLinkAsync(); vm.Open();
        rig.OnUser = (_, _) => T.Json((HttpStatusCode)422, """{"error_code":"same_password"}""");
        vm.NewPassword = "la-misma-de-antes"; vm.Repeat = "la-misma-de-antes";
        await vm.SubmitCommand.ExecuteAsync(null);
        Assert.Equal("La nueva contraseña debe ser distinta de la anterior.", vm.Message); Assert.True(vm.IsForm); Assert.False(vm.Done);

        rig.OnUser = (_, _) => T.Json((HttpStatusCode)401, """{"error_code":"bad_jwt"}""");
        await vm.SubmitCommand.ExecuteAsync(null);
        Assert.True(vm.LinkExpired); Assert.False(vm.IsForm);
    }

    [Fact]
    public async Task ASecondTapWhileBusyDoesNotSendTwice()
    {
        var (vm, rig) = MakeVm(); await rig.RequestAndOpenLinkAsync(); vm.Open();
        var gate = new ManualResetEventSlim(); var calls = 0;
        rig.OnUser = (_, _) => { Interlocked.Increment(ref calls); gate.Wait(); return T.Json(HttpStatusCode.OK, "{}"); };
        vm.NewPassword = "nueva-contrasena-1"; vm.Repeat = "nueva-contrasena-1";
        var first = Task.Run(() => vm.SubmitCommand.ExecuteAsync(null));
        SpinWait.SpinUntil(() => Volatile.Read(ref calls) == 1, TimeSpan.FromSeconds(5));
        await vm.SubmitCommand.ExecuteAsync(null); // segundo toque mientras el primero espera
        gate.Set(); await first;
        Assert.Equal(1, calls); Assert.True(vm.Done);
    }
}
