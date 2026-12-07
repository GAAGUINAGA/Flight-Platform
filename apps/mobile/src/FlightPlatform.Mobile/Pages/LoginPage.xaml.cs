using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

/// <summary>Acceso. Se abre desde la cabecera, el menú o el pie con <c>?mode=signin|signup</c> (como «Iniciar sesión» y «Crear cuenta» de la web).</summary>
[QueryProperty(nameof(Mode), "mode")]
public partial class LoginPage : ContentPage
{
	private readonly LoginViewModel viewModel;

	public LoginPage(LoginViewModel viewModel)
	{
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
	}

	public string? Mode
	{
		set { viewModel.IsSignUp = value == "signup"; viewModel.Message = null; }
	}

	/// <summary>El acceso ya no es la puerta de la app (como en la web, se puede buscar sin cuenta): «atrás» vuelve al buscador en vez de salir.</summary>
	protected override bool OnBackButtonPressed()
	{
		_ = AppNav.ToSearchAsync();
		return true;
	}
}
