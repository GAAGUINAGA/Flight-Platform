using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class PaymentPage : ContentPage
{
	private readonly PaymentViewModel viewModel;
	private IDispatcherTimer? timer;

	public PaymentPage(PaymentViewModel viewModel)
	{
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
	}

	protected override async void OnAppearing()
	{
		base.OnAppearing();
		timer = Dispatcher.CreateTimer();
		timer.Interval = TimeSpan.FromSeconds(1);
		timer.Tick += (_, _) => viewModel.Hold.Tick();
		timer.Start();
		await viewModel.LoadAsync();
	}

	protected override void OnDisappearing()
	{
		base.OnDisappearing();
		timer?.Stop();
	}
}
