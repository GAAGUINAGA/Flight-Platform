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
		timer.Tick += (_, _) => { try { viewModel.Hold.Tick(); } catch (Exception ex) { Core.Common.Guard.Report(ex, "cronómetro"); } };
		timer.Start();
		await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(), "PaymentPage.OnAppearing");
	}

	protected override void OnDisappearing()
	{
		base.OnDisappearing();
		timer?.Stop();
	}
}
