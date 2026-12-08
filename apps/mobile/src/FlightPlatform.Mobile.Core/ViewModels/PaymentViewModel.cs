using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Core.ViewModels;

public sealed partial class PaymentMethod(string id, string label, string hint) : ObservableObject
{
    public string Id { get; } = id;
    public string Label { get; } = label;
    public string Hint { get; } = hint;
    [ObservableProperty] private bool isSelected;
    public override string ToString() => Label;
}

/// <summary>
/// Pago SIMULADO, igual que el de la web: no hay campos de tarjeta. Una clave de idempotencia por intento de compra (guardada antes de enviar) hace que un doble toque o un
/// reintento tras un corte no compre dos veces. La app no envía importes: el total es el que el servidor congeló en la retención.
/// </summary>
public sealed partial class PaymentViewModel(PurchaseService purchase, INavigator nav, HoldBannerViewModel hold, IBffClient bff, ReadRunner runner) : ObservableObject
{
    /// <summary>Los medios de pago de la web (solo de apariencia: el procesamiento es simulado).</summary>
    public IReadOnlyList<PaymentMethod> Methods { get; } =
    [
        new("card", "Tarjeta de crédito o débito", "Visa, Mastercard y otras"),
        new("transfer", "Transferencia bancaria", "Desde tu banco en línea"),
        new("wallet", "Billetera digital", "Paga con tu saldo")
    ];
    public static readonly IReadOnlyList<Choice> Scenarios = [new("ok", "Aprobado"), new("denied", "Rechazado"), new("pending", "Pendiente")];
    public const string DemoNote = "Este es un entorno de demostración: no se realiza ningún cobro real y no debes ingresar datos de tarjeta.";

    private bool paying;
    public HoldBannerViewModel Hold => hold;

    [ObservableProperty] private PaymentMethod? selectedMethod;
    [ObservableProperty] private string holder = "";
    [ObservableProperty] private string? holderError;
    [ObservableProperty] private bool busy;
    [ObservableProperty] private bool showScenarios;
    [ObservableProperty] private Choice scenario = Scenarios[0];
    [ObservableProperty] private string? problemMessage;
    [ObservableProperty] private ProblemAction problemAction;
    [ObservableProperty] private bool unconfirmed;
    [ObservableProperty] private string passengersText = "";
    [ObservableProperty] private string fareText = "—";
    [ObservableProperty] private string totalText = "—";
    [ObservableProperty] private string payText = "Pagar";
    [ObservableProperty] private bool ready;
    /// <summary>El servidor dijo que la selección ya no existe (venció o se consumió): no se puede pagar; solo volver a buscar.</summary>
    [ObservableProperty] private bool selectionLost;

    public bool HasProblem => !string.IsNullOrEmpty(ProblemMessage);
    public bool HasHolderError => !string.IsNullOrEmpty(HolderError);
    public bool ProblemCanRetry => ProblemAction == ProblemAction.Retry;
    public bool ProblemCanFix => ProblemAction == ProblemAction.FixPassengers;
    public bool ProblemCanSeats => ProblemAction == ProblemAction.ChooseSeats;
    public bool ProblemCanSearch => ProblemAction == ProblemAction.Search;
    public bool CanPay => !Busy && !Unconfirmed && !SelectionLost && !Hold.IsExpired && !Hold.IsAtZero && Ready;
    public bool CanVerify => Unconfirmed && !Busy;
    public bool ShowPay => !Unconfirmed;
    public bool NotReady => !Ready;
    partial void OnProblemMessageChanged(string? value) => OnPropertyChanged(nameof(HasProblem));
    partial void OnHolderErrorChanged(string? value) => OnPropertyChanged(nameof(HasHolderError));
    partial void OnProblemActionChanged(ProblemAction value) { OnPropertyChanged(nameof(ProblemCanRetry)); OnPropertyChanged(nameof(ProblemCanFix)); OnPropertyChanged(nameof(ProblemCanSeats)); OnPropertyChanged(nameof(ProblemCanSearch)); }
    partial void OnBusyChanged(bool value) { OnPropertyChanged(nameof(CanPay)); OnPropertyChanged(nameof(CanVerify)); VerifyCommand.NotifyCanExecuteChanged(); }
    partial void OnSelectionLostChanged(bool value) => OnPropertyChanged(nameof(CanPay));
    partial void OnUnconfirmedChanged(bool value) { OnPropertyChanged(nameof(CanPay)); OnPropertyChanged(nameof(CanVerify)); OnPropertyChanged(nameof(ShowPay)); VerifyCommand.NotifyCanExecuteChanged(); }
    partial void OnReadyChanged(bool value) { OnPropertyChanged(nameof(CanPay)); OnPropertyChanged(nameof(NotReady)); }

    private bool wired;

    public async Task LoadAsync()
    {
        if (!wired) { wired = true; hold.PropertyChanged += (_, e) => { if (e.PropertyName is nameof(HoldBannerViewModel.IsExpired) or nameof(HoldBannerViewModel.IsAtZero)) OnPropertyChanged(nameof(CanPay)); }; }
        if (SelectedMethod is null) SelectMethod(Methods[0]);
        var s = purchase.Session;
        Ready = s.Hold is not null && s.Drafts.Count > 0;
        if (!Ready) return;
        Unconfirmed = purchase.HasPendingPurchase; // una compra anterior de ESTE hold sin resultado: no se puede pagar de nuevo, solo verificar
        if (Unconfirmed) Show(new PurchaseProblem(UnconfirmedText, ProblemAction.None));
        PassengersText = s.Drafts.Count.ToString();
        if (Holder.Length == 0 && s.Holder.Length > 0) Holder = s.Holder;
        if (Holder.Length == 0) Holder = $"{PurchaseService.NormalizeName(s.Drafts[0].FirstName)} {PurchaseService.NormalizeName(s.Drafts[0].LastName)}".Trim();
        try { ShowScenarios = (await runner.RunAsync(ct => bff.GetConfigAsync(ct)).ConfigureAwait(true)).TestPaymentScenarios; } catch (BffException) { ShowScenarios = false; }
        await hold.RefreshAsync().ConfigureAwait(true);
        var price = hold.LockedPrice ?? s.Hold!.LockedPrice;
        FareText = Pricing.Format(price); TotalText = Pricing.Format(price); PayText = $"Pagar {Pricing.Format(price)}";
        OnPropertyChanged(nameof(CanPay));
    }

    [RelayCommand]
    public async Task PayAsync()
    {
        if (paying || !CanPay) return; // un doble toque no lanza una segunda compra
        HolderError = Holder.Trim().Length < 3 ? "Escribe el nombre del titular." : null;
        if (HolderError is not null) return;
        purchase.Session.Holder = Holder;
        paying = true; Busy = true; ProblemMessage = null; ProblemAction = ProblemAction.None;
        try
        {
            var result = await purchase.BuyAsync(ShowScenarios ? Scenario.Value : null).ConfigureAwait(true);
            await HandleAsync(result).ConfigureAwait(true);
        }
        catch (StaleOperationException) { /* la respuesta es de otra sesión: se descarta sin tocar nada */ }
        catch (BffException ex)
        {
            if (ex.Fields.Count > 0)
            {
                var position = PassengerViewModel.DistributeErrors(purchase.Session, ex.Fields);
                await nav.GoToAsync(Routes.PassengerAt(position)).ConfigureAwait(true);
                return;
            }
            var problem = PurchaseProblem.From(ex);
            Show(problem);
            if (problem.Action == ProblemAction.Search) SelectionLost = true; // el servidor rechazó el pago por una retención vencida: nada que cobrar, solo volver a buscar
            if (problem.Action == ProblemAction.SignIn) await purchase.RequireLoginAsync(nav, Routes.Payment).ConfigureAwait(true);
        }
        finally { paying = false; Busy = false; }
    }

    private async Task HandleAsync(BuyResult result)
    {
        switch (result.Kind)
        {
            case BuyKind.Discarded: // la respuesta pertenece a otra sesión (cerró sesión o cambió de cuenta): ni estado ni navegación
                break;
            case BuyKind.NotAllowed:
                SelectionLost = !purchase.Session.Machine.Unresolved && purchase.Session.Machine.State is not (PurchaseState.Held or PurchaseState.Passengers);
                break;
            case BuyKind.Completed:
            case BuyKind.Pending:
                await purchase.ReleaseLocalAsync().ConfigureAwait(true);
                await nav.GoToAsync(Routes.Confirmation).ConfigureAwait(true);
                break;
            case BuyKind.NotApplied:
                Unconfirmed = false;
                Show(new PurchaseProblem("No pudimos completar el pago por un problema de conexión. Tu compra no se realizó: puedes volver a intentarlo.", ProblemAction.Retry));
                break;
            case BuyKind.StillProcessing:
                Unconfirmed = true;
                Show(new PurchaseProblem(PurchaseService.StillProcessingText, ProblemAction.None, result.Error?.CorrelationId));
                break;
            case BuyKind.HoldLost:
                Unconfirmed = false; SelectionLost = true;
                Show(new PurchaseProblem("Tu selección venció. Vuelve a buscar para elegir de nuevo.", ProblemAction.Search));
                break;
            default:
                Unconfirmed = true;
                Show(new PurchaseProblem(UnconfirmedText, ProblemAction.None, result.Error?.CorrelationId));
                break;
        }
    }

    public const string UnconfirmedText = "No pudimos confirmar si tu compra se realizó. No vuelvas a pagar: toca «Verificar mi compra» en unos segundos.";

    /// <summary>«Verificar mi compra»: consulta el estado de la retención (E09), nunca repite el pago a ciegas.</summary>
    [RelayCommand(CanExecute = nameof(CanVerify))]
    public async Task VerifyAsync()
    {
        if (paying || !CanVerify) return;
        paying = true; Busy = true; ProblemMessage = null; ProblemAction = ProblemAction.None;
        try { await HandleAsync(await purchase.VerifyPurchaseAsync(ShowScenarios ? Scenario.Value : null).ConfigureAwait(true)).ConfigureAwait(true); }
        catch (StaleOperationException) { /* otra sesión: se descarta */ }
        catch (BffException ex)
        {
            var problem = PurchaseProblem.From(ex);
            Show(problem);
            if (problem.Action == ProblemAction.SignIn) await purchase.RequireLoginAsync(nav, Routes.Payment).ConfigureAwait(true);
        }
        finally { paying = false; Busy = false; }
    }

    private void Show(PurchaseProblem problem) { ProblemMessage = problem.Message; ProblemAction = problem.Action; }

    [RelayCommand]
    private void SelectMethod(PaymentMethod method) { foreach (var m in Methods) m.IsSelected = ReferenceEquals(m, method); SelectedMethod = method; }
    // Con una compra sin resolver no se vuelve a los pasajeros (son inmutables): se sale al buscador y la compra se retoma desde allí.
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task BackAsync() => purchase.Session.Machine.Unresolved ? nav.GoToAsync(Routes.Search) : nav.BackAsync();
    [RelayCommand(FlowExceptionsToTaskScheduler = true)] private Task FixAsync() => nav.GoToAsync(Routes.PassengerAt(0));

    [RelayCommand]
    private async Task ChooseSeatsAsync() { await purchase.ReleaseAsync().ConfigureAwait(true); await nav.GoToAsync(Routes.Offer).ConfigureAwait(true); }

    [RelayCommand]
    private async Task SearchAgainAsync() { await purchase.ReleaseAsync().ConfigureAwait(true); purchase.Session.Reset(); await nav.GoToAsync(Routes.Search).ConfigureAwait(true); }
}
