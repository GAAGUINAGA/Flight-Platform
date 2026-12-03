import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { contractLoggerOptions, resolveRequestId } from '@flight-platform/shared';

// Registro HTTP del Gateway (F12d1, audit-61 H1; ADR-F12d1-07). Los campos del contrato salen de la línea que pino-http ya escribe
// (`res.statusCode` → `status`, `responseTime` → `latency_ms`) más tres campos de nivel superior calculados al terminar la respuesta:
// `operation` (ruta plantilla, p. ej. `POST /api/v2/vuelos/bookings/:id`), `correlationId` y `requestId`. Se agregan con `customSuccessObject` /
// `customErrorObject`, no con `customProps`: este último también corre al iniciar la petición y duplicaría las claves en el JSON.
type HttpRequest = IncomingMessage & { baseUrl?: string; route?: { path?: unknown }; header?: (name: string) => string | undefined };
const generated = new WeakMap<object, string>();

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** Ruta plantilla de Express; sin ruta (404, preflight) un valor fijo para no registrar rutas arbitrarias. */
export function routeOperation(req: HttpRequest): string {
  const path = typeof req.route?.path === 'string' ? req.route.path : undefined;
  return `${req.method ?? 'GET'} ${path ? `${req.baseUrl ?? ''}${path}` : '(sin ruta)'}`;
}

export function httpContractProps(req: HttpRequest, res: ServerResponse): { operation: string; correlationId: string; requestId: string } {
  const correlationId = text(res.getHeader('x-correlation-id')) ?? text(req.headers['x-correlation-id']) ?? randomUUID();
  // v2 responde con `X-Request-Id`; en v1 no se agrega esa cabecera (las respuestas no cambian): se usa la de la petición o una generada por operación.
  const sent = text(res.getHeader('x-request-id'));
  let requestId = sent;
  if (!requestId) { requestId = generated.get(req) ?? resolveRequestId(req.headers['x-request-id']); generated.set(req, requestId); }
  return { operation: routeOperation(req), correlationId, requestId };
}

/** Opciones de `pinoHttp` del Gateway (las mismas que usa `createGatewayApp`). */
export function gatewayPinoHttpOptions() {
  return {
    ...contractLoggerOptions('gateway'),
    customSuccessObject: (req: IncomingMessage, res: ServerResponse, value: object) => ({ ...value, ...httpContractProps(req as HttpRequest, res) }),
    customErrorObject: (req: IncomingMessage, res: ServerResponse, _error: Error, value: object) => ({ ...value, ...httpContractProps(req as HttpRequest, res) })
  };
}
