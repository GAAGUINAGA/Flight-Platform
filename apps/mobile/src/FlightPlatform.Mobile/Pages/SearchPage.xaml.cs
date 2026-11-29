using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class SearchPage : ContentPage
{
	public SearchPage(SearchViewModel viewModel)
	{
		InitializeComponent();
		BindingContext = viewModel;
	}

	/// <summary>La lista de aeropuertos (E25) se pide al abrir la pantalla; si ya está cargada no se vuelve a pedir.</summary>
	protected override async void OnAppearing()
	{
		base.OnAppearing();
		if (BindingContext is SearchViewModel viewModel) await viewModel.LoadAirportsAsync();
	}
}
