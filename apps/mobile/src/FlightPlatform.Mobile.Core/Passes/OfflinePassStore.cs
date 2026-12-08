using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Passes;

/// <summary>
/// Pases de abordar sin conexión (decisión D13). Se guardan en el almacén CIFRADO del teléfono (<see cref="ISecureStore"/>: Keystore en Android), solo de reservas con salida FUTURA, y se borran:
/// una hora después de la llegada, al cerrar sesión, al cambiar de cuenta y cuando el servidor los invalida (reserva cancelada, sin pases o pases distintos). Cada pase es de UNA cuenta: otra cuenta del
/// mismo teléfono nunca los lee. El almacén no se puede enumerar, así que lleva un índice (sin datos personales: el <c>sub</c> con hash y el id de la reserva).
/// </summary>
public sealed class OfflinePassStore(ISecureStore store, TimeProvider time)
{
    public const string IndexKey = "gabatair.passes.index";
    public static readonly TimeSpan KeepAfterArrival = TimeSpan.FromHours(1);
    private static string Owner(string sub) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sub)))[..16];
    private static string Key(string owner, string bookingId) => $"gabatair.passes.{owner}.{bookingId}";

    private sealed record Entry(string Owner, string BookingId);
    private sealed record Saved(IReadOnlyList<BoardingPass> Passes, DateTimeOffset Departure, DateTimeOffset Arrival, DateTimeOffset SavedAt);
    private static readonly JsonSerializerOptions Json = BffClient.Json;

    private async Task<List<Entry>> ReadIndexAsync()
    {
        var raw = await store.GetAsync(IndexKey).ConfigureAwait(false);
        if (string.IsNullOrEmpty(raw)) return [];
        try { return JsonSerializer.Deserialize<List<Entry>>(raw, Json) ?? []; } catch (JsonException) { return []; }
    }
    private Task WriteIndexAsync(List<Entry> index) => store.SetAsync(IndexKey, JsonSerializer.Serialize(index, Json));

    /// <summary>Guarda los pases si la salida es futura y la llegada no pasó más de una hora. Devuelve si se guardaron.</summary>
    public async Task<bool> SaveAsync(string sub, string bookingId, IReadOnlyList<BoardingPass> passes, DateTimeOffset departure, DateTimeOffset arrival)
    {
        if (string.IsNullOrEmpty(sub) || passes.Count == 0 || departure <= time.GetUtcNow()) { await DeleteAsync(sub, bookingId).ConfigureAwait(false); return false; }
        var owner = Owner(sub);
        await store.SetAsync(Key(owner, bookingId), JsonSerializer.Serialize(new Saved(passes, departure, arrival, time.GetUtcNow()), Json)).ConfigureAwait(false);
        var index = await ReadIndexAsync().ConfigureAwait(false);
        if (!index.Any(e => e.Owner == owner && e.BookingId == bookingId)) { index.Add(new Entry(owner, bookingId)); await WriteIndexAsync(index).ConfigureAwait(false); }
        return true;
    }

    /// <summary>Los pases guardados de ESTA cuenta y reserva, o null (no hay, son de otra cuenta, o ya vencieron: se borran).</summary>
    public async Task<IReadOnlyList<BoardingPass>?> LoadAsync(string sub, string bookingId)
    {
        if (string.IsNullOrEmpty(sub)) return null;
        var raw = await store.GetAsync(Key(Owner(sub), bookingId)).ConfigureAwait(false);
        if (string.IsNullOrEmpty(raw)) return null;
        Saved? saved;
        try { saved = JsonSerializer.Deserialize<Saved>(raw, Json); } catch (JsonException) { saved = null; }
        if (saved is null || Expired(saved)) { await DeleteAsync(sub, bookingId).ConfigureAwait(false); return null; }
        return saved.Passes;
    }

    private bool Expired(Saved saved) => time.GetUtcNow() >= saved.Arrival + KeepAfterArrival;

    /// <summary>El servidor manda sobre lo guardado: sin pases o con una reserva ya no vigente, se borra; con otros pases, se reemplazan; null (no se pudo consultar) no toca nada.</summary>
    public async Task ReconcileAsync(string sub, string bookingId, IReadOnlyList<BoardingPass>? serverPasses, DateTimeOffset departure, DateTimeOffset arrival, bool bookingActive = true)
    {
        if (serverPasses is null) return;
        if (!bookingActive || serverPasses.Count == 0) { await DeleteAsync(sub, bookingId).ConfigureAwait(false); return; }
        await SaveAsync(sub, bookingId, serverPasses, departure, arrival).ConfigureAwait(false);
    }

    public async Task DeleteAsync(string sub, string bookingId)
    {
        if (string.IsNullOrEmpty(sub)) return;
        var owner = Owner(sub);
        store.Remove(Key(owner, bookingId));
        var index = await ReadIndexAsync().ConfigureAwait(false);
        if (index.RemoveAll(e => e.Owner == owner && e.BookingId == bookingId) > 0) await WriteIndexAsync(index).ConfigureAwait(false);
    }

    /// <summary>Borra los pases vencidos de todas las cuentas del teléfono (al abrir la app y al abrir «Mis viajes»).</summary>
    public async Task PurgeExpiredAsync()
    {
        var index = await ReadIndexAsync().ConfigureAwait(false); var kept = new List<Entry>();
        foreach (var entry in index)
        {
            var raw = await store.GetAsync(Key(entry.Owner, entry.BookingId)).ConfigureAwait(false);
            Saved? saved = null;
            if (!string.IsNullOrEmpty(raw)) { try { saved = JsonSerializer.Deserialize<Saved>(raw, Json); } catch (JsonException) { } }
            if (saved is null || Expired(saved)) store.Remove(Key(entry.Owner, entry.BookingId)); else kept.Add(entry);
        }
        if (kept.Count != index.Count) await WriteIndexAsync(kept).ConfigureAwait(false);
    }

    /// <summary>Borra TODO lo guardado (cierre de sesión), o todo lo que no sea de la cuenta <paramref name="exceptSub"/> (cambio de cuenta).</summary>
    public async Task PurgeAllAsync(string? exceptSub = null)
    {
        var keep = exceptSub is null ? null : Owner(exceptSub);
        var index = await ReadIndexAsync().ConfigureAwait(false); var kept = new List<Entry>();
        foreach (var entry in index) { if (entry.Owner == keep) kept.Add(entry); else store.Remove(Key(entry.Owner, entry.BookingId)); }
        if (kept.Count != index.Count) await WriteIndexAsync(kept).ConfigureAwait(false);
    }
}
