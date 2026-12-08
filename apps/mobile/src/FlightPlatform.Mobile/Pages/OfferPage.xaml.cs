using FlightPlatform.Mobile.Core.ViewModels;

namespace FlightPlatform.Mobile;

public partial class OfferPage : ContentPage
{
	private readonly OfferViewModel viewModel;

	public OfferPage(OfferViewModel viewModel)
	{
		InitializeComponent();
		this.viewModel = viewModel;
		BindingContext = viewModel;
	}

	protected override async void OnAppearing()
	{
		base.OnAppearing();
		await Core.Common.Guard.RunAsync(() => viewModel.LoadAsync(), "OfferPage.OnAppearing");
	}
}
