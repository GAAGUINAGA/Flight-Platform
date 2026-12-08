using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

/// <summary>El mensaje de error de un control: texto y si se ve (el enlace de XAML no convierte texto a visibilidad).</summary>
public sealed partial class FieldNote : ObservableObject
{
    [NotifyPropertyChangedFor(nameof(Visible))]
    [ObservableProperty] private string? text;
    public bool Visible => !string.IsNullOrEmpty(Text);
}

public sealed record Choice(string Value, string Label) { public override string ToString() => Label; }
public sealed record DialOption(Country Country)
{
    public override string ToString() => $"{Country.Name} (+{Country.Dial})";
}

/// <summary>
/// Datos de UN pasajero (una pantalla por pasajero). La validación de forma es local (obligatorios y formatos básicos, nunca más estricta que el servidor); al continuar
/// con el último pasajero se ejecuta E24 (las mismas reglas que la web y el servidor) y cada incidencia vuelve al pasajero y al control que corresponden.
/// </summary>
public sealed partial class PassengerViewModel(PurchaseService purchase, INavigator nav, HoldBannerViewModel hold, TimeProvider time) : ObservableObject
{
    public static readonly IReadOnlyList<Choice> DocumentTypes = [new("NATIONAL_ID", "Cédula de identidad"), new("PASSPORT", "Pasaporte")];
    public static readonly IReadOnlyList<Choice> Genders = [new("F", "Femenino"), new("M", "Masculino"), new("X", "Otro")];
    public static readonly IReadOnlyList<Country> CountryList = Countries.All;
    public static readonly IReadOnlyList<DialOption> DialOptions = Countries.All.Select(c => new DialOption(c)).ToList();

    private int index;
    private PassengerDraft? draft;
    public HoldBannerViewModel Hold => hold;

    [ObservableProperty] private string title = "";
    [ObservableProperty] private string stepText = "";
    [ObservableProperty] private string continueText = "Continuar";
    [ObservableProperty] private string firstName = "";
    [ObservableProperty] private string lastName = "";
    [ObservableProperty] private string documentNumber = "";
    [ObservableProperty] private string birthDate = "";
    [ObservableProperty] private string documentExpiryDate = "";
    [ObservableProperty] private string email = "";
    [ObservableProperty] private string phoneNational = "";
    [ObservableProperty] private Choice? documentType;
    [ObservableProperty] private Choice? gender;
    [ObservableProperty] private Country? nationality;
    [ObservableProperty] private DialOption? phoneCountry;
    [ObservableProperty] private Choice? associatedAdult;
    [ObservableProperty] private bool busy;
    [ObservableProperty] private string? generalError;
    public FieldNote FirstNameError { get; } = new();
    public FieldNote LastNameError { get; } = new();
    public FieldNote DocumentTypeError { get; } = new();
    public FieldNote DocumentNumberError { get; } = new();
    public FieldNote DocumentExpiryError { get; } = new();
    public FieldNote NationalityError { get; } = new();
    public FieldNote BirthDateError { get; } = new();
    public FieldNote GenderError { get; } = new();
    public FieldNote EmailError { get; } = new();
    public FieldNote PhoneError { get; } = new();
    public FieldNote AssociatedAdultError { get; } = new();

    public IReadOnlyList<Choice> AdultChoices { get; private set; } = [];
    public bool IsInfant => draft?.PassengerType == PassengerTypes.Infant;
    public bool NeedsExpiry => DocumentType?.Value == "PASSPORT";
    public bool NotBusy => !Busy;
    partial void OnBusyChanged(bool value) => OnPropertyChanged(nameof(NotBusy));
    public bool HasGeneralError => !string.IsNullOrEmpty(GeneralError);
    public bool Ready => draft is not null;
    public string HintBirth => "AAAA-MM-DD";

    partial void OnGeneralErrorChanged(string? value) => OnPropertyChanged(nameof(HasGeneralError));
    partial void OnDocumentTypeChanged(Choice? value) => OnPropertyChanged(nameof(NeedsExpiry));
    // Los guiones los pone el comportamiento de la vista (DateMask); aquí NUNCA se reescribe el texto desde el cambio de propiedad (reentra en el EditText de Android).

    /// <summary>Carga el borrador del pasajero <paramref name="position"/> (0-based).</summary>
    public async Task LoadAsync(int position)
    {
        var drafts = purchase.Session.Drafts;
        // E11 ya salió y no se resolvió: los datos son INMUTABLES (se enviaron tal cual y «Verificar»/«Reintentar» usan esos mismos). Solo se vuelve al pago.
        if (!purchase.CanEditPassengers) { draft = null; OnPropertyChanged(nameof(Ready)); await nav.GoToAsync(Routes.Payment).ConfigureAwait(true); return; }
        if (position < 0 || position >= drafts.Count) { draft = null; OnPropertyChanged(nameof(Ready)); return; }
        index = position; draft = drafts[position];
        Title = $"Pasajero {position + 1} · {PassengerTypes.Label(draft.PassengerType)}";
        StepText = $"Pasajero {position + 1} de {drafts.Count}";
        ContinueText = position == drafts.Count - 1 ? "Continuar al pago" : "Continuar";
        FirstName = draft.FirstName; LastName = draft.LastName; DocumentNumber = draft.DocumentNumber; BirthDate = draft.BirthDate; DocumentExpiryDate = draft.DocumentExpiryDate;
        Email = draft.Email; PhoneNational = draft.PhoneNational;
        DocumentType = DocumentTypes.First(c => c.Value == draft.DocumentType);
        Gender = Genders.FirstOrDefault(c => c.Value == draft.Gender);
        Nationality = Countries.ByCode(draft.Nationality) ?? Countries.ByCode(Countries.Default);
        PhoneCountry = DialOptions.FirstOrDefault(o => o.Country.Code == draft.PhoneCountry) ?? DialOptions.First(o => o.Country.Code == Countries.Default);
        AdultChoices = drafts.Select((d, i) => (d, i)).Where(x => x.d.PassengerType == PassengerTypes.Adult).Select(x => new Choice(x.d.PassengerId, $"Pasajero {x.i + 1} · Adulto")).ToList();
        AssociatedAdult = AdultChoices.FirstOrDefault(c => c.Value == draft.AssociatedAdultId) ?? AdultChoices.FirstOrDefault();
        OnPropertyChanged(nameof(AdultChoices)); OnPropertyChanged(nameof(IsInfant)); OnPropertyChanged(nameof(Ready)); OnPropertyChanged(nameof(NeedsExpiry));
        ClearErrors();
        if (purchase.Session.FieldErrors.TryGetValue(draft.PassengerId, out var server)) { foreach (var (field, message) in server) SetError(field, message); }
        await hold.RefreshAsync().ConfigureAwait(true);
    }

    private void Store()
    {
        if (draft is null || !purchase.CanEditPassengers) return;
        purchase.NotifyEdited();
        draft.FirstName = FirstName; draft.LastName = LastName; draft.DocumentNumber = DocumentNumber; draft.BirthDate = DateInput.Format(BirthDate); draft.DocumentExpiryDate = DateInput.Format(DocumentExpiryDate);
        draft.Email = Email; draft.PhoneNational = PhoneNational;
        draft.DocumentType = DocumentType?.Value ?? "NATIONAL_ID"; draft.Gender = Gender?.Value ?? ""; draft.Nationality = Nationality?.Code ?? Countries.Default;
        draft.PhoneCountry = PhoneCountry?.Country.Code ?? Countries.Default;
        if (IsInfant) draft.AssociatedAdultId = AssociatedAdult?.Value ?? "";
    }

    private IEnumerable<FieldNote> Notes => [FirstNameError, LastNameError, DocumentTypeError, DocumentNumberError, DocumentExpiryError, NationalityError, BirthDateError, GenderError, EmailError, PhoneError, AssociatedAdultError];

    private void ClearErrors()
    {
        GeneralError = null;
        foreach (var note in Notes) note.Text = null;
    }

    /// <summary>Muestra un mensaje en el control de la interfaz (<c>uiField</c> de §2.4); lo que no tiene control propio va al aviso general.</summary>
    public void SetError(string uiField, string message)
    {
        switch (uiField)
        {
            case "firstName": FirstNameError.Text = message; break;
            case "lastName": LastNameError.Text = message; break;
            case "documentType": DocumentTypeError.Text = message; break;
            case "documentNumber": DocumentNumberError.Text = message; break;
            case "documentExpiryDate": DocumentExpiryError.Text = message; break;
            case "nationality": NationalityError.Text = message; break;
            case "birthDate": BirthDateError.Text = message; break;
            case "gender": GenderError.Text = message; break;
            case "email": EmailError.Text = message; break;
            case "phone": PhoneError.Text = message; break;
            case "associatedAdultId": AssociatedAdultError.Text = message; break;
            default: GeneralError = message; break;
        }
    }

    /// <summary>Validación de forma local (D3): obligatorios y formatos básicos. Devuelve si todo está bien.</summary>
    public bool ValidateShape()
    {
        ClearErrors();
        var ok = true;
        void Fail(string field, string message) { SetError(field, message); ok = false; }
        if (FirstName.Trim().Length == 0) Fail("firstName", "Escribe el nombre.");
        if (LastName.Trim().Length == 0) Fail("lastName", "Escribe el apellido.");
        if (Gender is null) Fail("gender", "Elige el género.");
        if (Nationality is null) Fail("nationality", "Elige la nacionalidad.");
        if (!DateInput.TryParse(DateInput.Format(BirthDate), out var birth)) Fail("birthDate", "Escribe la fecha de nacimiento (AAAA-MM-DD).");
        else if (birth > DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime)) Fail("birthDate", "La fecha de nacimiento no puede ser futura.");
        if (PurchaseService.NormalizeDocument(DocumentNumber).Length == 0) Fail("documentNumber", "Escribe el número de documento.");
        if (NeedsExpiry && !DateInput.TryParse(DateInput.Format(DocumentExpiryDate), out _)) Fail("documentExpiryDate", "Escribe la fecha de vencimiento del pasaporte (AAAA-MM-DD).");
        if (!ShapeRules.IsEmail(Email)) Fail("email", "Escribe un correo válido.");
        if (PurchaseService.ComposePhone(PhoneCountry?.Country.Code ?? "", PhoneNational).Length == 0) Fail("phone", "Escribe el teléfono.");
        if (IsInfant && AssociatedAdult is null) Fail("associatedAdultId", "Elige el adulto con el que viaja.");
        return ok;
    }

    [RelayCommand]
    public async Task ContinueAsync()
    {
        if (Busy || draft is null) return;
        if (hold.IsExpired) return;
        Store();
        if (!ValidateShape()) return;
        purchase.Session.FieldErrors.Remove(draft.PassengerId);
        var last = index == purchase.Session.Drafts.Count - 1;
        if (!last) { await nav.GoToAsync(Routes.PassengerAt(index + 1)).ConfigureAwait(true); return; }

        Busy = true;
        try
        {
            var fields = await purchase.ValidatePassengersAsync().ConfigureAwait(true);
            if (fields.Count == 0) { purchase.Session.FieldErrors.Clear(); await nav.GoToAsync(Routes.Payment).ConfigureAwait(true); return; }
            var firstWithError = DistributeErrors(purchase.Session, fields);
            if (firstWithError == index) { if (purchase.Session.FieldErrors.TryGetValue(draft.PassengerId, out var mine)) foreach (var (f, m) in mine) SetError(f, m); }
            else await nav.GoToAsync(Routes.PassengerAt(firstWithError)).ConfigureAwait(true);
        }
        catch (BffException ex)
        {
            var problem = PurchaseProblem.From(ex);
            GeneralError = problem.Message;
            if (problem.Action == ProblemAction.SignIn) await purchase.RequireLoginAsync(nav, Routes.PassengerAt(index)).ConfigureAwait(true);
        }
        catch (StaleOperationException) { /* otra sesión: se descarta */ }
        finally { Busy = false; }
    }

    /// <summary>Reparte las incidencias del servidor por pasajero y control (<see cref="PurchaseSession.FieldErrors"/>). Devuelve el primer pasajero con error (el que se abre).</summary>
    public static int DistributeErrors(PurchaseSession session, IEnumerable<FieldError> fields)
    {
        session.FieldErrors.Clear();
        var first = int.MaxValue;
        foreach (var f in fields)
        {
            var position = f.PassengerId is { } id ? session.Drafts.FindIndex(d => d.PassengerId == id) : f.PassengerIndex ?? -1;
            if (position < 0 || position >= session.Drafts.Count) position = 0;
            var passenger = session.Drafts[position].PassengerId;
            if (!session.FieldErrors.TryGetValue(passenger, out var map)) session.FieldErrors[passenger] = map = [];
            map.TryAdd(f.UiField, f.Message ?? "Revisa este dato.");
            first = Math.Min(first, position);
        }
        return first == int.MaxValue ? 0 : first;
    }

    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task BackAsync() => nav.BackAsync();

    [RelayCommand]
    private async Task SearchAgainAsync() { await purchase.ReleaseAsync().ConfigureAwait(true); purchase.Session.Reset(); await nav.GoToAsync(Routes.Search).ConfigureAwait(true); }
}
