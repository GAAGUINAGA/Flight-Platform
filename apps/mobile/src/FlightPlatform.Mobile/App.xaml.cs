using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Common;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile;

public partial class App : Application
{
	private readonly SessionManager session;
	private readonly AppConfig config;
	private readonly PurchaseSession purchase;
	private readonly PurchaseService purchaseService;

	public App(SessionManager session, AppConfig config, PurchaseSession purchase, PurchaseService purchaseService)
	{
		InitializeComponent();
		this.session = session;
		this.config = config;
		this.purchase = purchase;
		this.purchaseService = purchaseService;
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
			// Los pases guardados son de UNA cuenta: al cerrar sesión se borran todos; al entrar otra cuenta, los de las demás (D13).
			try { var store = IPlatformApplication.Current?.Services.GetService<Core.Passes.OfflinePassStore>(); if (store is not null) await (signedIn ? store.PurgeAllAsync(session.Sub) : store.PurgeAllAsync()); }
			catch (Exception ex) { Core.Common.Guard.Report(ex, "purga de pases"); }
			try
			{
				// La sesión terminó EN MEDIO de la compra (la renovación fue rechazada): no se pierde el sitio. Se recuerda la pantalla y se pide iniciar sesión.
				if (!signedIn && session.EndedByServer && purchase.Active && !purchase.AwaitingLogin)
				{
					purchase.ResumeRoute = Shell.Current.CurrentState.Location.OriginalString; purchase.AwaitingLogin = true;
					await Shell.Current.GoToAsync(Routes.Login);
					return;
				}
				if (!signedIn && purchase.AwaitingLogin) return; // ya está en Acceso para retomar la compra
				// Cerró sesión a propósito (no la perdió): la compra y sus intenciones se borran de este dispositivo.
				if (!signedIn) purchaseService.DiscardLocal();
				// Volvió de Acceso con OTRA cuenta: se borran el borrador y la intención SIN mostrarlos y se vuelve a la búsqueda.
				var resumeAllowed = !signedIn || !purchase.Active || purchaseService.ResumeAllowedFor(session.Sub); // también si entró otra cuenta SIN cerrar sesión antes (p. ej. el enlace de recuperación)
				await Shell.Current.GoToAsync("//main"); // con o sin sesión se vuelve al inicio: la web también se usa sin cuenta
				// La compra exige sesión: si el usuario entró para comprar, vuelve a donde estaba (la oferta elegida o el paso en que se perdió la sesión).
				if (signedIn && resumeAllowed && purchase.AwaitingLogin && purchase.Active) { var resume = purchase.ResumeRoute ?? Routes.Offer; purchase.AwaitingLogin = false; purchase.ResumeRoute = null; await Shell.Current.GoToAsync(resume); }
			}
			catch (InvalidOperationException) { /* la navegación aún no está lista */ }
			if (signedIn) _ = ResolvePendingPurchaseAsync();
		});
		window.Resumed += (_, _) => _ = ResolvePendingPurchaseAsync(); // al reanudar la app: una compra sin resolver se verifica con E09 (hold ORIGINAL)
		_ = RestoreAsync(shell);
		_ = Task.Run(async () => { try { var store = IPlatformApplication.Current?.Services.GetService<Core.Passes.OfflinePassStore>(); if (store is not null) await store.PurgeExpiredAsync(); } catch (Exception ex) { Core.Common.Guard.Report(ex, "pases vencidos"); } });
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
		if (signedIn) await ResolvePendingPurchaseAsync(); // al abrir la app: si la anterior se cerró con un pago sin respuesta, se verifica ANTES de dejar comprar otra
	}

	/// <summary>Resuelve la compra sin resolver de esta cuenta (E09 con el hold original). Nunca envía otro pago; si se aplicó, avisa.</summary>
	private async Task ResolvePendingPurchaseAsync()
	{
		try
		{
			var result = await purchaseService.ResolvePendingAsync();
			if (result.Kind == ResolveKind.ConfirmedWithDetail) await MainThread.InvokeOnMainThreadAsync(async () => await Shell.Current.GoToAsync(Routes.Confirmation));
			else if (result.Kind == ResolveKind.ConfirmedWithoutDetail && result.Message is { } message)
				await MainThread.InvokeOnMainThreadAsync(async () => { if (Windows.FirstOrDefault()?.Page is { } page) await page.DisplayAlertAsync("Tu compra", message, "Entendido"); });
		}
		catch (Exception ex) when (ex is not OutOfMemoryException) { /* sin red u otra cosa: se reintenta al reanudar o al intentar comprar */ }
	}
}
