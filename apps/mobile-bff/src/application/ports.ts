/** Puertos del BFF (hexagonal): lo que la aplicación necesita del mundo exterior. Los adaptadores viven en `infrastructure/`. */
export interface GatewayRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, string | undefined>;
  headers: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
}
export interface GatewayResponse { status: number; body: unknown; retryAfter: string | null; invalidBody: boolean }
export interface GatewayPort { send(request: GatewayRequest): Promise<GatewayResponse> }
/** Fallo de red o de plazo al llamar al Gateway (el adaptador lo lanza; el cliente lo traduce a GATEWAY_UNAVAILABLE). */
/** El Gateway RESPONDIÓ, pero con algo que el BFF no puede usar (redirección, protocolo roto, cuerpo cortado o demasiado grande): el cliente lo traduce a 502 BAD_GATEWAY, frío o activo. */
export class GatewayBadResponseError extends Error { constructor(readonly reason: string) { super('gateway bad response'); this.name = 'GatewayBadResponseError'; } }
/** El Gateway no respondió: `timedOut` = se agotó el plazo (→ 504); si no, no se pudo conectar (→ 503). */
export class GatewayNetworkError extends Error { constructor(readonly timedOut = false) { super('gateway network error'); this.name = 'GatewayNetworkError'; } }

export interface Viewer { userId: string; emailVerified: boolean; name: string | null }
export interface TokenVerifier { verify(token: string): Promise<Viewer | undefined> }
export interface Clock { now(): number }

/** Puerto de telemetría. En M1 solo hay una implementación vacía (no-op): F12d aportará el adaptador OpenTelemetry. */
export interface SpanHandle { setAttribute(name: string, value: string | number | boolean): void; end(): void }
export interface Telemetry {
  startSpan(name: string, attributes?: Record<string, string | number | boolean>): SpanHandle;
  recordError(error: unknown, attributes?: Record<string, string | number | boolean>): void;
}

export interface RequestContext {
  correlationId: string;
  requestId: string;
  traceparent?: string;
  tracestate?: string;
  fingerprint?: string;
  token?: string;
  viewer?: Viewer;
  /** Ids de los pasajeros enviados (para resolver `passengerId` en `fields`). */
  passengerIds?: Array<string | undefined>;
  gatewayCalls: number;
}
