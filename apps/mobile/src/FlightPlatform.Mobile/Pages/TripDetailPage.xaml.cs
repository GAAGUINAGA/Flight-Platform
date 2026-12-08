using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

[QueryProperty(nameof(BookingId), "bookingId")]
public partial class TripDetailPage : ContentPage
{
	private readonly TripDetailViewModel viewModel;
	public string BookingId { get; set; } = "";
	public TripDetailPage(TripDetailViewModel viewModel) { InitializeComponent(); this.viewModel = viewModel; BindingContext = viewModel; State.BindingContext = viewModel; }
	protected override async void OnAppearing() { base.OnAppearing(); if (BookingId.Length > 0) await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(BookingId), "TripDetailPage.OnAppearing"); }
	private async void OnRetry(object? sender, EventArgs e) => await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(BookingId), "TripDetailPage.Retry");
}
