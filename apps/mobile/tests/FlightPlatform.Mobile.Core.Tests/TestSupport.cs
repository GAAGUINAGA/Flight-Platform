using System.Net;
using System.Text;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Common;
using Microsoft.Extensions.Time.Testing;

namespace FlightPlatform.Mobile.Core.Tests;

internal static class T
{
    public static readonly DateTimeOffset Now = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
    public static FakeTimeProvider Time() => new(Now);
    public static AppConfig Config() => new("http://bff.test/", "https://proj.supabase.test", "anon-key-public", "0.1.0");
    public static string Jwt(long exp, bool verified = true, string role = "authenticated", string? name = "Ana") =>
        JwtClaims.Encode(new { sub = "u-1", role, exp, email_verified = verified, user_metadata = new { full_name = name } });
    public static Session SessionAt(FakeTimeProvider time, int secondsLeft, string refresh = "refresh-1") =>
        new(Jwt(time.GetUtcNow().ToUnixTimeSeconds() + secondsLeft), refresh, time.GetUtcNow().ToUnixTimeSeconds() + secondsLeft);
    public static HttpResponseMessage Json(HttpStatusCode status, string body) => new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    public static string SessionJson(string access, string refresh, long exp) => $$"""{"access_token":"{{access}}","refresh_token":"{{refresh}}","expires_at":{{exp}},"token_type":"bearer"}""";

    /// <summary>Espera una tarea que depende de TimeProvider avanzando el reloj falso en pasos.</summary>
    public static async Task<TResult> Drive<TResult>(Task<TResult> task, FakeTimeProvider time, TimeSpan? step = null, int maxSteps = 400)
    {
        for (var i = 0; i < maxSteps && !task.IsCompleted; i++)
        {
            await Task.Yield();
            time.Advance(step ?? TimeSpan.FromMilliseconds(250));
            await Task.Delay(1);
        }
        return await task;
    }
}

/// <summary>Manejador HTTP falso: registra las peticiones (con su cuerpo) y responde con el guion.</summary>
internal sealed class ScriptedHandler(Func<HttpRequestMessage, string?, HttpResponseMessage> initial) : HttpMessageHandler
{
    public Func<HttpRequestMessage, string?, HttpResponseMessage> Respond { get; set; } = initial;
    public List<(HttpRequestMessage Request, string? Body)> Calls { get; } = [];
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
        lock (Calls) Calls.Add((request, body));
        return Respond(request, body);
    }
}

internal sealed class MemoryStore : ISecureStore, IPreferenceStore
{
    public Dictionary<string, string> Values { get; } = [];
    public Task<string?> GetAsync(string key) => Task.FromResult(Values.TryGetValue(key, out var v) ? v : null);
    public Task SetAsync(string key, string value) { Values[key] = value; return Task.CompletedTask; }
    public void Remove(string key) => Values.Remove(key);
    string? IPreferenceStore.Get(string key) => Values.GetValueOrDefault(key);
    void IPreferenceStore.Set(string key, string value) => Values[key] = value;
}
