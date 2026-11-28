using System.Collections.ObjectModel;
using System.Globalization;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Una oferta lista para dibujar (solo texto; los ids para reservar quedan en <see cref="Offer"/>).</summary>
public sealed record OfferRow(string OfferId, string Route, string Times, string Details, string Price, Offer Offer);

public static class Texts
{
    public const string Waking = "Estamos despertando el servicio. La primera vez puede tardar hasta un minuto.";
    public const string NoResults = "No encontramos vuelos para esa fecha. Prueba con otra.";
}

/// <summary>Búsqueda de vuelos a través del BFF, con la espera por arranque en frío (§2.8) en lugar de un error.</summary>
public sealed partial class SearchViewModel(IBffClient bff, ReadRunner runner, TimeProvider time) : ObservableObject
{
    [ObservableProperty] private string origin = "UIO";
    [ObservableProperty] private string destination = "GYE";
    [ObservableProperty] private DateTime departureDate = DateTime.Today.AddDays(7);
    [ObservableProperty] private int adults = 1;
    [NotifyPropertyChangedFor(nameof(ShowSkeleton))]
    [NotifyPropertyChangedFor(nameof(ShowWakingMessage))]
    [NotifyPropertyChangedFor(nameof(IsLoading))]
    [ObservableProperty] private LoadStage stage = LoadStage.Idle;
    [NotifyPropertyChangedFor(nameof(HasError))]
    [ObservableProperty] private string? errorMessage;
    [ObservableProperty] private bool canRetry;
    [NotifyPropertyChangedFor(nameof(HasValidationMessage))]
    [ObservableProperty] private string? validationMessage;
    [NotifyPropertyChangedFor(nameof(HasEmpty))]
    [ObservableProperty] private string? emptyMessage;

    public ObservableCollection<OfferRow> Results { get; } = [];
    public bool IsLoading => Stage is LoadStage.Loading or LoadStage.Skeleton or LoadStage.WakingMessage or LoadStage.Retrying;
    public bool ShowSkeleton => Stage is LoadStage.Skeleton or LoadStage.WakingMessage or LoadStage.Retrying;
    public bool ShowWakingMessage => Stage is LoadStage.WakingMessage or LoadStage.Retrying;
    public bool HasError => !string.IsNullOrEmpty(ErrorMessage);
    public bool HasValidationMessage => !string.IsNullOrEmpty(ValidationMessage);
    public bool HasEmpty => !string.IsNullOrEmpty(EmptyMessage);
    public string WakingText => Texts.Waking;

    private CancellationTokenSource? cancel;

    /// <summary>Validaciones de FORMA: IATA de 3 letras, origen distinto de destino, fecha no pasada, 1 a 9 adultos.</summary>
    public string? Validate()
    {
        if (!ShapeRules.IsIata(Origin) || !ShapeRules.IsIata(Destination)) return "Escribe el código de 3 letras de origen y destino (por ejemplo UIO).";
        if (string.Equals(ShapeRules.NormalizeIata(Origin), ShapeRules.NormalizeIata(Destination), StringComparison.Ordinal)) return "El origen y el destino deben ser distintos.";
        if (DateOnly.FromDateTime(DepartureDate) < DateOnly.FromDateTime(time.GetLocalNow().DateTime)) return "Elige una fecha de hoy en adelante.";
        if (Adults is < 1 or > 9) return "Elige entre 1 y 9 adultos.";
        return null;
    }

    [RelayCommand]
    private async Task SearchAsync()
    {
        ValidationMessage = Validate();
        if (ValidationMessage is not null) return;
        cancel?.Cancel();
        cancel = new CancellationTokenSource();
        var token = cancel.Token;
        ErrorMessage = null; EmptyMessage = null; CanRetry = false; Results.Clear();
        var date = DateOnly.FromDateTime(DepartureDate).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var request = new SearchRequest([new(ShapeRules.NormalizeIata(Origin), ShapeRules.NormalizeIata(Destination), date)], new PassengerCounts(Adults));
        var correlation = Guid.NewGuid().ToString(); // una búsqueda = una intención de negocio
        var progress = new Progress<LoadStage>(value => { if (!token.IsCancellationRequested) Stage = value; });
        try
        {
            var response = await runner.RunAsync(ct => bff.SearchAsync(request, correlation, ct), progress, token).ConfigureAwait(true);
            foreach (var offer in response.Offers) Results.Add(OfferFormatter.Row(offer));
            if (Results.Count == 0) EmptyMessage = Texts.NoResults;
            Stage = LoadStage.Idle;
        }
        catch (OperationCanceledException) { Stage = LoadStage.Idle; }
        catch (BffException ex)
        {
            Stage = LoadStage.Failed;
            CanRetry = ex.Retryable || ex.Warming;
            ErrorMessage = ex.Warming ? "El servicio sigue despertando. Intenta de nuevo en unos segundos." : ex.Message;
        }
    }

    [RelayCommand] private void Cancel() { cancel?.Cancel(); Stage = LoadStage.Idle; }
}

public static class OfferFormatter
{
    public static OfferRow Row(Offer offer)
    {
        var itinerary = offer.Itineraries.FirstOrDefault();
        var first = itinerary?.Segments.FirstOrDefault();
        var last = itinerary?.Segments.LastOrDefault();
        var route = first is null || last is null ? offer.OfferId : $"{first.Departure.IataCode} → {last.Arrival.IataCode}";
        // La hora se muestra con el desfase que trae el propio dato (la hora del aeropuerto), no el del teléfono.
        var times = first is null || last is null ? string.Empty : $"{first.Departure.At:HH:mm} → {last.Arrival.At:HH:mm}";
        var stops = itinerary is null ? string.Empty : itinerary.StopsCount == 0 ? "Directo" : itinerary.StopsCount == 1 ? "1 escala" : $"{itinerary.StopsCount} escalas";
        var airline = offer.Airline?.Name is { } name ? $" · {name}" : string.Empty;
        var details = itinerary is null ? string.Empty : $"{Duration(itinerary.TotalDurationMinutes)} · {stops}{airline}";
        return new OfferRow(offer.OfferId, route, times, details, $"{offer.GrandTotal.Currency} {offer.GrandTotal.Total}", offer);
    }

    public static string Duration(int minutes) => minutes >= 60 ? $"{minutes / 60} h {minutes % 60:00} min" : $"{minutes} min";
}
