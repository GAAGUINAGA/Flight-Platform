using System.Net;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.Tests;

public class PkceTests
{
    [Fact]
    public void ChallengeMatchesTheRfc7636Vector() =>
        Assert.Equal("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", Pkce.ChallengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));

    [Fact]
    public void VerifiersAreRandomBase64UrlOfAtLeast43Chars()
    {
        var a = Pkce.NewVerifier(); var b = Pkce.NewVerifier();
        Assert.NotEqual(a, b);
        Assert.Matches("^[A-Za-z0-9_-]{43,128}$", a);
    }
}

public class SupabaseAuthClientTests
{
    private static (SupabaseAuthClient Client, ScriptedHandler Handler) Make(Func<HttpRequestMessage, string?, HttpResponseMessage> respond)
    {
        var handler = new ScriptedHandler(respond);
        return (new SupabaseAuthClient(new HttpClient(handler), T.Config(), T.Time()), handler);
    }

    [Fact]
    public async Task PasswordSignInGoesDirectToSupabaseWithOnlyTheAnonKey()
    {
        var (client, handler) = Make((_, _) => T.Json(HttpStatusCode.OK, T.SessionJson("a", "r", 4102444800)));
        var session = await client.SignInWithPasswordAsync("ana@example.com", "secreta123");
        var (request, body) = Assert.Single(handler.Calls);
        Assert.Equal("https://proj.supabase.test/auth/v1/token?grant_type=password", request.RequestUri!.ToString());
        Assert.Equal("anon-key-public", request.Headers.GetValues("apikey").Single());
        Assert.Null(request.Headers.Authorization);
        Assert.Equal("secreta123", JsonDocument.Parse(body!).RootElement.GetProperty("password").GetString());
        Assert.Equal("a", session.AccessToken);
        Assert.DoesNotContain("bff.test", request.RequestUri.Host); // nunca pasa por el BFF
    }

    [Theory]
    [InlineData(400, """{"error":"invalid_grant","error_description":"Invalid login credentials"}""", AuthFailure.InvalidCredentials)]
    [InlineData(400, """{"code":400,"error_code":"email_not_confirmed","msg":"Email not confirmed"}""", AuthFailure.EmailNotConfirmed)]
    [InlineData(429, """{"error_code":"over_request_rate_limit","msg":"x"}""", AuthFailure.RateLimited)]
    [InlineData(503, "<html>caído</html>", AuthFailure.Network)]
    public async Task SignInErrorsBecomeSpanishMessagesWithoutEchoingTheInput(int status, string body, AuthFailure expected)
    {
        var (client, _) = Make((_, _) => T.Json((HttpStatusCode)status, body));
        var ex = await Assert.ThrowsAsync<AuthException>(() => client.SignInWithPasswordAsync("ana@example.com", "secreta123"));
        Assert.Equal(expected, ex.Failure);
        Assert.DoesNotContain("secreta123", ex.Message);
        Assert.DoesNotContain("ana@example.com", ex.Message);
    }

    [Fact]
    public async Task NetworkFailureIsAnAuthNetworkFailure()
    {
        var (client, _) = Make((_, _) => throw new HttpRequestException("sin red"));
        var ex = await Assert.ThrowsAsync<AuthException>(() => client.SignInWithPasswordAsync("a@b.co", "x"));
        Assert.Equal(AuthFailure.Network, ex.Failure);
    }

    [Fact]
    public async Task SignUpSendsPkceChallengeAndTheCustomSchemeRedirect()
    {
        var (client, handler) = Make((_, _) => T.Json(HttpStatusCode.OK, """{"id":"u-1","email":"ana@example.com"}"""));
        var session = await client.SignUpAsync("ana@example.com", "secreta123", "CHALLENGE");
        Assert.Null(session); // el proyecto exige confirmar el correo: no hay sesión todavía
        var (request, body) = Assert.Single(handler.Calls);
        Assert.Contains("redirect_to=gabatair%3A%2F%2Fauth%2Fcallback", request.RequestUri!.Query);
        var json = JsonDocument.Parse(body!).RootElement;
        Assert.Equal("CHALLENGE", json.GetProperty("code_challenge").GetString());
        Assert.Equal("s256", json.GetProperty("code_challenge_method").GetString());
    }

    /// <summary>
    /// Hallazgo del teléfono (2026-11-29): sin <c>redirect_to=gabatair://auth/callback</c> Supabase usa la Site URL (la web) y el enlace del correo abre la web.
    /// Cada petición que genera un correo con enlace DEBE llevar el redirect (decodificado, exacto) junto con el code_challenge PKCE S256.
    /// </summary>
    [Fact]
    public async Task EveryEmailLinkRequestCarriesTheAppRedirectAndThePkceChallenge()
    {
        var (client, handler) = Make((_, _) => T.Json(HttpStatusCode.OK, "{}"));
        await client.SignUpAsync("ana@example.com", "secreta123", "CHALLENGE-A");
        await client.RecoverAsync("ana@example.com", "CHALLENGE-B");
        await client.ResendVerificationAsync("ana@example.com");

        Assert.Equal(3, handler.Calls.Count);
        foreach (var (request, _) in handler.Calls)
        {
            var query = System.Web.HttpUtility.ParseQueryString(request.RequestUri!.Query);
            Assert.Equal("gabatair://auth/callback", query["redirect_to"]);
            Assert.Equal("gabatair://auth/callback", AppConfig.AuthCallbackUri);
        }
        Assert.EndsWith("/auth/v1/signup", handler.Calls[0].Request.RequestUri!.AbsolutePath);
        Assert.EndsWith("/auth/v1/recover", handler.Calls[1].Request.RequestUri!.AbsolutePath);
        Assert.EndsWith("/auth/v1/resend", handler.Calls[2].Request.RequestUri!.AbsolutePath);
        foreach (var (index, challenge) in new[] { (0, "CHALLENGE-A"), (1, "CHALLENGE-B") })
        {
            var json = JsonDocument.Parse(handler.Calls[index].Body!).RootElement;
            Assert.Equal(challenge, json.GetProperty("code_challenge").GetString());
            Assert.Equal("s256", json.GetProperty("code_challenge_method").GetString());
        }
        Assert.All(handler.Calls, call => Assert.Equal("anon-key-public", call.Request.Headers.GetValues("apikey").Single()));
    }

    [Fact]
    public async Task ExchangeCodeUsesTheKnownPkceGrantWithTheVerifier()
    {
        var (client, handler) = Make((_, _) => T.Json(HttpStatusCode.OK, T.SessionJson("a", "r", 4102444800)));
        await client.ExchangeCodeAsync("CODE", "VERIFIER");
        var (request, body) = Assert.Single(handler.Calls);
        Assert.EndsWith("token?grant_type=pkce", request.RequestUri!.ToString());
        var json = JsonDocument.Parse(body!).RootElement;
        Assert.Equal("CODE", json.GetProperty("auth_code").GetString());
        Assert.Equal("VERIFIER", json.GetProperty("code_verifier").GetString());
    }

    [Fact]
    public async Task RefreshWithAnInvalidGrantIsReportedAsInvalidGrant()
    {
        var (client, _) = Make((_, _) => T.Json(HttpStatusCode.BadRequest, """{"error":"invalid_grant","error_description":"Invalid Refresh Token: Already Used"}"""));
        var ex = await Assert.ThrowsAsync<AuthException>(() => client.RefreshAsync("old"));
        Assert.Equal(AuthFailure.InvalidGrant, ex.Failure);
    }

    [Fact]
    public async Task SignOutIsLocalScopeAndNeverFailsWithoutNetwork()
    {
        var (client, handler) = Make((_, _) => throw new HttpRequestException("sin red"));
        await client.SignOutAsync("token"); // no lanza
        var (request, _) = Assert.Single(handler.Calls);
        Assert.Contains("scope=local", request.RequestUri!.Query);
        Assert.Equal("Bearer", request.Headers.Authorization!.Scheme);
    }
}

public class JwtClaimsTests
{
    [Fact]
    public void ReadsExpiryVerificationAndName()
    {
        Assert.True(JwtClaims.TryRead(T.Jwt(1234, verified: true), out var claims));
        Assert.Equal(1234, claims.ExpiresAtUnix); Assert.True(claims.EmailVerified); Assert.Equal("Ana", claims.Name); Assert.Equal("u-1", claims.Subject);
    }
    [Theory]
    [InlineData(null)] [InlineData("")] [InlineData("a.b")] [InlineData("a.%%%.c")]
    public void GarbageIsRejectedWithoutThrowing(string? jwt) => Assert.False(JwtClaims.TryRead(jwt, out _));
}
