using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

[QueryProperty(nameof(Flight), "flight")]
[QueryProperty(nameof(Date), "date")]
public partial class FlightStatusPage : ContentPage
{
	private readonly FlightStatusViewModel viewModel;
	public string? Flight { get; set; }
	public string? Date { get; set; }
	public FlightStatusPage(FlightStatusViewModel viewModel) { InitializeComponent(); this.viewModel = viewModel; BindingContext = viewModel; }
	protected override async void OnAppearing()
	{
		base.OnAppearing();
		viewModel.Prefill(Flight, Date);
		if (!string.IsNullOrEmpty(Flight)) { var flight = Flight; Flight = null; await Core.Common.Guard.RunAsync(() => viewModel.SearchAsync(), "FlightStatusPage.OnAppearing"); }
	}
}
