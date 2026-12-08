import { REASONS, type FieldError, type InvalidParam, type Reason } from './errors';

const UI_FIELD: Readonly<Record<string, string>> = { 'contact.email': 'email', 'contact.phone': 'phone' };
const isReason = (value: unknown): value is Reason => typeof value === 'string' && (REASONS as readonly string[]).includes(value);

/** Los textos del Gateway se recortan al máximo del contrato (200): un nombre largo nunca convierte un error 422 en un 502. */
const clip = (text: string): string => text.slice(0, 200);
const clipId = (id: string | undefined): string | null => (id === undefined ? null : clip(id));
/**
 * Convierte `invalidParams[].name` del Gateway (`[input.]passengers.<i>.<campo>`) en `fields` (diseño §2.4).
 * `passengerId` se resuelve con la lista de pasajeros de la propia petición. Un `reason` fuera de la lista cerrada se descarta.
 */
export function fieldsFromInvalidParams(params: InvalidParam[], passengerIds: ReadonlyArray<string | undefined> = []): FieldError[] {
  return params.slice(0, 20).map((param) => {
    const path = clip(param.name.replace(/^input\./, ''));
    const reason = isReason(param.reason) ? param.reason : null;
    const match = /^passengers\.(\d{1,2})\.(.+)$/.exec(path);
    if (!match) return { path, passengerIndex: null, passengerId: null, field: path, uiField: UI_FIELD[path] ?? path, itemIndex: null, reason };
    const passengerIndex = Number(match[1]); const rest = match[2];
    const baggage = /^extraBaggage\.(\d{1,2})\.quantity$/.exec(rest);
    return { path, passengerIndex, passengerId: clipId(passengerIds[passengerIndex]), field: clip(rest), uiField: UI_FIELD[rest] ?? (baggage ? 'extraBaggage' : clip(rest)), itemIndex: baggage ? Number(baggage[1]) : null, reason };
  });
}
