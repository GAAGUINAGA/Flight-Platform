using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

/// <summary>Contraseña nueva tras el enlace de recuperación. Se abre desde <see cref="AppNav.ToNewPasswordAsync"/>, no desde el menú.</summary>
public partial class NewPasswordPage : ContentPage
{
	private readonly NewPasswordViewModel viewModel;

	public NewPasswordPage(NewPasswordViewModel viewModel)
	{
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
	}

	protected override void OnAppearing()
	{
		base.OnAppearing();
		viewModel.Open();
	}

	private void OnCancel(object? sender, EventArgs e)
	{
		viewModel.CancelCommand.Execute(null);
		_ = AppNav.ToLoginAsync();
	}

	private void OnRequestNewLink(object? sender, EventArgs e) => _ = AppNav.ToRecoverAsync();

	/// <summary>«Atrás» abandona el cambio igual que «Cancelar» (la sesión de recuperación se descarta).</summary>
	protected override bool OnBackButtonPressed()
	{
		OnCancel(null, EventArgs.Empty);
		return true;
	}
}
