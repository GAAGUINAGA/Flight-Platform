using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile.Controls;

public partial class MenuDrawer : ContentView
{
	public MenuDrawer()
	{
		InitializeComponent();
		BindingContext = IPlatformApplication.Current?.Services.GetService<HeaderViewModel>();
	}

	private async Task GoAsync(Func<Task> navigate)
	{
		(BindingContext as HeaderViewModel)?.CloseMenuCommand.Execute(null);
		await navigate();
	}

	private async void OnSearchTapped(object? sender, TappedEventArgs e) => await GoAsync(AppNav.ToSearchAsync);
	private async void OnHomeTapped(object? sender, TappedEventArgs e) => await GoAsync(AppNav.ToHomeAsync);
	private async void OnTripsTapped(object? sender, TappedEventArgs e) => await GoAsync(AppNav.ToTripsAsync);
	private async void OnStatusTapped(object? sender, TappedEventArgs e) => await GoAsync(AppNav.ToStatusAsync);
	private async void OnAccountTapped(object? sender, TappedEventArgs e) => await GoAsync(AppNav.ToAccountAsync);
	private async void OnLoginTapped(object? sender, TappedEventArgs e) => await GoAsync(() => AppNav.ToLoginAsync());
	private async void OnSignUpTapped(object? sender, TappedEventArgs e) => await GoAsync(() => AppNav.ToLoginAsync(true));
	private async void OnRecoverTapped(object? sender, TappedEventArgs e) => await GoAsync(AppNav.ToRecoverAsync);
}
