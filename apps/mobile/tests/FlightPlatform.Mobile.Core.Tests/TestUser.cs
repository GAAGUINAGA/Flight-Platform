using FlightPlatform.Mobile.Core.Auth;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>Un usuario de prueba con la misma semántica de época que <c>SessionManager</c>: cerrar sesión o cambiar de cuenta sube la época y cancela lo que estaba en curso.</summary>
public sealed class TestUser(string? sub = null) : ICurrentUser
{
    private CancellationTokenSource source = new();
    public string? Sub { get; set; } = sub;
    public int Epoch { get; private set; }
    public CancellationToken EpochToken => source.Token;
    private void Next() { Epoch++; var old = source; source = new CancellationTokenSource(); old.Cancel(); }
    public void SignOut() { Sub = null; Next(); }
    /// <summary>Inicia sesión: otra cuenta (o volver a entrar tras cerrar sesión) abre una época nueva; renovar el token de la misma cuenta no.</summary>
    public void SignIn(string newSub) { if (Sub is not null && Sub != newSub) Next(); Sub = newSub; }
}
