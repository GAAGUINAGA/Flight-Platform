using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Controls;

public partial class BrandHeader : ContentView
{
	public BrandHeader()
	{
		InitializeComponent();
		BindingContext = IPlatformApplication.Current?.Services.GetService<HeaderViewModel>();
	}

	private async void OnLogoTapped(object? sender, TappedEventArgs e) => await AppNav.ToSearchAsync();
	private async void OnLoginClicked(object? sender, EventArgs e) => await AppNav.ToLoginAsync();
}
