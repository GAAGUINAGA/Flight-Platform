using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Un tramo del buscador: origen y destino elegidos de la lista de aeropuertos (nunca texto libre) y su fecha.</summary>
public sealed partial class LegViewModel(IReadOnlyList<AirportInfo> airports, Action<LegViewModel> changed, Action<LegViewModel> removeRequested) : ObservableObject
{
    public IReadOnlyList<AirportInfo> Airports { get; } = airports;

    [ObservableProperty] private AirportInfo? origin;
    [ObservableProperty] private AirportInfo? destination;
    [ObservableProperty] private DateTime date = DateTime.Today;
    [ObservableProperty] private DateTime minimumDate = DateTime.Today;
    [ObservableProperty] private string title = string.Empty;
    /// <summary>En ida y vuelta el regreso es siempre el tramo inverso: no se eligen origen ni destino.</summary>
    [ObservableProperty] private bool showRoute = true;
    /// <summary>Intercambiar origen y destino (como en la web; no en multidestino).</summary>
    [ObservableProperty] private bool showSwap;
    [ObservableProperty] private bool canRemove;
    /// <summary>En multidestino cada tramo va en su recuadro con la leyenda «Tramo n» (como en la web); en los otros tipos de viaje los campos van sueltos.</summary>
    [ObservableProperty] private bool grouped;
    /// <summary>Etiqueta de la fecha: «Ida», «Vuelta» o «Fecha» (multidestino), como en la web.</summary>
    [ObservableProperty] private string dateLabel = "Ida";
    [NotifyPropertyChangedFor(nameof(HasError))]
    [ObservableProperty] private string? error;

    public bool HasError => !string.IsNullOrEmpty(Error);

    partial void OnOriginChanged(AirportInfo? value) => changed(this);
    partial void OnDestinationChanged(AirportInfo? value) => changed(this);
    partial void OnDateChanged(DateTime value) => changed(this);

    [RelayCommand] private void Swap() => (Origin, Destination) = (Destination, Origin);
    [RelayCommand] private void Remove() => removeRequested(this);
}
