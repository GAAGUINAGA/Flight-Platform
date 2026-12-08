namespace FlightPlatform.Mobile.Core.Auth;

/// <summary>El usuario con sesión (su <c>sub</c>), para saber de quién es una compra en curso. Nunca se decide seguridad con esto: el servidor valida el token.</summary>
public interface ICurrentUser { string? Sub { get; } }
