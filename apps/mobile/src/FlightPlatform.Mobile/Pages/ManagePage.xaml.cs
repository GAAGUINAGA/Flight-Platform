using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

[QueryProperty(nameof(BookingId), "bookingId")]
[QueryProperty(nameof(Section), "section")]
public partial class ManagePage : ContentPage
{
	private readonly ManageViewModel viewModel;
	public string BookingId { get; set; } = "";
	public string? Section { get; set; }
	public ManagePage(ManageViewModel viewModel) { InitializeComponent(); this.viewModel = viewModel; BindingContext = viewModel; State.BindingContext = viewModel; }
	protected override async void OnAppearing() { base.OnAppearing(); if (BookingId.Length > 0) await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(BookingId, Section), "ManagePage.OnAppearing"); }
	private async void OnRetry(object? sender, EventArgs e) => await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(BookingId, Section), "ManagePage.Retry");
}
