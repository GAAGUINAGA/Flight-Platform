import { z } from 'zod';
import { validationFailed, type FieldError } from '../domain/errors';

/** Esquemas estrictos en la frontera (se rechazan claves desconocidas). El Gateway y los servicios vuelven a validar. */
const iata = z.string().regex(/^[A-Z]{3}$/);
/** Una fecha de calendario REAL (`2027-13-40` o `2027-02-30` cumplen el patrón pero no existen: no llegan al Gateway). */
const isRealDate = (value: string): boolean => { const [y, m, d] = value.split('-').map(Number); const at = new Date(Date.UTC(y, m - 1, d)); return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d; };
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDate, { message: 'fecha inexistente' });
const opaqueId = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const counts = z.strictObject({
  adults: z.number().int().min(1).max(9),
  youths: z.number().int().min(0).max(9).optional(),
  children: z.number().int().min(0).max(9).optional(),
  infants: z.number().int().min(0).max(9).optional()
}).refine((value) => value.adults + (value.youths ?? 0) + (value.children ?? 0) <= 9 && (value.infants ?? 0) <= value.adults, { message: 'passengers' });

/** E03: aquí solo la FORMA; las reglas del buscador (aeropuertos conocidos, fechas, cantidades) son las de `search-validation.ts`, iguales a las de la web. */
export const searchInput = z.strictObject({
  itineraries: z.array(z.strictObject({ origin: iata, destination: iata, departureDate: date })).min(1).max(6),
  passengers: z.strictObject({
    adults: z.number().int().min(0).max(9), youths: z.number().int().min(0).max(9).optional(),
    children: z.number().int().min(0).max(9).optional(), infants: z.number().int().min(0).max(9).optional()
  })
});
export const flightNumber = z.string().regex(/^[A-Z0-9]{2,3}\d{1,4}$/);
export const flightDate = date;

const seat = z.strictObject({ segmentId: opaqueId, seatNumber: z.string().regex(/^\d{1,3}[A-Z]$/) });
const text = z.string().max(200);
/** E24: lo que la app manda para validar (los mismos campos del formulario; la forma exacta la fija el contrato `contracts/mobile/`). */
export const validatePassengersInput = z.strictObject({
  passengers: z.array(z.strictObject({
    passengerId: opaqueId,
    passengerType: z.enum(['ADULT', 'YOUTH', 'CHILD', 'INFANT']),
    associatedAdultId: opaqueId.nullable().optional(),
    firstName: text.optional(), lastName: text.optional(), documentNumber: text.optional(), nationality: text.optional(),
    documentExpiryDate: text.nullable().optional(), birthDate: text, gender: text.optional(),
    contact: z.strictObject({ email: text.optional(), phone: text.optional() }).optional(),
    assignedSeats: z.array(seat).max(18).nullable().optional()
  })).min(1).max(9),
  expected: counts.transform((value) => ({ adults: value.adults, youths: value.youths ?? 0, children: value.children ?? 0, infants: value.infants ?? 0 }))
});

/** Valida y devuelve el valor; un fallo es un 400 `VALIDATION_FAILED` con `fields` que solo nombran la ruta (nunca el valor enviado). */
export function check<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const fields: FieldError[] = parsed.error.issues.slice(0, 20).map((issue) => {
    const path = issue.path.map(String).join('.') || 'body';
    return { path, passengerIndex: null, passengerId: null, field: path, uiField: path, itemIndex: null, reason: issue.code === 'invalid_type' && issue.input === undefined ? 'REQUIRED' : 'INVALID_FORMAT' };
  });
  throw validationFailed(fields);
}

// ---- M2: la compra (E04, E08–E11). La app NUNCA envía importes, canal, proveedor ni referencia de pago: strictObject rechaza cualquier clave que no esté aquí. ----
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
export const holdIdParam = uuid;
export const offerIdParam = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
/** El Gateway exige UUID v4 en la Idempotency-Key (H-4 de la bitácora de M1): aquí se rechaza antes de salir, con un 400 en el campo, en vez de un 4xx del Gateway. */
export const idempotencyKeyHeader = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const cabin = z.enum(['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST']);
const seatAssignment = z.strictObject({ segmentId: opaqueId, seatNumber: z.string().regex(/^\d{1,3}[A-Z]$/) });
const peopleCounts = z.strictObject({
  adults: z.number().int().min(1).max(9), youths: z.number().int().min(0).max(9).optional(),
  children: z.number().int().min(0).max(9).optional(), infants: z.number().int().min(0).max(9).optional()
}).refine((value) => value.adults + (value.youths ?? 0) + (value.children ?? 0) <= 9 && (value.infants ?? 0) <= value.adults, { message: 'passengers' });

/** E04: `segmentIds=a,b` (de 1 a 6, sin repetir). */
export const segmentIdsQuery = z.string().max(800).transform((value) => value.split(',')).pipe(z.array(opaqueId).min(1).max(6).refine((ids) => new Set(ids).size === ids.length));

/** E08: igual que `holdInput` de GraphQL, sin `ttlMinutes` (el servidor decide cuánto dura la retención). */
export const holdInput = z.strictObject({
  offerId: offerIdParam,
  selections: z.array(z.strictObject({ itineraryId: opaqueId, cabinClass: cabin, fareBrand: z.string().trim().min(1).max(32) })).min(1).max(6),
  passengers: peopleCounts,
  seats: z.array(seatAssignment).max(18).optional()
});

const boundedText = (max: number): z.ZodString => z.string().trim().min(1).max(max);
/** E11: igual que `createBookingInput` de GraphQL, sin equipaje adicional (llega con la postventa, M3) y con `paymentScenario` solo si `testPaymentScenarios`. */
export const createBookingInput = z.strictObject({
  holdId: uuid,
  passengers: z.array(z.strictObject({
    passengerId: opaqueId, passengerType: z.enum(['ADULT', 'YOUTH', 'CHILD', 'INFANT']), associatedAdultId: opaqueId.optional(),
    firstName: boundedText(60), lastName: boundedText(60), documentType: z.enum(['PASSPORT', 'NATIONAL_ID']), documentNumber: z.string().regex(/^[A-Za-z0-9-]{4,20}$/),
    nationality: z.string().regex(/^[A-Z]{2,3}$/), documentExpiryDate: date.optional(), birthDate: date, gender: z.enum(['M', 'F', 'X']),
    contact: z.strictObject({ email: z.string().max(120).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/), phone: z.string().regex(/^\+?[0-9 ()-]{6,20}$/) }),
    assignedSeats: z.array(seatAssignment).max(18).optional()
  })).min(1).max(9),
  paymentScenario: z.enum(['ok', 'denied', 'pending']).optional()
});

// ---- M3: mis reservas, postventa, check-in y pases (E07, E12–E22). La app NUNCA envía importes, referencias de pago, canal ni proveedor. ----
export const bookingIdParam = uuid;
const pnr = z.string().regex(/^[A-Za-z0-9]{4,12}$/);
const cursor = z.string().regex(/^[A-Za-z0-9._~+/=:-]{1,1024}$/);
const numberText = z.string().regex(/^\d{1,3}$/).transform(Number);
/** E12: `limit` llega como texto en la URL; de 1 a 20 (10 por omisión). */
export const listBookingsQuery = z.strictObject({
  scope: z.enum(['upcoming', 'past', 'cancelled']).default('upcoming'), pnr: pnr.optional(), cursor: cursor.optional(),
  limit: numberText.pipe(z.number().int().min(1).max(20)).default(10)
});
export const addBaggageInput = z.strictObject({ passengerId: opaqueId, itineraryId: opaqueId, quantity: z.number().int().min(1).max(3) });
export const changeSeatsInput = z.strictObject({
  seats: z.array(z.strictObject({ passengerId: opaqueId, segmentId: opaqueId, seatNumber: z.string().regex(/^\d{1,3}[A-Z]$/) })).min(1).max(18)
}).refine((value) => new Set(value.seats.map((s) => `${s.passengerId}|${s.segmentId}`)).size === value.seats.length && new Set(value.seats.map((s) => `${s.segmentId}|${s.seatNumber}`)).size === value.seats.length, { message: 'seats' });
export const dateChangeQuotesInput = z.strictObject({
  changes: z.array(z.strictObject({ itineraryId: opaqueId, newDepartureDate: date })).min(1).max(6)
}).refine((value) => new Set(value.changes.map((c) => c.itineraryId)).size === value.changes.length, { message: 'changes' });
export const confirmDateChangeInput = z.strictObject({ changeOfferId: opaqueId, withPayment: z.boolean() });
export const cancelBookingInput = z.strictObject({ quoteId: opaqueId, reasonCode: z.enum(['CUSTOMER_REQUEST', 'OTHER']), reason: z.string().trim().max(200).optional() });
