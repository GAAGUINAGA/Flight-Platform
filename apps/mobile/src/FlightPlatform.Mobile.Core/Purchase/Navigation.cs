namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Rutas de la compra (se apilan sobre el buscador, así «atrás» vuelve a la pantalla anterior).</summary>
public static class Routes
{
    public const string Offer = "purchase/offer";
    public const string Passenger = "purchase/passenger";
    public const string Payment = "purchase/payment";
    public const string Confirmation = "purchase/confirmation";
    public const string Search = "//main";
    public const string Login = "//login?mode=signin";
    public static string PassengerAt(int index) => $"{Passenger}?index={index}";
}

/// <summary>La navegación desde los modelos de vista (los implementa la app con Shell; las pruebas, con un doble).</summary>
public interface INavigator
{
    Task GoToAsync(string route);
    /// <summary>Quita la pantalla actual y vuelve a la anterior.</summary>
    Task BackAsync();
}
