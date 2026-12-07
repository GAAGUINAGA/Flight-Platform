using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile;

public partial class App : Application
{
	private readonly SessionManager session;
	private readonly AppConfig config;

	public App(SessionManager session, AppConfig config)
	{
		InitializeComponent();
		this.session = session;
		this.config = config;
		// Solo tema claro (D10): la web no tiene modo oscuro y los tokens solo definen la paleta clara.
		UserAppTheme = AppTheme.Light;
	}

	protected override Window CreateWindow(IActivationState? activationState)
	{
		var shell = new AppShell();
		var window = new Window(shell);
		// Un token de rol de servicio nunca debe estar en la app: si la configuración lo trae, la app no arranca con él.
		if (!config.IsComplete || config.LooksLikeServiceRoleKey) { window.Page = new NavigationPage(Handler?.MauiContext?.Services.GetService<ConfigMissingPage>() ?? new ConfigMissingPage()); return window; }
		session.SignedInChanged += signedIn => MainThread.BeginInvokeOnMainThread(async () =>
		{
			try { await Shell.Current.GoToAsync("//main"); } // con o sin sesión se vuelve al inicio: la web también se usa sin cuenta
			catch (InvalidOperationException) { /* la navegación aún no está lista */ }
		});
		_ = RestoreAsync(shell);
		return window;
	}

	private async Task RestoreAsync(AppShell shell)
	{
		var signedIn = false;
		try { signedIn = await session.RestoreAsync(); }
		catch (Exception ex) when (ex is not OutOfMemoryException) { /* almacenamiento ilegible: se pide iniciar sesión */ }
		// El inicio es público (como en la web): se busca sin cuenta y se inicia sesión desde la cabecera. Sin sesión guardada solo cambia el botón de la cabecera.
		// Salvo que la app se haya abierto con el enlace de recuperación y ya esté canjeado: entonces va a «Define tu nueva contraseña» (la abre MainActivity).
		if (!session.HasPendingRecovery) await MainThread.InvokeOnMainThreadAsync(async () => await shell.GoToAsync("//main"));
	}
}
