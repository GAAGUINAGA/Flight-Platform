using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class SearchPage : ContentPage
{
	private readonly SearchViewModel viewModel;

	public SearchPage(SearchViewModel viewModel)
	{
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
		// «Buscar desde …» rellena el buscador: la pantalla sube hasta la tarjeta del formulario (la web hace scrollIntoView).
		viewModel.PrefillApplied += () => MainThread.BeginInvokeOnMainThread(async () => await Scroller.ScrollToAsync(FormCard, ScrollToPosition.Center, true));
	}

	/// <summary>La lista de aeropuertos (E25) se pide al abrir la pantalla; si ya está cargada no se vuelve a pedir.</summary>
	protected override async void OnAppearing()
	{
		base.OnAppearing();
		await viewModel.LoadAirportsAsync();
	}

	protected override void OnSizeAllocated(double width, double height)
	{
		base.OnSizeAllocated(width, height);
		// Ancho útil de una tarjeta de destino: el de la pantalla menos los 16 de cada lado y el borde de 1 de la tarjeta.
		viewModel.SetFeaturedCardWidth(width - 32 - 2);
	}

	public Task ScrollToTopAsync() => Scroller.ScrollToAsync(0, 0, true);

	/// <summary>Al salir de un recuadro numérico se normaliza lo escrito (vacío → 0, «007» → 7), como lo muestra la web.</summary>
	private void OnCountUnfocused(object? sender, FocusEventArgs e) => viewModel.NormalizeCounts();
}
