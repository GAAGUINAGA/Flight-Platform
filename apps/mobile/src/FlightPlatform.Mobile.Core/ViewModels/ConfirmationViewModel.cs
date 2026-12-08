using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

public sealed record ConfirmationSegment(string Flight, string Route, string Times);
public sealed record ConfirmationPassenger(string Name, string Document);

/// <summary>Confirmación con el PNR (la web: <c>ConfirmationPage</c>). El documento solo se muestra enmascarado.</summary>
public sealed partial class ConfirmationViewModel(PurchaseSession session, INavigator nav, Auth.ICurrentUser? user = null) : ObservableObject
{
    public ObservableCollection<ConfirmationSegment> Segments { get; } = [];
    public ObservableCollection<ConfirmationPassenger> Passengers { get; } = [];
    [NotifyPropertyChangedFor(nameof(NoBooking))]
    [ObservableProperty] private bool hasBooking;
    public bool NoBooking => !HasBooking;
    [ObservableProperty] private string heading = "";
    [ObservableProperty] private string message = "";
    [ObservableProperty] private string pnr = "";
    [ObservableProperty] private string statusText = "";
    [ObservableProperty] private string total = "";
    [ObservableProperty] private bool isPending;

    public static string StatusLabel(string status) => status switch
    {
        "CONFIRMED" => "Confirmada", "TICKET_ISSUING" => "Emitiendo boletos", "PENDING" or "PENDING_PAYMENT" => "Pendiente", "FAILED" => "No se pudo completar",
        "CANCELLED" => "Cancelada", _ => status
    };

    public void Load()
    {
        Segments.Clear(); Passengers.Clear(); Pnr = ""; Total = ""; StatusText = ""; Heading = ""; Message = ""; IsPending = false; // nada de una reserva anterior queda a la vista
        // La reserva solo se muestra a la cuenta dueña: otra cuenta (o ninguna) nunca ve el PNR ni los nombres de los pasajeros.
        var result = user is null || session.CompletedOwner == user.Sub ? session.Completed : null;
        HasBooking = result is not null;
        if (result is null) return;
        var booking = result.Booking;
        IsPending = result.Outcome == "PENDING";
        Heading = IsPending ? "Tu reserva está en proceso" : "¡Reserva confirmada!";
        Message = IsPending ? "Recibimos tu pago y estamos emitiendo tus boletos. Guarda tu código de reserva." : "Tu compra se realizó con éxito. Guarda tu código de reserva.";
        Pnr = booking.Pnr; StatusText = StatusLabel(booking.Status); Total = Pricing.Format(booking.GrandTotal);
        var local = session.CompletedOffer?.Itineraries.SelectMany(i => i.Segments).ToDictionary(s => s.SegmentId);
        foreach (var segment in booking.Itineraries?.SelectMany(i => i.Segments) ?? [])
        {
            // Las horas son las de cada aeropuerto (la oferta las trae con su zona); sin la oferta se muestra la hora universal.
            string Time(BookingEndpoint e, FlightEndpoint? local) => (local?.At ?? e.At).ToString(local is null ? "dd/MM/yyyy HH:mm 'UTC'" : "dd/MM/yyyy HH:mm", System.Globalization.CultureInfo.InvariantCulture);
            var l = local?.GetValueOrDefault(segment.SegmentId);
            Segments.Add(new ConfirmationSegment(segment.FlightNumber, $"{segment.Departure.IataCode} → {segment.Arrival.IataCode}", $"{Time(segment.Departure, l?.Departure)} → {Time(segment.Arrival, l?.Arrival)}"));
        }
        foreach (var p in booking.Passengers ?? []) Passengers.Add(new ConfirmationPassenger($"{p.FirstName} {p.LastName}", p.DocumentNumberMasked));
    }

    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task HomeAsync() => nav.GoToAsync(Routes.Search);
}
