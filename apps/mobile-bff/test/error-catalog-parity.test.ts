/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { fromGatewayFailure, knownCodes, categoryFor, type GatewayFailure } from '../src/domain/errors';

/**
 * H5 (auditoría MOVIL #1, diseño §2.4): el BFF «aplica la política de GraphQL». Aquí se COMPRUEBA: el catálogo de errores (códigos y textos) y la traducción de
 * una respuesta del Gateway se comparan con los de `platform/graphql/src/domain/errors.ts`, que se LEE (se compila en memoria; no se modifica ni se importa en el build).
 * Las diferencias son intencionales y están en las tablas de abajo; si GraphQL agrega, quita o cambia un código o un texto, esta prueba falla hasta decidirlo.
 */
interface GraphqlErrors {
  messageFor(code: string, category: string): string;
  categoryFor: typeof categoryFor;
  fromGatewayFailure(failure: GatewayFailure): { code: string; category: string; message: string; httpStatus: number; retryAfterSeconds: number | null };
}
const source = readFileSync(join(__dirname, '..', '..', '..', 'platform', 'graphql', 'src', 'domain', 'errors.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const graphql = (() => { const module = { exports: {} as Record<string, unknown> }; new Function('exports', 'module', compiled)(module.exports, module); return module.exports as unknown as GraphqlErrors; })();
const graphqlCodes = [...source.matchAll(/^ {2}([A-Z][A-Z0-9_]+): '/gm)].map((m) => m[1]);
const messageOf = (code: string): string => graphql.messageFor(code, 'VALIDATION'); // un código del catálogo ignora la categoría

/** Códigos que SOLO tiene el BFF (capa HTTP propia del BFF; GraphQL usa GRAPHQL_BAD_REQUEST para lo mismo). */
const BFF_ONLY: Record<string, string> = {
  MALFORMED_REQUEST: 'JSON mal formado, método no permitido o petición por HTTP sin cifrar (GraphQL: GRAPHQL_BAD_REQUEST, mismo texto «La petición no es válida.»)',
  UNSUPPORTED_MEDIA_TYPE: 'el cuerpo no es application/json (GraphQL no lo distingue)',
  GATEWAY_TIMEOUT: 'traducción cerrada del BFF (decisión del humano, MOVIL #3): 408/504 del Gateway y plazo agotado → 504; GraphQL reenvía el estado del Gateway',
  BAD_GATEWAY: 'traducción cerrada del BFF (decisión del humano, MOVIL #3): cualquier otro estado inesperado del Gateway → 502 sin cuerpo; GraphQL reenvía el estado del Gateway'
};
/** Códigos de GraphQL que el BFF todavía no necesita, y por qué. Al llegar la pantalla que los usa, pasan al catálogo del BFF (y salen de esta tabla). */
const NOT_YET_IN_BFF: Record<string, string> = {
  GRAPHQL_VALIDATION_FAILED: 'no aplica: son de la capa GraphQL', GRAPHQL_OPERATION_NOT_ALLOWED: 'no aplica: son de la capa GraphQL', GRAPHQL_QUERY_TOO_COMPLEX: 'no aplica: son de la capa GraphQL',
  GRAPHQL_PARSE_FAILED: 'no aplica: son de la capa GraphQL', GRAPHQL_BAD_REQUEST: 'no aplica: son de la capa GraphQL', GRAPHQL_TIMEOUT: 'no aplica: son de la capa GraphQL',
  HOLD_EXPIRED: 'compra (M2)', HOLD_ALREADY_CONSUMED: 'compra (M2)', SEAT_TAKEN: 'compra (M2)', SEAT_CABIN_MISMATCH: 'compra (M2)', INFANT_SEAT_NOT_ALLOWED: 'compra (M2)', INFANT_WITHOUT_ADULT: 'compra (M2)',
  PASSENGER_COUNT_MISMATCH: 'compra (M2)', DOCUMENT_EXPIRED: 'compra (M2)', PASSPORT_REQUIRED_INTERNATIONAL: 'compra (M2)', PAYMENT_REFERENCE_INVALID: 'compra (M2)', PAYMENT_NOT_AUTHORIZED: 'compra (M2)',
  AMOUNT_MISMATCH: 'compra (M2)', PNR_CREATION_FAILED: 'compra (M2)', BOOKING_NOT_CONFIRMED: 'compra (M2)', TICKET_ISSUANCE_FAILED: 'compra (M2)', TICKET_ALREADY_ISSUED: 'compra (M2)',
  BAGGAGE_LIMIT_EXCEEDED: 'postventa (M3)', FARE_NOT_CHANGEABLE: 'postventa (M3)', CHANGE_OFFER_EXPIRED: 'postventa (M3)', QUOTE_EXPIRED: 'postventa (M3)', ALREADY_CANCELLED: 'postventa (M3)',
  BOOKING_NOT_CANCELLABLE: 'postventa (M3)', CUTOFF_PASSED: 'postventa (M3)', CHECK_IN_NOT_AVAILABLE: 'check-in (M4)', CHECK_IN_FAILED: 'check-in (M4)', BOARDING_PASS_NOT_AVAILABLE: 'check-in (M4)',
  FLIGHT_ALREADY_DEPARTED: 'check-in / estado (M3-M4)', FLIGHT_CANCELLED: 'check-in / estado (M3-M4)', INVALID_STATUS_TRANSITION: 'administración: la app no la tiene', FLIGHT_ALREADY_EXISTS: 'administración: la app no la tiene',
  FLIGHT_NOT_READY: 'administración: la app no la tiene', PROMOTION_DISCOUNT_OUT_OF_RANGE: 'administración: la app no la tiene'
};

describe('catálogo de errores del BFF frente al de GraphQL (H5)', () => {
  it('se leyó el catálogo de GraphQL completo', () => { expect(graphqlCodes.length).toBeGreaterThan(40); expect(graphqlCodes).toContain('VALIDATION_FAILED'); });

  it('cada código del BFF existe en GraphQL con EXACTAMENTE el mismo texto, salvo los propios del BFF (tabla explícita)', () => {
    for (const code of knownCodes()) {
      if (code in BFF_ONLY) { expect(graphqlCodes).not.toContain(code); continue; }
      expect({ code, inGraphql: graphqlCodes.includes(code) }).toEqual({ code, inGraphql: true });
      expect({ code, message: fromGatewayFailure({ status: 400, body: { code } }).message }).toEqual({ code, message: messageOf(code) });
    }
  });
  it('los códigos propios del BFF tienen el mismo texto que su equivalente de GraphQL (MALFORMED_REQUEST ↔ GRAPHQL_BAD_REQUEST)', () => {
    expect(fromGatewayFailure({ status: 400, body: { code: 'MALFORMED_REQUEST' } }).message).toBe(messageOf('GRAPHQL_BAD_REQUEST'));
    expect(Object.keys(BFF_ONLY).sort()).toEqual(knownCodes().filter((c) => !graphqlCodes.includes(c)).sort());
  });
  it('cada código de GraphQL está en el BFF o en la tabla de los que aún no necesita: si GraphQL agrega uno, hay que decidirlo', () => {
    const bff = new Set(knownCodes());
    const undecided = graphqlCodes.filter((code) => !bff.has(code) && !(code in NOT_YET_IN_BFF));
    expect(undecided).toEqual([]);
    for (const code of Object.keys(NOT_YET_IN_BFF)) { expect(graphqlCodes).toContain(code); expect(bff.has(code)).toBe(false); } // la tabla no guarda códigos que ya están o que ya no existen
  });

  it('la categoría por estado HTTP es la misma', () => {
    for (const status of [200, 400, 401, 403, 404, 409, 410, 422, 429, 500, 502, 503, 504, 599]) for (const code of [undefined, 'VALIDATION_FAILED', 'RATE_LIMIT_EXCEEDED', 'X']) expect({ status, code, c: categoryFor(status, code) }).toEqual({ status, code, c: graphql.categoryFor(status, code) });
  });
  it('la traducción de una respuesta del Gateway es la misma (código, categoría, mensaje, estado y Retry-After) para los códigos que comparten', () => {
    const shared = knownCodes().filter((code) => graphqlCodes.includes(code));
    const types = ['https://flight-platform.dev/problems/email-not-verified', 'https://flight-platform.dev/problems/web-payments-disabled', 'https://evil.example/web-payments-disabled', undefined];
    // Solo los estados que el BFF CONSERVA (traducción cerrada, MOVIL #3). Los demás se traducen distinto a propósito: ver la prueba siguiente.
    for (const status of [400, 401, 403, 404, 409, 410, 413, 422, 429]) {
      const bodies: unknown[] = [undefined, {}, { code: 'CODIGO_RARO' }, { code: 'UNAUTHORIZED' }, ...shared.map((code) => ({ code })), ...types.map((type) => ({ type }))];
      for (const body of bodies) for (const retryAfter of [null, '7']) {
        const failure: GatewayFailure = { status, body, retryAfter };
        const a = fromGatewayFailure(failure); const b = graphql.fromGatewayFailure(failure);
        expect({ failure, ...pick(a) }).toEqual({ failure, ...pick(b) });
      }
    }
    // Un cuerpo no válido del Gateway nunca filtra un código ni un texto propio de GraphQL en ninguno de los dos.
    expect(pick(fromGatewayFailure({ status: 409, body: { code: 'HOLD_EXPIRED' }, invalidBody: true }))).toEqual(pick(graphql.fromGatewayFailure({ status: 409, body: { code: 'HOLD_EXPIRED' }, invalidBody: true })));
  });
  it('diferencia intencional (traducción cerrada): 408/504 → 504 GATEWAY_TIMEOUT, 503 → 503 y todo lo demás → 502 BAD_GATEWAY, sin cuerpo; GraphQL reenvía el estado del Gateway', () => {
    for (const status of [408, 504]) expect(pick(fromGatewayFailure({ status, body: { code: 'HOLD_EXPIRED' } }))).toMatchObject({ code: 'GATEWAY_TIMEOUT', httpStatus: 504, category: 'UNAVAILABLE' });
    expect(pick(fromGatewayFailure({ status: 503, body: {} }))).toMatchObject({ code: 'GATEWAY_UNAVAILABLE', httpStatus: 503 });
    for (const status of [100, 301, 405, 500, 501, 502, 505, 599]) expect(pick(fromGatewayFailure({ status, body: { code: 'SEAT_TAKEN', detail: 'interno' } }))).toMatchObject({ code: 'BAD_GATEWAY', httpStatus: 502, message: 'El servicio respondió algo inesperado. Inténtalo en unos segundos.' });
    expect(graphql.fromGatewayFailure({ status: 501, body: {} }).httpStatus).toBe(501); // lo que el BFF ya NO hace
  });
  it('diferencia intencional comprobada: un código de compra que el BFF aún no tiene cae al genérico, no al texto de GraphQL', () => {
    expect(fromGatewayFailure({ status: 409, body: { code: 'HOLD_EXPIRED' } })).toMatchObject({ code: 'UNKNOWN_GATEWAY_ERROR', message: 'No pudimos completar la operación.' });
    expect(graphql.fromGatewayFailure({ status: 409, body: { code: 'HOLD_EXPIRED' } }).code).toBe('HOLD_EXPIRED');
  });
});
const pick = (e: { code: string; category: string; message: string; httpStatus: number; retryAfterSeconds: number | null }): Record<string, unknown> => ({ code: e.code, category: e.category, message: e.message, httpStatus: e.httpStatus, retryAfterSeconds: e.retryAfterSeconds });
