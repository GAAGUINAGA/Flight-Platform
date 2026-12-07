using System.Net;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;

namespace FlightPlatform.Mobile.Core.Tests;

public class SessionManagerTests
{
    private sealed class Fixture
    {
        public Microsoft.Extensions.Time.Testing.FakeTimeProvider Time = T.Time();
        public MemoryStore Store = new();
        public ScriptedHandler Handler;
        public SessionManager Manager;
        public int Refreshes;
        public Func<HttpResponseMessage>? RefreshResponse;

        public Fixture()
        {
            Handler = new ScriptedHandler((request, _) =>
            {
                if (!request.RequestUri!.Query.Contains("grant_type=refresh_token")) return T.Json(HttpStatusCode.OK, T.SessionJson("pkce-access", "pkce-refresh", Time.GetUtcNow().ToUnixTimeSeconds() + 3600));
                var n = Interlocked.Increment(ref Refreshes);
                return RefreshResponse?.Invoke() ?? T.Json(HttpStatusCode.OK, T.SessionJson($"access-{n}", $"refresh-{n + 1}", Time.GetUtcNow().ToUnixTimeSeconds() + 3600));
            });
            Manager = new SessionManager(new SupabaseAuthClient(new HttpClient(Handler), T.Config(), Time), Store, Time);
        }

        public async Task SignInWith(int secondsLeft)
        {
            var session = T.SessionAt(Time, secondsLeft);
            await Store.SetAsync(SessionManager.StoreKey, JsonSerializer.Serialize(session));
            await Manager.RestoreAsync();
        }
    }

    [Fact]
    public async Task ATokenWithMoreThan60SecondsLeftIsNotRenewed()
    {
        var f = new Fixture(); await f.SignInWith(300);
        Assert.Equal(f.Manager.Current!.AccessToken, await f.Manager.GetAccessTokenAsync());
        Assert.Equal(0, f.Refreshes);
    }

    [Fact]
    public async Task ARenewalIsProactiveAt60SecondsOrLess()
    {
        var f = new Fixture(); await f.SignInWith(60);
        Assert.Equal("access-1", await f.Manager.GetAccessTokenAsync());
        Assert.Equal(1, f.Refreshes);
        Assert.Contains("access-1", f.Store.Values[SessionManager.StoreKey]); // la sesión renovada queda guardada (refresh token rotado)
    }

    [Fact]
    public async Task ConcurrentCallsShareASingleRefresh()
    {
        var f = new Fixture(); await f.SignInWith(10);
        var tokens = await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => f.Manager.GetAccessTokenAsync()));
        Assert.Equal(1, f.Refreshes);
        Assert.All(tokens, t => Assert.Equal("access-1", t));
    }

    [Fact]
    public async Task AfterAnUnauthorizedResponseItRenewsOnceAndLaterCallsReuseIt()
    {
        var f = new Fixture(); await f.SignInWith(3000);
        var stale = f.Manager.Current!.AccessToken;
        var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => f.Manager.RenewAfterUnauthorizedAsync(stale)));
        Assert.Equal(1, f.Refreshes);
        Assert.All(results, r => Assert.Equal("access-1", r));
    }

    [Fact]
    public async Task AnInvalidGrantEndsTheSessionAndClearsTheStore()
    {
        var f = new Fixture(); await f.SignInWith(10);
        f.RefreshResponse = () => T.Json(HttpStatusCode.BadRequest, """{"error":"invalid_grant","error_description":"Invalid Refresh Token"}""");
        var changes = new List<bool>(); f.Manager.SignedInChanged += changes.Add;
        Assert.Null(await f.Manager.GetAccessTokenAsync());
        Assert.False(f.Manager.IsSignedIn);
        Assert.DoesNotContain(SessionManager.StoreKey, f.Store.Values.Keys);
        Assert.Equal([false], changes);
    }

    [Fact]
    public async Task ANetworkFailureDuringRefreshKeepsTheSession()
    {
        var f = new Fixture(); await f.SignInWith(10);
        f.RefreshResponse = () => throw new HttpRequestException("sin red");
        await Assert.ThrowsAsync<AuthException>(() => f.Manager.GetAccessTokenAsync());
        Assert.True(f.Manager.IsSignedIn);
        Assert.Contains(SessionManager.StoreKey, f.Store.Values.Keys);
    }

    [Fact]
    public async Task SignUpStoresTheVerifierAndTheCallbackExchangesItThenForgetsIt()
    {
        var f = new Fixture();
        string? challengeSent = null;
        f.Handler = new ScriptedHandler((request, body) =>
        {
            if (request.RequestUri!.AbsolutePath.EndsWith("/signup")) { challengeSent = JsonDocument.Parse(body!).RootElement.GetProperty("code_challenge").GetString(); return T.Json(HttpStatusCode.OK, """{"id":"u-1"}"""); }
            return T.Json(HttpStatusCode.OK, T.SessionJson("pkce-access", "pkce-refresh", f.Time.GetUtcNow().ToUnixTimeSeconds() + 3600));
        });
        var manager = new SessionManager(new SupabaseAuthClient(new HttpClient(f.Handler), T.Config(), f.Time), f.Store, f.Time);

        Assert.False(await manager.SignUpAsync("ana@example.com", "secreta123"));
        var verifier = f.Store.Values[SessionManager.VerifierKey];
        Assert.Equal(Pkce.ChallengeFor(verifier), challengeSent);

        Assert.Equal(CallbackOutcome.SignedIn, await manager.HandleCallbackAsync(new Uri("gabatair://auth/callback?code=ABC123")));
        var exchange = f.Handler.Calls.Last();
        Assert.Contains("auth_code", exchange.Body); Assert.Contains(verifier, exchange.Body);
        Assert.DoesNotContain(SessionManager.VerifierKey, f.Store.Values.Keys);
        Assert.True(manager.IsSignedIn);
    }

    [Fact]
    public async Task RecoverStoresTheVerifierAndSendsItsChallengeWithTheAppRedirect()
    {
        var f = new Fixture();
        string? challengeSent = null; string? redirectSent = null;
        f.Handler = new ScriptedHandler((request, body) =>
        {
            redirectSent = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query)["redirect_to"];
            challengeSent = JsonDocument.Parse(body!).RootElement.GetProperty("code_challenge").GetString();
            return T.Json(HttpStatusCode.OK, "{}");
        });
        var manager = new SessionManager(new SupabaseAuthClient(new HttpClient(f.Handler), T.Config(), f.Time), f.Store, f.Time);
        await manager.RecoverPasswordAsync("ana@example.com");
        Assert.Equal("gabatair://auth/callback", redirectSent);
        Assert.Equal(Pkce.ChallengeFor(f.Store.Values[SessionManager.VerifierKey]), challengeSent); // el canje del enlace usará ESTE verifier
    }

    [Theory]
    [InlineData("gabatair://auth/callback")]
    [InlineData("gabatair://auth/callback?error=access_denied")]
    [InlineData("https://evil.example/callback?code=x")]
    [InlineData("gabatair://other/callback?code=x")]
    [InlineData("gabatair://auth/other?code=x")]
    public async Task CallbacksWithoutCodeOrFromOtherTargetsAreIgnored(string uri)
    {
        var f = new Fixture(); await f.Store.SetAsync(SessionManager.VerifierKey, "v");
        Assert.Equal(CallbackOutcome.Ignored, await f.Manager.HandleCallbackAsync(new Uri(uri)));
        Assert.Empty(f.Handler.Calls);
    }

    [Fact]
    public async Task ACallbackWithoutAStoredVerifierDoesNotExchangeAnything()
    {
        var f = new Fixture();
        Assert.Equal(CallbackOutcome.Ignored, await f.Manager.HandleCallbackAsync(new Uri("gabatair://auth/callback?code=ABC")));
        Assert.Empty(f.Handler.Calls);
    }

    [Fact]
    public async Task SignOutForgetsTheSessionEvenWithoutNetwork()
    {
        var f = new Fixture(); await f.SignInWith(3000);
        f.Handler = new ScriptedHandler((_, _) => throw new HttpRequestException("sin red"));
        var manager = new SessionManager(new SupabaseAuthClient(new HttpClient(f.Handler), T.Config(), f.Time), f.Store, f.Time);
        await manager.RestoreAsync();
        await manager.SignOutAsync();
        Assert.False(manager.IsSignedIn);
        Assert.DoesNotContain(SessionManager.StoreKey, f.Store.Values.Keys);
    }

    [Fact]
    public async Task ACorruptStoredSessionIsDiscarded()
    {
        var f = new Fixture(); await f.Store.SetAsync(SessionManager.StoreKey, "{no es json");
        Assert.False(await f.Manager.RestoreAsync());
        Assert.DoesNotContain(SessionManager.StoreKey, f.Store.Values.Keys);
    }
}
