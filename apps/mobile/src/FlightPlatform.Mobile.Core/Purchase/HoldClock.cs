namespace FlightPlatform.Mobile.Core.Purchase;

public enum HoldPhase { Unknown, Active, Expired }

/// <summary>
/// El tiempo de la retención SALE DEL SERVIDOR (<c>remainingSeconds</c>); aquí solo se descuenta lo transcurrido con un reloj monótono (no depende de la hora del
/// teléfono). Al llegar a cero NO se declara vencida: se pide confirmación al servidor (<see cref="NeedsConfirmation"/>); vence cuando él lo confirma.
/// </summary>
public sealed class HoldClock(TimeProvider time)
{
    private long baselineAt;
    private int baselineSeconds;
    private bool zeroConfirmed;
    public HoldPhase Phase { get; private set; } = HoldPhase.Unknown;

    /// <summary>Fija la línea base con lo que dijo el servidor.</summary>
    public void Set(string status, int remainingSeconds)
    {
        if (status != "HELD") { Phase = HoldPhase.Expired; baselineSeconds = 0; return; }
        var wasZero = Phase == HoldPhase.Active && Remaining == 0;
        baselineAt = time.GetTimestamp(); baselineSeconds = Math.Max(0, remainingSeconds);
        zeroConfirmed = wasZero && baselineSeconds <= 0;
        Phase = zeroConfirmed ? HoldPhase.Expired : HoldPhase.Active;
    }

    public void MarkExpired() { Phase = HoldPhase.Expired; baselineSeconds = 0; }

    public int Remaining => Phase != HoldPhase.Active ? 0 : Math.Max(0, baselineSeconds - (int)time.GetElapsedTime(baselineAt).TotalSeconds);
    public bool NeedsConfirmation => Phase == HoldPhase.Active && Remaining == 0;
    public bool IsLow => Phase == HoldPhase.Active && Remaining is > 0 and <= 60;
    public string Label => $"{Remaining / 60:00}:{Remaining % 60:00}";
}
