using System.Collections.ObjectModel;
using System.Text.RegularExpressions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.AfterSales;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Passes;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>Estado de un vuelo (E05), público: número y fecha. Se abre desde Inicio y desde el detalle con el vuelo ya escrito.</summary>
public sealed partial class FlightStatusViewModel(IBffClient bff, ReadRunner runner, TimeProvider time) : ObservableObject
{
    private static readonly Regex FlightPattern = new("^[A-Z0-9]{2,3}[0-9]{1,4}$", RegexOptions.Compiled);
    [ObservableProperty] private string flightNumber = "";
    [ObservableProperty] private string date = "";
    [ObservableProperty] private string? error;
    [ObservableProperty] private LoadStage stage = LoadStage.Idle;
    [ObservableProperty] private bool hasResult;
    [ObservableProperty] private string title = "", statusText = "", delayText = "", departure = "", arrival = "", updated = "";
    [ObservableProperty] private bool isDelayed;
    public bool IsLoading => Stage is LoadStage.Loading or LoadStage.Skeleton or LoadStage.WakingMessage or LoadStage.Retrying;
    public bool ShowWakingMessage => Stage is LoadStage.WakingMessage or LoadStage.Retrying;
    public bool HasError => !string.IsNullOrEmpty(Error);
    public string WakingText => Texts.Waking;
    partial void OnStageChanged(LoadStage value) { OnPropertyChanged(nameof(IsLoading)); OnPropertyChanged(nameof(ShowWakingMessage)); }
    partial void OnErrorChanged(string? value) => OnPropertyChanged(nameof(HasError));
    partial void OnDateChanged(string value) { var f = DateInput.Format(value); if (f != value) Date = f; }
    partial void OnFlightNumberChanged(string value) { var f = new string(value.Where(char.IsAsciiLetterOrDigit).Take(7).ToArray()).ToUpperInvariant(); if (f != value) FlightNumber = f; }

    public void Prefill(string? flight, string? isoDate)
    {
        if (!string.IsNullOrEmpty(flight)) FlightNumber = flight;
        Date = !string.IsNullOrEmpty(isoDate) ? isoDate : Date.Length > 0 ? Date : DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime).ToString("yyyy-MM-dd");
    }

    [RelayCommand]
    public async Task SearchAsync()
    {
        HasResult = false; Error = null;
        if (!FlightPattern.IsMatch(FlightNumber)) { Error = "Escribe un número de vuelo válido, por ejemplo GA101."; return; }
        if (!DateInput.TryParse(Date, out var day)) { Error = "Escribe la fecha como AAAA-MM-DD."; return; }
        var progress = new Progress<LoadStage>(value => Stage = value);
        try
        {
            var status = await runner.RunAsync(ct => bff.FlightStatusAsync(FlightNumber, day, ct), progress).ConfigureAwait(true);
            Stage = LoadStage.Idle;
            Title = $"{status.FlightNumber} · {status.Departure?.IataCode} → {status.Arrival?.IataCode}"; StatusText = TripFormat.FlightStatusLabel(status.Status);
            IsDelayed = status.Status == "DELAYED" || status.DelayMinutes is > 0;
            DelayText = status.DelayMinutes is > 0 ? $"Retraso: {status.DelayMinutes} min" : "";
            Departure = Describe("Salida", status.Departure); Arrival = Describe("Llegada", status.Arrival);
            Updated = "";
            HasResult = true;
        }
        catch (BffException ex)
        {
            Stage = LoadStage.Idle;
            Error = ex.Category == "NOT_FOUND" ? "No encontramos información de ese vuelo para esa fecha." : Texts.AsksForLongWait(ex, runner.Options.ColdRetryBudget) ? Texts.WaitBeforeRetrying(ex.RetryAfterSeconds!.Value) : ex.Warming ? "El servicio sigue despertando. Intenta de nuevo en unos segundos." : ex.Message;
        }
    }

    private static string Describe(string label, FlightStatusEndpoint? e)
        => e is null ? $"{label}: —" : $"{label}: {e.IataCode} · {TripFormat.Time(e.EstimatedAt ?? e.ScheduledAt)}" + (e.Terminal is { Length: > 0 } t ? $" · Terminal {t}" : "") + (e.Gate is { Length: > 0 } g ? $" · Puerta {g}" : "");
}

/// <summary>Un pase de abordar listo para dibujar: sus datos y el código (matriz de módulos); si el código no cabe, solo el texto.</summary>
public sealed record PassCard(string Passenger, string Flight, string Seat, string Group, string Gate, BarcodeMatrix? Code, string BarcodeText, string BarcodeType)
{
    public bool HasCode => Code is not null;
    public bool NoCode => Code is null;
}

/// <summary>
/// Check-in (E21) y pases (E22). El check-in es una escritura con el patrón de la compra: no se repite si no se supo el resultado (se verifica con E22). Si los pases no cargan después del check-in,
/// se muestra el resultado y «Ver pases» (E22) sin repetir el check-in. Los pases de una salida futura se guardan cifrados para verlos sin conexión (D13).
/// </summary>
/// <summary>Reglas del pase sin conexión; en la app todas activas. Existen para que el modelo de pruebas demuestre con una mutación que cada una hace falta.</summary>
public sealed record PassRules(bool DropOnRetirement = true);

public sealed partial class CheckInViewModel(IAfterSalesClient api, AfterSalesService service, SessionReads reads, INavigator nav, OfflinePassStore? offline = null, PassRules? passRules = null) : Loadable(reads)
{
    public string BookingId { get; private set; } = "";
    public ObservableCollection<PassCard> Passes { get; } = [];
    public EffectPanel Panel { get; } = new();
    [ObservableProperty] private string pnr = "";
    [ObservableProperty] private bool canCheckIn;
    [ObservableProperty] private bool hasPasses;
    [ObservableProperty] private bool hasBooking;
    [ObservableProperty] private bool passesNotLoaded;
    [ObservableProperty] private bool offlineMode;
    private BookingDetail? booking; private DateTimeOffset departure, arrival;

    public override void Reset() { Passes.Clear(); Pnr = ""; CanCheckIn = HasPasses = HasBooking = PassesNotLoaded = OfflineMode = false; Panel.Clear(); ErrorMessage = null; Notice = null; booking = null; }

    public async Task LoadAsync(string bookingId)
    {
        BookingId = bookingId; Reset();
        var stamp = Reads.Epoch; var sub = Reads.Sub ?? "";
        var detail = await LoadAsync(ct => api.BookingDetailAsync(bookingId, ct)).ConfigureAwait(true);
        if (Reads.Epoch != stamp) return; // otra sesión: nada de lo que llegó se publica
        if (detail is null) { await ShowOfflineAsync(sub, stamp).ConfigureAwait(true); return; }
        booking = detail.Data.Booking; Pnr = booking.Pnr; HasBooking = true;
        var segments = booking.Itineraries.SelectMany(i => i.Segments).ToList();
        departure = segments.Count == 0 ? DateTimeOffset.MinValue : segments.Min(s => s.Departure.At); arrival = segments.Count == 0 ? DateTimeOffset.MinValue : segments.Max(s => s.Arrival.At);
        CanCheckIn = booking.Offers(BookingActions.CheckIn) && detail.Data.Passes is not { Count: > 0 }; // lo que el servidor ofrece; con pases ya emitidos no hay nada que hacer
        if (service.HasUnconfirmed(AfterSalesKind.CheckIn, bookingId)) { Panel.Unconfirmed = true; Panel.Set(AfterSalesService.BlockedText, true); }
        Notice = TripFormat.DegradedNotice(detail.Degraded);
        if (detail.Data.Passes is { Count: > 0 } passes) await ShowPassesAsync(passes, stamp).ConfigureAwait(true);
        else if (detail.Data.Passes is null) { PassesNotLoaded = true; await ShowOfflineAsync(sub, stamp).ConfigureAwait(true); }
        else await DropSavedAsync(sub, stamp).ConfigureAwait(true); // el servidor devuelve la reserva SIN pases (p. ej. cancelada): lo guardado se borra YA y sin conexión no vuelve
        if (offline is not null && sub.Length > 0 && booking.Status is not (BookingStatuses.Confirmed or BookingStatuses.ChangePending)) await DropSavedAsync(sub, stamp).ConfigureAwait(true);
    }

    /// <summary>El servidor manda: sin pases (o pases invalidados) se borra la copia guardada y se quita de la pantalla.</summary>
    private async Task DropSavedAsync(string sub, int stamp)
    {
        if (offline is null || sub.Length == 0 || passRules is { DropOnRetirement: false }) return;
        await offline.DeleteAsync(sub, BookingId).ConfigureAwait(true);
        if (Reads.Epoch != stamp) return;
        Passes.Clear(); HasPasses = false; OfflineMode = false;
    }

    /// <summary>ÚNICO tratamiento de «el servidor retiró los pases»: se borra el pase guardado YA, se quita de la pantalla y se informa (nunca «no se realizó»).</summary>
    private async Task RetirePassesAsync(string sub, int stamp, string? message = null)
    {
        await DropSavedAsync(sub, stamp).ConfigureAwait(true);
        if (Reads.Epoch != stamp) return; // el mensaje es de ESTA operación: si cambió la cuenta durante el borrado, no se publica
        Passes.Clear(); HasPasses = false; OfflineMode = false; CanCheckIn = false; ErrorMessage = null; CanRetry = false;
        Panel.Unconfirmed = false; Panel.NotApplied = false; Panel.Set(message ?? AfterSalesService.PassRetiredText, true);
    }

    /// <summary>Sin conexión: los pases guardados en este teléfono (solo de una salida futura, de esta cuenta).</summary>
    private async Task ShowOfflineAsync(string sub, int stamp)
    {
        if (offline is null || sub.Length == 0) return;
        var saved = await offline.LoadAsync(sub, BookingId).ConfigureAwait(true);
        if (Reads.Epoch != stamp || Reads.Sub != sub) return; // la lectura del almacén terminó con OTRA sesión: se descarta y no se publica
        if (saved is { Count: > 0 })
        {
            Passes.Clear(); foreach (var pass in saved) Passes.Add(Card(pass));
            HasPasses = Passes.Count > 0; OfflineMode = true; ErrorMessage = null; CanRetry = true;
            Notice = "Sin conexión: se muestran los pases guardados en este teléfono.";
        }
    }

    private async Task ShowPassesAsync(IReadOnlyList<BoardingPass> passes, int stamp)
    {
        if (Reads.Epoch != stamp) return;
        Passes.Clear(); foreach (var pass in passes) Passes.Add(Card(pass));
        HasPasses = Passes.Count > 0; PassesNotLoaded = false; OfflineMode = false;
        var sub = Reads.Sub ?? "";
        if (offline is not null && sub.Length > 0 && booking is not null) await offline.SaveAsync(sub, BookingId, passes, departure, arrival, booking.Pnr).ConfigureAwait(true);
    }

    private PassCard Card(BoardingPass pass)
    {
        var who = booking?.Passengers.FirstOrDefault(p => p.PassengerId == pass.PassengerId); var segment = booking?.Itineraries.SelectMany(i => i.Segments).FirstOrDefault(s => s.SegmentId == pass.SegmentId);
        return new PassCard(who is null ? "" : $"{who.FirstName} {who.LastName}", segment is null ? "" : $"{segment.FlightNumber} · {TripFormat.SegmentRoute(segment)} · {TripFormat.Time(segment.Departure.At)}", pass.Seat,
            pass.BoardingGroup ?? "—", pass.Gate ?? "—", QrCodes.Encode(pass.Barcode, pass.BarcodeType), pass.Barcode, pass.BarcodeType);
    }

    [RelayCommand]
    private async Task CheckInAsync()
    {
        if (Panel.Busy || !(CanCheckIn || Panel.NotApplied)) return;
        Panel.Busy = true; Panel.Set(null);
        var stamp = Reads.Epoch;
        try
        {
            var result = await service.CheckInAsync(BookingId).ConfigureAwait(true);
            if (Reads.Epoch != stamp) return;
            if (result.Kind == EffectKind.PassRetired || result.Kind == EffectKind.Rejected && BoardingPassRetirement.Is(result.Error)) { await RetirePassesAsync(Reads.Sub ?? "", stamp).ConfigureAwait(true); return; }
            var done = Panel.Apply(result, "Check-in completado.", "Tu check-in se está procesando.");
            if (result.Payload is CheckInResponse response)
            {
                CanCheckIn = false;
                if (response.Data.Passes is { Count: > 0 } passes) await ShowPassesAsync(passes, stamp).ConfigureAwait(true);
                else { PassesNotLoaded = true; Panel.Set("Hiciste el check-in. No pudimos cargar tus pases: toca «Ver pases».", true); }
                if (response.Degraded.Count > 0 && Notice is null) Notice = TripFormat.DegradedNotice(response.Degraded);
                if (response.Data.CheckIn.Passengers.Any(p => p.Status != "CHECKED_IN")) Panel.Set("El check-in no se completó para todos los pasajeros. Revisa tus pases.", true);
            }
            else if (done) await LoadAsync(BookingId).ConfigureAwait(true);
        }
        finally { Panel.Busy = false; }
    }

    /// <summary>«Ver pases»: E22, sin repetir el check-in.</summary>
    [RelayCommand]
    private async Task LoadPassesAsync()
    {
        var stamp = Reads.Epoch; var sub = Reads.Sub ?? "";
        var response = await LoadAsync(ct => api.BoardingPassesAsync(BookingId, ct)).ConfigureAwait(true);
        if (Reads.Epoch != stamp) return;
        // 409 BOARDING_PASS_NOT_AVAILABLE: el servidor RETIRÓ los pases (o aún no hay): es una invalidación, no una falla de red. Se borra lo guardado y no se muestra sin conexión.
        if (response is null && BoardingPassRetirement.Is(LastError)) { await RetirePassesAsync(sub, stamp, "Aún no hay pases disponibles.").ConfigureAwait(true); return; }
        if (response is null) { await ShowOfflineAsync(sub, stamp).ConfigureAwait(true); return; }
        if (response.Passes.Count == 0)
        {
            await DropSavedAsync(sub, stamp).ConfigureAwait(true);
            if (Reads.Epoch != stamp) return;
            Panel.Set("Aún no hay pases disponibles.", true); return;
        }
        Panel.Set(null); await ShowPassesAsync(response.Passes, stamp).ConfigureAwait(true);
    }

    [RelayCommand]
    private async Task VerifyAsync()
    {
        if (Panel.Busy) return;
        Panel.Busy = true;
        try
        {
            var stamp = Reads.Epoch; var sub = Reads.Sub ?? "";
            var result = await service.VerifyAsync(AfterSalesKind.CheckIn, BookingId).ConfigureAwait(true);
            if (Reads.Epoch != stamp) return;
            if (result.Kind == EffectKind.PassRetired) { Panel.Busy = false; await RetirePassesAsync(sub, stamp).ConfigureAwait(true); return; }
            var done = Panel.Apply(result, "Sí se realizó el check-in.", "Se está procesando.");
            Panel.Busy = false; if (done) await LoadAsync(BookingId).ConfigureAwait(true);
        }
        finally { Panel.Busy = false; }
    }

    [RelayCommand] private void Abandon() { service.Abandon(AfterSalesKind.CheckIn, BookingId); Panel.Clear(); Panel.Set("Descartado. Puedes volver a intentarlo."); }
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task BackAsync() => nav.BackAsync();
}

/// <summary>Un acceso a un pase guardado en el teléfono.</summary>
public sealed record SavedPassRef(string BookingId, string Title, string Detail);

/// <summary>
/// «Pase guardado» (D13): sin conexión, desde Inicio, Mis viajes y el Detalle se llega al pase guardado SIN pedir nada al servidor (solo lee el almacén cifrado). Respeta la época de la sesión:
/// si mientras leía cambió la cuenta, lo leído se descarta y nunca se publica.
/// </summary>
public sealed partial class SavedPassesViewModel(OfflinePassStore? store, SessionReads reads, INavigator nav) : ObservableObject
{
    public ObservableCollection<SavedPassRef> Items { get; } = [];
    public bool HasItems => Items.Count > 0;

    public void Clear() { Items.Clear(); OnPropertyChanged(nameof(HasItems)); }

    public async Task RefreshAsync(string? bookingId = null)
    {
        Clear();
        var sub = reads.Sub; var stamp = reads.Epoch;
        if (store is null || string.IsNullOrEmpty(sub)) return;
        var found = await store.ListAsync(sub, bookingId).ConfigureAwait(true);
        if (reads.Epoch != stamp || reads.Sub != sub) return; // otra sesión: se descarta
        foreach (var saved in found) Items.Add(new SavedPassRef(saved.BookingId, saved.Pnr is { Length: > 0 } pnr ? $"Reserva {pnr}" : "Reserva guardada", $"Salida {TripFormat.Date(saved.Departure.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture))}"));
        OnPropertyChanged(nameof(HasItems));
    }

    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task OpenAsync(string bookingId) => nav.GoToAsync(TripRoutes.CheckIn(bookingId));
}
