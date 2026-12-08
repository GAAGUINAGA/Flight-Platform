using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile;

/// <summary>La navegación de los modelos de vista de la compra, con Shell.</summary>
public sealed class ShellNavigator : INavigator
{
	public async Task GoToAsync(string route)
	{
		try { await MainThread.InvokeOnMainThreadAsync(() => Shell.Current.GoToAsync(route)); }
		catch (InvalidOperationException) { /* la navegación aún no está lista */ }
	}

	public async Task BackAsync()
	{
		try { await MainThread.InvokeOnMainThreadAsync(() => Shell.Current.GoToAsync("..")); }
		catch (InvalidOperationException) { /* no hay pantalla anterior */ }
	}
}
