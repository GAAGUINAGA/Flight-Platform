using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

/// <summary>Acceso. Se abre desde la cabecera, el menú o el pie con <c>?mode=signin|signup|recover</c> (como «Iniciar sesión» y «Crear cuenta» de la web).</summary>
[QueryProperty(nameof(Mode), "mode")]
public partial class LoginPage : ContentPage
{
	private readonly LoginViewModel viewModel;
	private readonly Core.Purchase.PurchaseSession? purchase;

	public LoginPage(LoginViewModel viewModel, Core.Purchase.PurchaseSession? purchase = null)
	{
		this.purchase = purchase;
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
	}

	public string? Mode
	{
		set => viewModel.ApplyMode(value);
	}

	/// <summary>El acceso ya no es la puerta de la app (como en la web, se puede buscar sin cuenta): «atrás» vuelve al buscador en vez de salir.</summary>
	protected override bool OnBackButtonPressed()
	{
		if (purchase is not null) { purchase.AwaitingLogin = false; purchase.ResumeRoute = null; } // no entró: la compra que esperaba ya no continúa sola
		_ = AppNav.ToSearchAsync();
		return true;
	}
}
