using FlightPlatform.Mobile.Core.Auth;

namespace FlightPlatform.Mobile.Core.Bff;

/// <summary>
/// UUID aleatorio creado en el primer arranque y guardado en las preferencias. NO es una huella real ni lleva datos personales
/// (el BFF la usa solo para contener abusos; formato <c>^[A-Za-z0-9._:-]{8,128}$</c>).
/// </summary>
public sealed class DeviceFingerprint(IPreferenceStore preferences)
{
    public const string Key = "gabatair.device_id";
    private string? value;

    public string Value => value ??= preferences.Get(Key) is { Length: >= 8 } saved ? saved : Create();

    private string Create()
    {
        var created = Guid.NewGuid().ToString("D");
        preferences.Set(Key, created);
        return created;
    }
}
