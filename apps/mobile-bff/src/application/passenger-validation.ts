import { checkPassengerFields, checkPassengerSet, type PassengerBreakdown, type PassengerFacts, type RuleCode, type RuleIssue } from '../vendor/passenger-rules';
import type { FieldError, Reason } from '../domain/errors';

/** Entrada de E24 tal como la valida Zod (ver validation.ts). */
export interface PassengerInput {
  passengerId: string; passengerType: PassengerFacts['passengerType']; associatedAdultId?: string | null;
  firstName?: string; lastName?: string; documentNumber?: string; nationality?: string; documentExpiryDate?: string | null; birthDate: string; gender?: string;
  contact?: { email?: string; phone?: string }; assignedSeats?: ReadonlyArray<unknown> | null;
}

const UI_FIELD: Readonly<Record<string, string>> = { 'contact.email': 'email', 'contact.phone': 'phone' };
const FORMAT_CODES: ReadonlySet<RuleCode> = new Set(['NAME_INVALID', 'DOCUMENT_INVALID', 'NATIONALITY_INVALID', 'DATE_INVALID', 'GENDER_INVALID', 'EMAIL_INVALID', 'PHONE_INVALID']);

/** Misma tabla que `invalidParamsFromRuleIssues` de Reservation: formato → INVALID_FORMAT, fecha futura → OUT_OF_RANGE, edad por tipo → AGE_NOT_ALLOWED_FOR_TYPE, id repetido → DUPLICATED, conjunto → INCONSISTENT. */
export function reasonFor(issue: RuleIssue, valueIsEmpty: boolean): Reason {
  if (FORMAT_CODES.has(issue.code)) return valueIsEmpty ? 'REQUIRED' : 'INVALID_FORMAT';
  if (issue.code === 'BIRTHDATE_FUTURE') return 'OUT_OF_RANGE';
  if (issue.code === 'AGE_MISMATCH') return 'AGE_NOT_ALLOWED_FOR_TYPE';
  if (issue.code === 'PASSENGER_ID_DUPLICATED') return 'DUPLICATED';
  return 'INCONSISTENT';
}

const factsOf = (passenger: PassengerInput): PassengerFacts => ({
  passengerId: passenger.passengerId, passengerType: passenger.passengerType, associatedAdultId: passenger.associatedAdultId ?? null,
  firstName: passenger.firstName, lastName: passenger.lastName, documentNumber: passenger.documentNumber, nationality: passenger.nationality,
  documentExpiryDate: passenger.documentExpiryDate ?? null, birthDate: passenger.birthDate, gender: passenger.gender,
  email: passenger.contact?.email, phone: passenger.contact?.phone, assignedSeats: passenger.assignedSeats ?? null
});
const rawValue = (passenger: PassengerInput, field: string): string | undefined => {
  if (field === 'contact.email') return passenger.contact?.email;
  if (field === 'contact.phone') return passenger.contact?.phone;
  const value = (passenger as unknown as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : undefined;
};

/**
 * E24 (ADR-M0-04): ejecuta las MISMAS reglas que Reservation (`checkPassengerFields` y `checkPassengerSet` del paquete compartido, copia generada al compilar)
 * y devuelve los incumplimientos con la forma común de `fields`. Sin efectos; no llama al Gateway; no registra el cuerpo.
 */
export function validatePassengers(passengers: readonly PassengerInput[], expected: PassengerBreakdown, at: Date): { valid: boolean; fields: FieldError[] } {
  const issues: RuleIssue[] = [
    ...passengers.flatMap((passenger, index) => checkPassengerFields(factsOf(passenger), index, at)),
    ...checkPassengerSet(passengers.map(factsOf), expected, at)
  ];
  const fields = issues.slice(0, 40).map((issue): FieldError => {
    const whole = issue.index < 0;
    const passenger = whole ? undefined : passengers[issue.index];
    const empty = passenger ? (rawValue(passenger, issue.field) ?? '').trim() === '' : false;
    return {
      path: whole ? 'passengers' : `passengers.${issue.index}.${issue.field}`,
      passengerIndex: whole ? null : issue.index, passengerId: passenger?.passengerId ?? null,
      field: whole ? 'passengers' : issue.field, uiField: whole ? 'passengers' : UI_FIELD[issue.field] ?? issue.field,
      itemIndex: null, reason: reasonFor(issue, empty), message: issue.message
    };
  });
  return { valid: fields.length === 0, fields };
}
