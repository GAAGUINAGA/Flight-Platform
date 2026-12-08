namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>
/// El usuario con sesión (su <c>sub</c>) y su ÉPOCA: un contador que sube al cerrar sesión o al cambiar de cuenta. Toda operación asíncrona de la compra captura la época al empezar
/// y, si al terminar ya es otra, su respuesta se DESCARTA sin tocar el estado ni la navegación (auditoría MOVIL #12, H3). <see cref="EpochToken"/> se cancela al cambiar la época.
/// Nunca se decide seguridad con esto: el servidor valida el token.
/// </summary>
public interface ICurrentUser
{
    string? Sub { get; }
    int Epoch { get; }
    CancellationToken EpochToken { get; }
}
