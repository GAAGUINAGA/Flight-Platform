namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Los estados de la compra (ADR-M2-01, decisión 19). «Enviando» y «NoConfirmada» son los únicos que tienen una intención SIN RESOLVER.</summary>
public enum PurchaseState
{
    /// <summary>No hay compra en curso.</summary>
    Idle,
    /// <summary>Oferta y tarifas elegidas; todavía sin retención.</summary>
    Selected,
    /// <summary>Retención (E08) creada; el usuario escribe los datos de los pasajeros.</summary>
    Held,
    /// <summary>Pasajeros validados (E24): listo para pagar.</summary>
    Passengers,
    /// <summary>E11 enviado sin respuesta todavía. La intención (clave, hold, datos) es INMUTABLE.</summary>
    Sending,
    /// <summary>No se sabe si E11 se aplicó. Solo se puede VERIFICAR (E09) o REINTENTAR con la clave original.</summary>
    Unconfirmed,
    /// <summary>Reserva obtenida.</summary>
    Confirmed,
    /// <summary>La retención venció o se liberó sin convertirse en reserva.</summary>
    Expired,
    /// <summary>El usuario abandonó la compra.</summary>
    Cancelled
}

/// <summary>Lo que puede ocurrirle a la compra.</summary>
public enum PurchaseTrigger
{
    Choose, Hold, Validated, Edit, Reselect, Send, Applied, Uncertain, Rejected, Gone, Expire, Cancel, Reset
}

public sealed class InvalidPurchaseTransitionException(PurchaseState from, PurchaseTrigger trigger)
    : InvalidOperationException($"Transición prohibida: {trigger} desde {from}.")
{
    public PurchaseState From { get; } = from;
    public PurchaseTrigger Trigger { get; } = trigger;
}

/// <summary>
/// La máquina de estados de la compra. TODAS las transiciones permitidas están declaradas aquí, en un solo lugar; lo que no está en la tabla está prohibido.
/// En particular, desde <see cref="PurchaseState.Sending"/> y <see cref="PurchaseState.Unconfirmed"/> NO se puede elegir otra oferta, retener de nuevo, editar pasajeros, liberar
/// la retención ni abandonar: primero se resuelve la intención (E09 con el hold original). Solo <see cref="PurchaseTrigger.Reset"/> (cerrar sesión, cambiar de cuenta, matar la app)
/// sale de cualquier estado, y solo borra la memoria: la intención persistida (sin datos personales) sigue ahí hasta resolverse.
/// </summary>
public sealed class PurchaseMachine
{
    private static readonly Dictionary<(PurchaseState, PurchaseTrigger), PurchaseState> Table = Build();

    private static Dictionary<(PurchaseState, PurchaseTrigger), PurchaseState> Build()
    {
        var t = new Dictionary<(PurchaseState, PurchaseTrigger), PurchaseState>();
        void Allow(PurchaseState from, PurchaseTrigger trigger, PurchaseState to) => t[(from, trigger)] = to;
        foreach (var s in Enum.GetValues<PurchaseState>()) Allow(s, PurchaseTrigger.Reset, PurchaseState.Idle);

        Allow(PurchaseState.Idle, PurchaseTrigger.Choose, PurchaseState.Selected);

        Allow(PurchaseState.Selected, PurchaseTrigger.Choose, PurchaseState.Selected);
        Allow(PurchaseState.Selected, PurchaseTrigger.Hold, PurchaseState.Held);
        Allow(PurchaseState.Selected, PurchaseTrigger.Cancel, PurchaseState.Cancelled);

        Allow(PurchaseState.Held, PurchaseTrigger.Validated, PurchaseState.Passengers);
        Allow(PurchaseState.Held, PurchaseTrigger.Edit, PurchaseState.Held);
        Allow(PurchaseState.Held, PurchaseTrigger.Reselect, PurchaseState.Selected);
        Allow(PurchaseState.Held, PurchaseTrigger.Choose, PurchaseState.Selected);
        Allow(PurchaseState.Held, PurchaseTrigger.Send, PurchaseState.Sending); // E24 es un aviso previo: el servidor revalida en E11
        Allow(PurchaseState.Held, PurchaseTrigger.Expire, PurchaseState.Expired);
        Allow(PurchaseState.Held, PurchaseTrigger.Cancel, PurchaseState.Cancelled);

        Allow(PurchaseState.Passengers, PurchaseTrigger.Send, PurchaseState.Sending);
        Allow(PurchaseState.Passengers, PurchaseTrigger.Edit, PurchaseState.Held);
        Allow(PurchaseState.Passengers, PurchaseTrigger.Validated, PurchaseState.Passengers);
        Allow(PurchaseState.Passengers, PurchaseTrigger.Reselect, PurchaseState.Selected);
        Allow(PurchaseState.Passengers, PurchaseTrigger.Choose, PurchaseState.Selected);
        Allow(PurchaseState.Passengers, PurchaseTrigger.Expire, PurchaseState.Expired);
        Allow(PurchaseState.Passengers, PurchaseTrigger.Cancel, PurchaseState.Cancelled);

        // Intención sin resolver: SOLO los resultados de E11 y de E09 mueven la máquina (nada de Choose, Hold, Edit, Reselect, Expire ni Cancel).
        Allow(PurchaseState.Sending, PurchaseTrigger.Applied, PurchaseState.Confirmed);
        Allow(PurchaseState.Sending, PurchaseTrigger.Uncertain, PurchaseState.Unconfirmed);
        Allow(PurchaseState.Sending, PurchaseTrigger.Rejected, PurchaseState.Passengers);
        Allow(PurchaseState.Sending, PurchaseTrigger.Gone, PurchaseState.Expired);

        Allow(PurchaseState.Unconfirmed, PurchaseTrigger.Send, PurchaseState.Sending); // «Reintentar»: con la clave y los datos ORIGINALES
        Allow(PurchaseState.Unconfirmed, PurchaseTrigger.Applied, PurchaseState.Confirmed);
        Allow(PurchaseState.Unconfirmed, PurchaseTrigger.Uncertain, PurchaseState.Unconfirmed);
        Allow(PurchaseState.Unconfirmed, PurchaseTrigger.Rejected, PurchaseState.Passengers);
        Allow(PurchaseState.Unconfirmed, PurchaseTrigger.Gone, PurchaseState.Expired);

        Allow(PurchaseState.Confirmed, PurchaseTrigger.Choose, PurchaseState.Selected);
        Allow(PurchaseState.Expired, PurchaseTrigger.Choose, PurchaseState.Selected);
        Allow(PurchaseState.Expired, PurchaseTrigger.Cancel, PurchaseState.Cancelled);
        Allow(PurchaseState.Cancelled, PurchaseTrigger.Choose, PurchaseState.Selected);
        return t;
    }

    public PurchaseState State { get; private set; } = PurchaseState.Idle;

    /// <summary>¿Hay una intención sin resolver? (E11 enviado y sin resultado definitivo).</summary>
    public bool Unresolved => State is PurchaseState.Sending or PurchaseState.Unconfirmed;

    public static bool IsAllowed(PurchaseState from, PurchaseTrigger trigger) => Table.ContainsKey((from, trigger));
    public static IReadOnlyDictionary<(PurchaseState, PurchaseTrigger), PurchaseState> Transitions => Table;
    public bool Can(PurchaseTrigger trigger) => Table.ContainsKey((State, trigger));

    /// <summary>Aplica la transición o lanza <see cref="InvalidPurchaseTransitionException"/> si está prohibida.</summary>
    public PurchaseState Fire(PurchaseTrigger trigger)
    {
        if (!Table.TryGetValue((State, trigger), out var next)) throw new InvalidPurchaseTransitionException(State, trigger);
        return State = next;
    }

    /// <summary>Aplica la transición si está permitida; si no, no hace nada.</summary>
    public bool TryFire(PurchaseTrigger trigger)
    {
        if (!Table.TryGetValue((State, trigger), out var next)) return false;
        State = next; return true;
    }
}
