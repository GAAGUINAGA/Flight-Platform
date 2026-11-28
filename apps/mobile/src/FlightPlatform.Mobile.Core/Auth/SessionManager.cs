namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>
/// Dueño de la sesión: la guarda en el almacén cifrado y renueva el token en UN SOLO VUELO (D15): si varias llamadas necesitan renovar a la vez,
/// una sola va a Supabase y las demás esperan su resultado (el refresh token rota: dos renovaciones simultáneas invalidarían una).
/// Renovación proactiva a ≤ 60 s de <c>exp</c> y una vez tras un 401.
/// </summary>
public sealed class SessionManager(SupabaseAuthClient auth, ISecureStore store, TimeProvider time)
{
    public const string StoreKey = "gabatair.session";
    public const string VerifierKey = "gabatair.pkce_verifier";
    public static readonly TimeSpan RenewBefore = TimeSpan.FromSeconds(60);

    private readonly SemaphoreSlim gate = new(1, 1);
    private Task<Session?>? refreshing;
    private Session? current;
    private bool loaded;

    /// <summary>Se dispara al iniciar o perder la sesión (la interfaz vuelve a la pantalla de acceso).</summary>
    public event Action<bool>? SignedInChanged;

    public Session? Current => current;
    public bool IsSignedIn => current is not null;

    public async Task<bool> RestoreAsync()
    {
        var raw = await store.GetAsync(StoreKey).ConfigureAwait(false);
        loaded = true;
        if (raw is null) return false;
        try { current = System.Text.Json.JsonSerializer.Deserialize<Session>(raw); }
        catch (System.Text.Json.JsonException) { store.Remove(StoreKey); current = null; }
        SignedInChanged?.Invoke(current is not null);
        return current is not null;
    }

    public async Task SignInAsync(string email, string password, CancellationToken ct = default)
        => await AdoptAsync(await auth.SignInWithPasswordAsync(email, password, ct).ConfigureAwait(false)).ConfigureAwait(false);

    /// <summary>Registro con PKCE: guarda el verifier (solo en el almacén cifrado) y pide el correo de confirmación.</summary>
    public async Task<bool> SignUpAsync(string email, string password, CancellationToken ct = default)
    {
        var verifier = Pkce.NewVerifier();
        await store.SetAsync(VerifierKey, verifier).ConfigureAwait(false);
        var session = await auth.SignUpAsync(email, password, Pkce.ChallengeFor(verifier), ct).ConfigureAwait(false);
        if (session is null) return false;
        await AdoptAsync(session).ConfigureAwait(false);
        return true;
    }

    public async Task RecoverPasswordAsync(string email, CancellationToken ct = default)
    {
        var verifier = Pkce.NewVerifier();
        await store.SetAsync(VerifierKey, verifier).ConfigureAwait(false);
        await auth.RecoverAsync(email, Pkce.ChallengeFor(verifier), ct).ConfigureAwait(false);
    }

    public Task ResendVerificationAsync(string email, CancellationToken ct = default) => auth.ResendVerificationAsync(email, ct);

    /// <summary>Vuelta del enlace del correo: <c>gabatair://auth/callback?code=…</c>. Canjea el código con el verifier guardado y descarta el verifier.</summary>
    public async Task<bool> HandleCallbackAsync(Uri callback, CancellationToken ct = default)
    {
        if (!string.Equals(callback.Scheme, "gabatair", StringComparison.OrdinalIgnoreCase) || !string.Equals(callback.Host, "auth", StringComparison.OrdinalIgnoreCase) || callback.AbsolutePath != "/callback") return false;
        var code = ParseQuery(callback.Query).GetValueOrDefault("code");
        var verifier = await store.GetAsync(VerifierKey).ConfigureAwait(false);
        if (string.IsNullOrEmpty(code) || string.IsNullOrEmpty(verifier)) return false;
        var session = await auth.ExchangeCodeAsync(code, verifier, ct).ConfigureAwait(false);
        store.Remove(VerifierKey);
        await AdoptAsync(session).ConfigureAwait(false);
        return true;
    }

    /// <summary>Token vigente (renueva si faltan ≤ 60 s). Null si no hay sesión o ya no se puede renovar.</summary>
    public async Task<string?> GetAccessTokenAsync(CancellationToken ct = default)
    {
        if (!loaded) await RestoreAsync().ConfigureAwait(false);
        var session = current;
        if (session is null) return null;
        if (time.GetUtcNow().ToUnixTimeSeconds() + (long)RenewBefore.TotalSeconds < session.ExpiresAtUnix) return session.AccessToken;
        return (await RefreshSingleFlightAsync(session.AccessToken, ct).ConfigureAwait(false))?.AccessToken;
    }

    /// <summary>Tras un 401: renueva una vez. Si otra llamada ya renovó (el token cambió), reutiliza ese resultado.</summary>
    public async Task<string?> RenewAfterUnauthorizedAsync(string staleAccessToken, CancellationToken ct = default)
        => (await RefreshSingleFlightAsync(staleAccessToken, ct).ConfigureAwait(false))?.AccessToken;

    private async Task<Session?> RefreshSingleFlightAsync(string staleAccessToken, CancellationToken ct)
    {
        Task<Session?> task;
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (current is null) return null;
            if (current.AccessToken != staleAccessToken) return current; // otra llamada ya renovó
            refreshing ??= RefreshCoreAsync(current.RefreshToken);
            task = refreshing;
        }
        finally { gate.Release(); }
        try { return await task.ConfigureAwait(false); }
        finally { await gate.WaitAsync(CancellationToken.None).ConfigureAwait(false); if (ReferenceEquals(refreshing, task)) refreshing = null; gate.Release(); }
    }

    private async Task<Session?> RefreshCoreAsync(string refreshToken)
    {
        try
        {
            var renewed = await auth.RefreshAsync(refreshToken).ConfigureAwait(false);
            await AdoptAsync(renewed).ConfigureAwait(false);
            return renewed;
        }
        catch (AuthException ex) when (ex.Failure == AuthFailure.InvalidGrant)
        {
            await SignOutLocalAsync().ConfigureAwait(false); // la sesión ya no sirve: se pierde de verdad
            return null;
        }
        // Un fallo de red NO cierra la sesión: se propaga y se reintenta después.
    }

    public async Task SignOutAsync(CancellationToken ct = default)
    {
        var token = current?.AccessToken;
        if (token is not null) await auth.SignOutAsync(token, ct).ConfigureAwait(false);
        await SignOutLocalAsync().ConfigureAwait(false);
    }

    private Task SignOutLocalAsync()
    {
        current = null; store.Remove(StoreKey); store.Remove(VerifierKey);
        SignedInChanged?.Invoke(false);
        return Task.CompletedTask;
    }

    private async Task AdoptAsync(Session session)
    {
        current = session;
        await store.SetAsync(StoreKey, System.Text.Json.JsonSerializer.Serialize(session)).ConfigureAwait(false);
        SignedInChanged?.Invoke(true);
    }

    private static Dictionary<string, string> ParseQuery(string query)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var pair in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var index = pair.IndexOf('=');
            if (index <= 0) continue;
            result[Uri.UnescapeDataString(pair[..index])] = Uri.UnescapeDataString(pair[(index + 1)..]);
        }
        return result;
    }
}
