using System.Net;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>Cabecera y menú de la marca: «Iniciar sesión» o «Cerrar sesión» según la sesión, y el menú que abre y cierra.</summary>
public class HeaderViewModelTests
{
    private static (HeaderViewModel Header, SessionManager Session, MemoryStore Store, Microsoft.Extensions.Time.Testing.FakeTimeProvider Time) Make()
    {
        var time = T.Time(); var store = new MemoryStore();
        var handler = new ScriptedHandler((_, _) => T.Json(HttpStatusCode.OK, "{}"));
        var session = new SessionManager(new SupabaseAuthClient(new HttpClient(handler), T.Config(), time), store, time);
        return (new HeaderViewModel(session), session, store, time);
    }

    [Fact]
    public async Task TheHeaderShowsSignInWithoutASessionAndSignOutWithOne()
    {
        var (header, session, store, time) = Make();
        Assert.True(header.IsSignedOut); Assert.False(header.IsSignedIn);
        var changed = new List<string?>(); header.PropertyChanged += (_, e) => changed.Add(e.PropertyName);
        await store.SetAsync(SessionManager.StoreKey, JsonSerializer.Serialize(T.SessionAt(time, 600)));
        await session.RestoreAsync();
        Assert.True(header.IsSignedIn); Assert.False(header.IsSignedOut);
        Assert.Contains(nameof(HeaderViewModel.IsSignedIn), changed); Assert.Contains(nameof(HeaderViewModel.IsSignedOut), changed);
    }

    [Fact]
    public async Task SigningOutFromTheHeaderClosesTheMenuAndClearsTheSession()
    {
        var (header, session, store, time) = Make();
        await store.SetAsync(SessionManager.StoreKey, JsonSerializer.Serialize(T.SessionAt(time, 600)));
        await session.RestoreAsync();
        header.OpenMenuCommand.Execute(null); Assert.True(header.MenuOpen);
        await header.SignOutCommand.ExecuteAsync(null);
        Assert.False(header.MenuOpen); Assert.True(header.IsSignedOut); Assert.False(session.IsSignedIn);
    }

    [Fact]
    public void TheMenuOpensAndCloses()
    {
        var (header, _, _, _) = Make();
        Assert.False(header.MenuOpen);
        header.OpenMenuCommand.Execute(null); Assert.True(header.MenuOpen);
        header.CloseMenuCommand.Execute(null); Assert.False(header.MenuOpen);
    }
}
