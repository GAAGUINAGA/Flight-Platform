using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class TripsPage : ContentPage
{
	private readonly TripsViewModel viewModel;
	public TripsPage(TripsViewModel viewModel) { InitializeComponent(); this.viewModel = viewModel; BindingContext = viewModel; State.BindingContext = viewModel; }
	protected override async void OnAppearing() { base.OnAppearing(); await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(), "TripsPage.OnAppearing"); }
	private async void OnRetry(object? sender, EventArgs e) => await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(), "TripsPage.Retry");
}
