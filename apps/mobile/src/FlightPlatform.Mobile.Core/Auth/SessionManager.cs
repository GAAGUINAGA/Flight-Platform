namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>
/// Dueño de la sesión: la guarda en el almacén cifrado y renueva el token en UN SOLO VUELO (D15): si varias llamadas necesitan renovar a la vez,
/// una sola va a Supabase y las demás esperan su resultado (el refresh token rota: dos renovaciones simultáneas invalidarían una).
/// Renovación proactiva a ≤ 60 s de <c>exp</c> y una vez tras un 401.
/// </summary>
public sealed class SessionManager(SupabaseAuthClient auth, ISecureStore store, TimeProvider time) : ICurrentUser
{
    public const string StoreKey = "gabatair.session";
    public const string VerifierKey = "gabatair.pkce_verifier";
    /// <summary>Para qué se pidió el enlace (como supabase-js, que guarda «PASSWORD_RECOVERY» junto al verifier): el retorno <c>gabatair://auth/callback?code=…</c> no dice si es de recuperación.</summary>
    public const string FlowKey = "gabatair.pkce_flow";
    private const string RecoveryFlow = "recovery";
    private const string SignUpFlow = "signup";
    public static readonly TimeSpan RenewBefore = TimeSpan.FromSeconds(60);

    private readonly SemaphoreSlim gate = new(1, 1);
    private Task<Session?>? refreshing;
    private Session? current;
    private Session? pendingRecovery;
    private bool entryPending;
    private bool loaded;

    /// <summary>Se dispara al iniciar o perder la sesión (la interfaz vuelve a la pantalla de acceso).</summary>
    public event Action<bool>? SignedInChanged;
    /// <summary>La última salida de sesión la causó el servidor de autenticación (la renovación fue rechazada), no el usuario.</summary>
    public bool EndedByServer { get; private set; }

    public Session? Current => current;
    public string? Sub => current?.Claims.Subject;
    private int epoch;
    private CancellationTokenSource epochSource = new();
    private string? epochSub;
    public int Epoch => Volatile.Read(ref epoch);
    public CancellationToken EpochToken => epochSource.Token;
    /// <summary>Sube la época y cancela lo que estaba en curso: al cerrar sesión o al entrar con otra cuenta.</summary>
    private void NextEpoch()
    {
        Interlocked.Increment(ref epoch);
        var old = Interlocked.Exchange(ref epochSource, new CancellationTokenSource());
        try { old.Cancel(); } catch (AggregateException) { /* un oyente falló: ya no importa */ }
    }
    public bool IsSignedIn => current is not null;
    /// <summary>Hay una sesión de recuperación canjeada que espera la contraseña nueva. Vive solo en memoria: no se guarda ni cuenta como sesión abierta hasta definirla.</summary>
    public bool HasPendingRecovery => pendingRecovery is not null;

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
        await store.SetAsync(FlowKey, SignUpFlow).ConfigureAwait(false);
        var session = await auth.SignUpAsync(email, password, Pkce.ChallengeFor(verifier), ct).ConfigureAwait(false);
        if (session is null) return false;
        await AdoptAsync(session).ConfigureAwait(false);
        return true;
    }

    public async Task RecoverPasswordAsync(string email, CancellationToken ct = default)
    {
        var verifier = Pkce.NewVerifier();
        await store.SetAsync(VerifierKey, verifier).ConfigureAwait(false);
        await store.SetAsync(FlowKey, RecoveryFlow).ConfigureAwait(false);
        await auth.RecoverAsync(email, Pkce.ChallengeFor(verifier), ct).ConfigureAwait(false);
    }

    public Task ResendVerificationAsync(string email, CancellationToken ct = default) => auth.ResendVerificationAsync(email, ct);

    /// <summary>
    /// Vuelta del enlace del correo: <c>gabatair://auth/callback?code=…</c>. Canjea el código con el verifier guardado y descarta el verifier.
    /// Si el enlace era de RECUPERACIÓN (la app lo pidió así, o el enlace trae <c>type=recovery</c>), NO abre la sesión: la guarda en memoria y devuelve
    /// <see cref="CallbackOutcome.PasswordRecovery"/>; la sesión se abre al definir la contraseña nueva (<see cref="SetNewPasswordAsync"/>).
    /// </summary>
    public async Task<CallbackOutcome> HandleCallbackAsync(Uri callback, CancellationToken ct = default)
    {
        if (!string.Equals(callback.Scheme, "gabatair", StringComparison.OrdinalIgnoreCase) || !string.Equals(callback.Host, "auth", StringComparison.OrdinalIgnoreCase) || callback.AbsolutePath != "/callback") return CallbackOutcome.Ignored;
        var query = ParseQuery(callback.Query);
        var code = query.GetValueOrDefault("code");
        var verifier = await store.GetAsync(VerifierKey).ConfigureAwait(false);
        if (string.IsNullOrEmpty(code) || string.IsNullOrEmpty(verifier)) return CallbackOutcome.Ignored;
        var recovery = await store.GetAsync(FlowKey).ConfigureAwait(false) == RecoveryFlow || query.GetValueOrDefault("type") == "recovery";
        var session = await auth.ExchangeCodeAsync(code, verifier, ct).ConfigureAwait(false);
        store.Remove(VerifierKey); store.Remove(FlowKey);
        if (recovery) { pendingRecovery = session; return CallbackOutcome.PasswordRecovery; }
        await AdoptAsync(session).ConfigureAwait(false);
        return CallbackOutcome.SignedIn;
    }

    /// <summary>
    /// Define la contraseña nueva con la sesión del enlace de recuperación (Supabase <c>PUT /auth/v1/user</c>) y, solo si Supabase la acepta, abre la sesión.
    /// Si falla (contraseña débil, igual a la anterior, red) la sesión de recuperación se conserva para reintentar; si el enlace venció se descarta.
    /// </summary>
    public async Task SetNewPasswordAsync(string newPassword, CancellationToken ct = default)
    {
        var session = pendingRecovery ?? throw new AuthException(AuthFailure.LinkExpired, "El enlace venció o ya se usó. Solicita uno nuevo.");
        try { await auth.UpdatePasswordAsync(session.AccessToken, newPassword, ct).ConfigureAwait(false); }
        catch (AuthException ex) when (ex.Failure is AuthFailure.LinkExpired or AuthFailure.InvalidGrant) { pendingRecovery = null; throw; }
        pendingRecovery = null;
        await AdoptAsync(session, notify: false).ConfigureAwait(false); // la sesión queda abierta y guardada; la interfaz entra cuando el usuario confirma (EnterAfterRecovery)
        entryPending = true;
    }

    /// <summary>El usuario confirmó que la contraseña cambió: la interfaz pasa a «con sesión» (cabecera, inicio).</summary>
    public void EnterAfterRecovery()
    {
        if (!entryPending) return;
        entryPending = false;
        SignedInChanged?.Invoke(true);
    }

    /// <summary>El usuario abandona la pantalla de la contraseña nueva: la sesión de recuperación se descarta (no se guardó).</summary>
    public void CancelRecovery() => pendingRecovery = null;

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
            EndedByServer = true;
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
        current = null; pendingRecovery = null; store.Remove(StoreKey); store.Remove(VerifierKey); store.Remove(FlowKey);
        epochSub = null; NextEpoch();
        SignedInChanged?.Invoke(false);
        return Task.CompletedTask;
    }

    private async Task AdoptAsync(Session session, bool notify = true)
    {
        EndedByServer = false;
        current = session;
        if (current.Claims.Subject != epochSub) { if (epochSub is not null) NextEpoch(); epochSub = current.Claims.Subject; } // otra cuenta sin cerrar sesión: nueva época
        await store.SetAsync(StoreKey, System.Text.Json.JsonSerializer.Serialize(session)).ConfigureAwait(false);
        if (notify) SignedInChanged?.Invoke(true);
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
