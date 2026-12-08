namespace FlightPlatform.Mobile.Core.Common;

/// <summary>
/// Ninguna excepción de un manejador de la interfaz debe cerrar la app. Se informa solo el TIPO de la excepción y el nombre del manejador, nunca el mensaje ni los datos
/// (pueden contener PII: nombres, documentos, correos).
/// </summary>
public static class Guard
{
    /// <summary>Destino del informe; la app lo apunta al registro de Android. Por omisión no hace nada.</summary>
    public static Action<string> Sink { get; set; } = _ => { };

    public static void Report(Exception ex, string? where = null) => Sink($"Excepción controlada{(where is null ? "" : " en " + where)}: {ex.GetType().Name}");

    public static async Task RunAsync(Func<Task> action, string where)
    {
        try { await action(); }
        catch (OperationCanceledException) { }
        catch (Exception ex) { Report(ex, where); }
    }
}
