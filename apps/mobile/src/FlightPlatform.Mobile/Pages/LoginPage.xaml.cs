using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class LoginPage : ContentPage
{
	public LoginPage(LoginViewModel viewModel)
	{
		InitializeComponent();
		BindingContext = viewModel;
	}
}
