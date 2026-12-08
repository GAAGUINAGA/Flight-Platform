/* global fetch, Response, AbortSignal, TextDecoder, Buffer */
import { URL } from 'node:url';
import { GatewayBadResponseError, GatewayNetworkError, type GatewayPort, type GatewayRequest, type GatewayResponse } from '../application/ports';

/** Tamaño máximo de una respuesta del Gateway (decisión MOVIL #4). Una búsqueda real pesa decenas de KB; por encima de esto la respuesta se descarta (502). */
export const MAX_GATEWAY_RESPONSE_BYTES = 5 * 1024 * 1024;

/**
 * LISTA CERRADA de errores de CONEXIÓN (decisión del humano, auditoría MOVIL #5, H4.1): solo estos significan «no pude conectar con el Gateway» (503, o `warming` en frío).
 * Son los que ocurren ANTES de que exista una conexión con el Gateway: el puerto no escucha (`ECONNREFUSED`), el nombre no resuelve (`ENOTFOUND`, `EAI_AGAIN`),
 * no hay ruta (`EHOSTUNREACH`, `ENETUNREACH`) o el establecimiento de la conexión no termina (`ETIMEDOUT` del connect, `UND_ERR_CONNECT_TIMEOUT`).
 * Cualquier otro error de red o de protocolo (`UND_ERR_SOCKET`, `ECONNRESET`, `EPIPE`, un cierre a mitad de la respuesta, un 101 sin cambio de protocolo, TLS, un error sin código…)
 * ocurre con el Gateway ya conectado o es indeterminado: se trata como una respuesta inválida (502). Los plazos agotados se deciden antes, por la señal.
 */
export const CONNECT_FAILURES: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']);
/** Con Happy Eyeballs (varias direcciones) Node agrupa los fallos en un `AggregateError`: es de conexión solo si TODOS lo son. */
const isConnectFailure = (error: unknown): boolean => {
  const cause = (error as { cause?: { code?: unknown; errors?: Array<{ code?: unknown }> } } | undefined)?.cause;
  if (!cause) return false;
  if (typeof cause.code === 'string' && CONNECT_FAILURES.has(cause.code)) return true;
  return Array.isArray(cause.errors) && cause.errors.length > 0 && cause.errors.every((inner) => typeof inner.code === 'string' && CONNECT_FAILURES.has(inner.code));
};
const isJson = (contentType: string | null): boolean => /^application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/i.test(contentType ?? '');

/**
 * Adaptador HTTP del Gateway (fetch). Clasificación (diseño §2.4):
 *  - no se pudo conectar → `GatewayNetworkError` (503);  - el plazo (cabeceras Y cuerpo) se agotó → `GatewayNetworkError(timedOut)` (504 / 503 warming en frío);
 *  - el Gateway respondió algo inválido (3xx, protocolo roto, cuerpo cortado, demasiado grande) → `GatewayBadResponseError` (502).
 * `redirect: 'manual'`: un 3xx se devuelve tal cual y la tabla lo traduce a 502 (nunca se sigue). El plazo cubre la respuesta COMPLETA.
 */
export class HttpGateway implements GatewayPort {
  constructor(private readonly baseUrl: string, private readonly fetchImpl: typeof fetch = fetch, private readonly maxResponseBytes: number = MAX_GATEWAY_RESPONSE_BYTES) {}
  async send(request: GatewayRequest): Promise<GatewayResponse> {
    const url = new URL(`${this.baseUrl}${request.path}`);
    for (const [name, value] of Object.entries(request.query ?? {})) if (value !== undefined && value !== '') url.searchParams.set(name, value);
    const headers: Record<string, string> = { Accept: 'application/json', ...request.headers };
    if (request.body !== undefined) headers['Content-Type'] = 'application/json';
    const signal = AbortSignal.timeout(request.timeoutMs);
    const timedOut = (): GatewayNetworkError => new GatewayNetworkError(true);
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: request.method, headers, ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}), signal, redirect: 'manual' });
    } catch (error) {
      if (signal.aborted) throw timedOut();
      if (isConnectFailure(error)) throw new GatewayNetworkError(false);
      throw new GatewayBadResponseError('after-connect'); // cualquier otro fallo de red o protocolo: lista cerrada, 502
    }
    const retryAfter = response.headers.get('retry-after');
    if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => undefined); return { status: response.status, body: undefined, retryAfter: null, invalidBody: false }; }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > this.maxResponseBytes) { await response.body?.cancel().catch(() => undefined); throw new GatewayBadResponseError('too-large'); }
    let text: string;
    try { text = await this.readBody(response); } catch (error) {
      if (error instanceof GatewayBadResponseError) throw error;
      if (signal.aborted) throw timedOut(); // el plazo cubre también la llegada del cuerpo
      throw new GatewayBadResponseError('truncated'); // la conexión se cerró a mitad del cuerpo
    }
    if (response.status === 204 || text === '') return { status: response.status, body: undefined, retryAfter, invalidBody: false };
    if (!isJson(response.headers.get('content-type'))) return { status: response.status, body: undefined, retryAfter, invalidBody: true };
    try { return { status: response.status, body: JSON.parse(text), retryAfter, invalidBody: false }; } catch { return { status: response.status, body: undefined, retryAfter, invalidBody: true }; }
  }

  private async readBody(response: Response): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > this.maxResponseBytes) { await reader.cancel().catch(() => undefined); throw new GatewayBadResponseError('too-large'); }
      chunks.push(value);
    }
    return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
  }
}
