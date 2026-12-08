import type { FieldError, Reason } from '../domain/errors';
import { validationFailed } from '../domain/errors';
import { isKnownAirport } from '../vendor/airports';
import { isIsoDate, todayAt } from '../vendor/datetime';

/**
 * Reglas del buscador (E03), las MISMAS de la web (`platform/web/src/search/search-model.ts`): son reglas de interfaz (scope: ui, D11)
 * que el servidor de búsqueda hoy no aplica; el BFF las hace cumplir para que la app y la web coincidan. La web no define una fecha máxima:
 * aquí tampoco. `now` viene del reloj inyectado (pruebas).
 */
export const MAX_LEGS = 6;
export const MAX_PASSENGERS = 9;

interface Leg { origin: string; destination: string; departureDate: string }
interface Counts { adults: number; youths?: number; children?: number; infants?: number }

const field = (path: string, reason: Reason, message: string): FieldError => ({ path, passengerIndex: null, passengerId: null, field: path, uiField: path, itemIndex: null, reason, message });

export function searchFieldErrors(legs: readonly Leg[], passengers: Counts, now: Date): FieldError[] {
  const errors: FieldError[] = [];
  if (legs.length < 1 || legs.length > MAX_LEGS) errors.push(field('itineraries', 'OUT_OF_RANGE', `Elige entre 1 y ${MAX_LEGS} tramos.`));
  legs.forEach((leg, index) => {
    const at = (name: keyof Leg): string => `itineraries.${index}.${name}`;
    if (!isKnownAirport(leg.origin)) errors.push(field(at('origin'), 'INVALID_FORMAT', 'Elige el aeropuerto de origen.'));
    if (!isKnownAirport(leg.destination)) errors.push(field(at('destination'), 'INVALID_FORMAT', 'Elige el aeropuerto de destino.'));
    else if (leg.origin === leg.destination) errors.push(field(at('destination'), 'INCONSISTENT', 'El destino debe ser distinto del origen.'));
    if (!isIsoDate(leg.departureDate)) errors.push(field(at('departureDate'), 'INVALID_FORMAT', 'Elige una fecha.'));
    else if (isKnownAirport(leg.origin) && leg.departureDate < todayAt(leg.origin, now)) errors.push(field(at('departureDate'), 'OUT_OF_RANGE', 'La fecha ya pasó en el aeropuerto de origen.'));
    else if (index > 0 && isIsoDate(legs[index - 1].departureDate) && leg.departureDate < legs[index - 1].departureDate) errors.push(field(at('departureDate'), 'INCONSISTENT', 'Este tramo no puede ser anterior al tramo previo.'));
  });
  const { adults, youths = 0, children = 0, infants = 0 } = passengers;
  if (adults < 1) errors.push(field('passengers', 'OUT_OF_RANGE', 'Debe viajar al menos un adulto.'));
  else if (infants > adults) errors.push(field('passengers', 'INCONSISTENT', 'Cada infante debe viajar con un adulto.'));
  else if (adults + youths + children + infants > MAX_PASSENGERS) errors.push(field('passengers', 'OUT_OF_RANGE', `Puedes buscar hasta ${MAX_PASSENGERS} pasajeros.`));
  return errors;
}

/** Lanza `400 VALIDATION_FAILED` con los campos que fallan (sin repetir lo que el usuario escribió). */
export function assertSearchRules(legs: readonly Leg[], passengers: Counts, now: Date): void {
  const errors = searchFieldErrors(legs, passengers, now);
  if (errors.length > 0) throw validationFailed(errors);
}
