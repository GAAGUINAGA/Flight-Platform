using FlightPlatform.Mobile.Core.Bff;

namespace FlightPlatform.Mobile.Core.Purchase;

public static class PassengerTypes
{
    public const string Adult = "ADULT", Youth = "YOUTH", Child = "CHILD", Infant = "INFANT";
    public static bool NeedsSeat(string type) => type != Infant;
    public static string Label(string type) => type switch { Adult => "Adulto", Youth => "Joven", Child => "Niño", Infant => "Infante", _ => type };
}

/// <summary>La tarifa elegida para un tramo del viaje (cabina + marca).</summary>
public sealed record FareChoice(string CabinClass, string FareBrand);

/// <summary>Lo que el usuario escribe de un pasajero. Todo texto: la validación de forma es local y las reglas de negocio las ejecuta el BFF (E24) y, al final, el servidor.</summary>
public sealed class PassengerDraft(string passengerId, string passengerType)
{
    public string PassengerId { get; } = passengerId;
    public string PassengerType { get; } = passengerType;
    public string FirstName { get; set; } = "";
    public string LastName { get; set; } = "";
    public string DocumentType { get; set; } = "NATIONAL_ID";
    public string DocumentNumber { get; set; } = "";
    public string Nationality { get; set; } = Common.Countries.Default;
    /// <summary>yyyy-MM-dd, o vacío.</summary>
    public string BirthDate { get; set; } = "";
    public string DocumentExpiryDate { get; set; } = "";
    public string Gender { get; set; } = "";
    public string Email { get; set; } = "";
    public string PhoneCountry { get; set; } = Common.Countries.Default;
    public string PhoneNational { get; set; } = "";
    /// <summary>Solo infantes: el adulto con el que viaja.</summary>
    public string AssociatedAdultId { get; set; } = "";
}

/// <summary>
/// La compra en curso (un solo flujo a la vez): la oferta elegida, las tarifas, los asientos, los pasajeros y la retención. Vive en memoria; lo único que se guarda en
/// almacenamiento persistente son las intenciones (claves de idempotencia, <see cref="PurchaseIntents"/>).
/// </summary>
public sealed class PurchaseSession
{
    public Offer? Offer { get; private set; }
    public PassengerCounts Counts { get; private set; } = new(1);
    public Dictionary<string, FareChoice> Selections { get; } = [];
    /// <summary>segmentId → asiento de cada pasajero que ocupa asiento, en el orden en que la retención los reserva (null = sin elegir).</summary>
    public Dictionary<string, string?[]> Seats { get; } = [];
    public List<PassengerDraft> Drafts { get; } = [];
    public HoldResponse? Hold { get; private set; }
    public string? HoldSignature { get; private set; }
    public string Holder { get; set; } = "";
    /// <summary>El mismo X-Correlation-Id en la retención y en la reserva de una misma compra.</summary>
    public string CorrelationId { get; private set; } = Guid.NewGuid().ToString();

    /// <summary>Errores de campo que el servidor devolvió (E24 o la reserva): passengerId → control → mensaje. Se muestran en el control y el pasajero correctos.</summary>
    public Dictionary<string, Dictionary<string, string>> FieldErrors { get; } = [];
    /// <summary>El resultado de la compra terminada (lo muestra la confirmación) y la oferta, para mostrar las horas locales de cada aeropuerto.</summary>
    public BookingResponse? Completed { get; private set; }
    public Offer? CompletedOffer { get; private set; }
    public void Complete(BookingResponse booking) { Completed = booking; CompletedOffer = Offer; }

    /// <summary>La compra espera a que el usuario inicie sesión: al entrar, la app vuelve a la oferta elegida.</summary>
    public bool AwaitingLogin { get; set; }
    /// <summary>Ruta a la que volver tras iniciar sesión cuando la sesión se perdió EN MEDIO de la compra (los datos del pasajero siguen aquí, en memoria). Null = la oferta.</summary>
    public string? ResumeRoute { get; set; }

    /// <summary>El <c>sub</c> de quien empezó la compra. Si al volver de Acceso entra OTRA cuenta, el borrador y la intención se borran sin mostrarse (auditoría MOVIL #11, H5).</summary>
    public string? OwnerSub { get; set; }

    public bool Active => Offer is not null;
    public int SeatedCount => Counts.Adults + (Counts.Youths ?? 0) + (Counts.Children ?? 0);
    public IEnumerable<BffSegmentRef> Segments => Offer is null ? [] : Offer.Itineraries.SelectMany(i => i.Segments.Select(s => new BffSegmentRef(i.ItineraryId, s.SegmentId, s.FlightNumber, s.Departure.IataCode, s.Arrival.IataCode)));

    /// <summary>Empieza una compra nueva con la oferta elegida: tarifa inicial = la más barata de cada tramo, y un borrador por pasajero.</summary>
    public void Begin(Offer offer, PassengerCounts counts)
    {
        Reset(); Completed = null; CompletedOffer = null;
        CorrelationId = Guid.NewGuid().ToString();
        Offer = offer; Counts = counts;
        foreach (var itinerary in offer.Itineraries)
        {
            var first = itinerary.PricingOptions.FirstOrDefault();
            if (first is not null) Selections[itinerary.ItineraryId] = new FareChoice(first.CabinClass, first.FareBrand);
        }
        foreach (var segment in Segments) Seats[segment.SegmentId] = new string?[SeatedCount];
        var n = 0;
        var adults = new List<string>();
        void Add(string type, int count) { for (var i = 0; i < count; i++) { var d = new PassengerDraft($"p{++n}", type); Drafts.Add(d); if (type == PassengerTypes.Adult) adults.Add(d.PassengerId); } }
        Add(PassengerTypes.Adult, counts.Adults); Add(PassengerTypes.Youth, counts.Youths ?? 0); Add(PassengerTypes.Child, counts.Children ?? 0); Add(PassengerTypes.Infant, counts.Infants ?? 0);
        var infant = 0;
        foreach (var draft in Drafts.Where(d => d.PassengerType == PassengerTypes.Infant)) { if (adults.Count > 0) draft.AssociatedAdultId = adults[Math.Min(infant, adults.Count - 1)]; infant++; }
    }

    public void SetHold(HoldResponse? hold, string? signature) { Hold = hold; HoldSignature = hold is null ? null : signature; }

    public void Reset()
    {
        Offer = null; ResumeRoute = null; OwnerSub = null; Counts = new(1); Selections.Clear(); Seats.Clear(); Drafts.Clear(); Hold = null; HoldSignature = null; Holder = ""; FieldErrors.Clear();
    }
}

public sealed record BffSegmentRef(string ItineraryId, string SegmentId, string FlightNumber, string Origin, string Destination);
