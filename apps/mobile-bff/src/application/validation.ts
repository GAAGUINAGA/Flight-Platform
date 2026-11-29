import { z } from 'zod';
import { validationFailed, type FieldError } from '../domain/errors';

/** Esquemas estrictos en la frontera (se rechazan claves desconocidas). El Gateway y los servicios vuelven a validar. */
const iata = z.string().regex(/^[A-Z]{3}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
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
