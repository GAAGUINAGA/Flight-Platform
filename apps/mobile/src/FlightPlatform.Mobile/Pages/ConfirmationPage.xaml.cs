using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class ConfirmationPage : ContentPage
{
	private readonly ConfirmationViewModel viewModel;

	public ConfirmationPage(ConfirmationViewModel viewModel)
	{
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
	}

	protected override void OnAppearing()
	{
		base.OnAppearing();
		viewModel.Load();
	}

	/// <summary>La compra ya terminó: «atrás» vuelve al inicio, no a los pasos anteriores.</summary>
	protected override bool OnBackButtonPressed()
	{
		_ = AppNav.ToSearchAsync();
		return true;
	}
}
