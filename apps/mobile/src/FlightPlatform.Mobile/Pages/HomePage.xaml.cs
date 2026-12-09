using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class HomePage : ContentPage
{
	private readonly HomeViewModel viewModel;
	public HomePage(HomeViewModel viewModel) { InitializeComponent(); this.viewModel = viewModel; BindingContext = viewModel; State.BindingContext = viewModel; }
	protected override async void OnAppearing() { base.OnAppearing(); await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(), "HomePage.OnAppearing"); }
	private async void OnRetry(object? sender, EventArgs e) => await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(), "HomePage.Retry");
}
