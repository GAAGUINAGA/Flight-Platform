import Ajv, { type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { CONTRACT_RESPONSES, CONTRACT_SCHEMAS } from './contract-schemas';

/**
 * Validación de SALIDA contra el contrato (decisión del humano, auditoría MOVIL #5): toda respuesta que el BFF arma con datos del Gateway (éxitos y errores) se valida,
 * antes de enviarse, contra el esquema de esa operación y ese estado de `contracts/mobile/mobile-bff-openapi.yaml`. Los esquemas se compilan UNA vez, al cargar el módulo
 * (arranque). Si no cumple, el llamador responde 502 BAD_GATEWAY sin detalle y registra la operación y la RUTA del campo (nunca su valor).
 */
const SAFE_SEGMENT = /^[\w.-]{1,40}$/;
const ajv = new Ajv({ strict: false, allErrors: false });
addFormats(ajv);
ajv.addSchema({ ...CONTRACT_SCHEMAS, $id: 'spec' } as unknown as object);
const validators = new Map<string, ValidateFunction>();
for (const [operation, statuses] of Object.entries(CONTRACT_RESPONSES)) for (const [status, schema] of Object.entries(statuses)) {
  const validate = ajv.getSchema(`spec#/components/schemas/${schema}`);
  if (!validate) throw new Error(`Esquema ausente en el contrato: ${schema}`);
  validators.set(`${operation} ${status}`, validate);
}

/** Ruta del campo que falló, sin valores: `/offers/0/itineraries/0/itineraryId`. Un nombre de propiedad ajeno al esquema se sustituye por `?` si no es un identificador corto. */
function failedPath(validate: ValidateFunction): string {
  const error = validate.errors?.[0]; if (!error) return '/';
  const extra = (error.params as { missingProperty?: string; additionalProperty?: string }).missingProperty ?? (error.params as { additionalProperty?: string }).additionalProperty;
  const base = error.instancePath.split('/').filter(Boolean).map((segment) => (SAFE_SEGMENT.test(segment) ? segment : '?')).join('/');
  const tail = extra === undefined ? '' : `/${SAFE_SEGMENT.test(extra) ? extra : '?'}`;
  return `/${base}${tail}`.replace(/\/\//g, '/') + (extra === undefined ? ` (${error.keyword})` : ` (${error.keyword})`);
}

const named = new Map<string, ValidateFunction>();
for (const name of ['ErrorEnvelope']) {
  const validate = ajv.getSchema(`spec#/components/schemas/${name}`);
  if (!validate) throw new Error(`Esquema ausente en el contrato: ${name}`);
  named.set(name, validate);
}

export interface ContractValidator {
  check(operation: string, status: number, body: unknown): string | null;
  /** Valida contra un esquema por nombre (hoy `ErrorEnvelope`: todo error del BFF, también el que sale antes de saber la operación). */
  checkSchema(name: 'ErrorEnvelope', body: unknown): string | null;
}
/** `null` si cumple (o si la operación/estado no tiene esquema en el contrato); si no, la ruta del campo que falló. */
export const contractValidator: ContractValidator = {
  check(operation, status, body) {
    const validate = validators.get(`${operation} ${status}`);
    if (!validate) return null;
    return validate(body) ? null : failedPath(validate);
  },
  checkSchema(name, body) {
    const validate = named.get(name)!;
    return validate(body) ? null : failedPath(validate);
  }
};
export const compiledSchemaCount = (): number => validators.size;
