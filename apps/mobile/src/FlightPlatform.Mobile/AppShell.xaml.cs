namespace FlightPlatform.Mobile;

public partial class AppShell : Shell
{
	public AppShell()
	{
		InitializeComponent();
		// La compra se apila sobre el buscador: «atrás» vuelve al paso anterior.
		Routing.RegisterRoute(Core.Purchase.Routes.Offer, typeof(OfferPage));
		Routing.RegisterRoute(Core.Purchase.Routes.Passenger, typeof(PassengerPage));
		Routing.RegisterRoute(Core.Purchase.Routes.Payment, typeof(PaymentPage));
		Routing.RegisterRoute(Core.Purchase.Routes.Confirmation, typeof(ConfirmationPage));
	}
}
