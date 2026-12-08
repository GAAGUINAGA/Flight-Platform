using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

/// <summary>Una pantalla por pasajero: <c>purchase/passenger?index=N</c>. El cronómetro de la retención corre mientras la pantalla está a la vista.</summary>
[QueryProperty(nameof(Index), "index")]
public partial class PassengerPage : ContentPage
{
	private readonly PassengerViewModel viewModel;
	private IDispatcherTimer? timer;
	private int index;

	public PassengerPage(PassengerViewModel viewModel)
	{
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
	}

	public string? Index { set => index = int.TryParse(value, out var parsed) ? parsed : 0; }

	protected override async void OnAppearing()
	{
		base.OnAppearing();
		timer = Dispatcher.CreateTimer();
		timer.Interval = TimeSpan.FromSeconds(1);
		timer.Tick += (_, _) => { try { viewModel.Hold.Tick(); } catch (Exception ex) { Core.Common.Guard.Report(ex, "cronómetro"); } };
		timer.Start();
		await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(index), "PassengerPage.OnAppearing");
	}

	protected override void OnDisappearing()
	{
		base.OnDisappearing();
		timer?.Stop();
	}
}
