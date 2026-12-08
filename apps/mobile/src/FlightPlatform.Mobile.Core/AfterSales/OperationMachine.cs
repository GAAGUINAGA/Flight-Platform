namespace FlightPlatform.Mobile.Core.AfterSales;

public enum OperationState
{
    /// <summary>Nada en vuelo ni sin resolver: se puede empezar.</summary>
    Idle,
    /// <summary>La petición salió y no hay respuesta todavía. No se puede enviar otra.</summary>
    Sending,
    /// <summary>La petición pudo aplicarse (sin red, plazo, 5xx, «en curso»): solo se puede VERIFICAR o REINTENTAR la MISMA petición con la MISMA clave.</summary>
    Unconfirmed
}

public enum OperationTrigger
{
    /// <summary>Enviar (desde cero o reintentar la misma petición).</summary>
    Send,
    /// <summary>La operación se aplicó (o el servidor la acepta y la sigue procesando).</summary>
    Applied,
    /// <summary>El servidor la rechazó, o la verificación dice que no se aplicó y se descarta: no se aplicó.</summary>
    Rejected,
    /// <summary>No se sabe si se aplicó.</summary>
    Uncertain
}

public sealed class InvalidOperationTransitionException(OperationState state, OperationTrigger trigger) : InvalidOperationException($"Transición no permitida: {trigger} desde {state}.");

/// <summary>
/// La máquina de estados de UNA operación de postventa (equipaje, asiento, cambio de fecha, cancelación o check-in de una reserva). Tabla cerrada, igual que <see cref="Purchase.PurchaseMachine"/>:
/// Idle -Send→ Sending; Sending -Applied/Rejected→ Idle; Sending -Uncertain→ Unconfirmed; Unconfirmed -Send→ Sending (misma petición); Unconfirmed -Applied/Rejected→ Idle (tras verificar);
/// Unconfirmed -Uncertain→ Unconfirmed. Cualquier otra combinación es un error de programación.
/// </summary>
public sealed class OperationMachine
{
    private static readonly Dictionary<(OperationState, OperationTrigger), OperationState> Table = new()
    {
        [(OperationState.Idle, OperationTrigger.Send)] = OperationState.Sending,
        [(OperationState.Sending, OperationTrigger.Applied)] = OperationState.Idle,
        [(OperationState.Sending, OperationTrigger.Rejected)] = OperationState.Idle,
        [(OperationState.Sending, OperationTrigger.Uncertain)] = OperationState.Unconfirmed,
        [(OperationState.Unconfirmed, OperationTrigger.Send)] = OperationState.Sending,
        [(OperationState.Unconfirmed, OperationTrigger.Applied)] = OperationState.Idle,
        [(OperationState.Unconfirmed, OperationTrigger.Rejected)] = OperationState.Idle,
        [(OperationState.Unconfirmed, OperationTrigger.Uncertain)] = OperationState.Unconfirmed
    };

    public OperationState State { get; private set; }
    public OperationMachine(OperationState initial = OperationState.Idle) => State = initial;
    public bool Can(OperationTrigger trigger) => Table.ContainsKey((State, trigger));
    public void Fire(OperationTrigger trigger)
    {
        if (!Table.TryGetValue((State, trigger), out var next)) throw new InvalidOperationTransitionException(State, trigger);
        State = next;
    }
    public bool TryFire(OperationTrigger trigger)
    {
        if (!Table.TryGetValue((State, trigger), out var next)) return false;
        State = next; return true;
    }
}
