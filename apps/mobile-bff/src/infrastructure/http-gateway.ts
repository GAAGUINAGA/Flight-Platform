/* global fetch, Response, AbortSignal, TextDecoder, Buffer */
import { URL } from 'node:url';
import { GatewayBadResponseError, GatewayNetworkError, type GatewayPort, type GatewayRequest, type GatewayResponse } from '../application/ports';

/** Tamaño máximo de una respuesta del Gateway (decisión MOVIL #4). Una búsqueda real pesa decenas de KB; por encima de esto la respuesta se descarta (502). */
export const MAX_GATEWAY_RESPONSE_BYTES = 5 * 1024 * 1024;

/** Códigos de error de red (de `error.cause.code`) que significan «no pude conectar con el Gateway» (503); cualquier otro fallo de protocolo con respuesta recibida es 502. */
const CONNECT_FAILURES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET']);
const causeCode = (error: unknown): string => { const cause = (error as { cause?: { code?: unknown } } | undefined)?.cause; return typeof cause?.code === 'string' ? cause.code : ''; };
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
      const code = causeCode(error);
      // Sin código conocido de conexión, pero con un código de protocolo de la respuesta (HPE_*, UND_ERR_*): el Gateway contestó algo inválido.
      if (!CONNECT_FAILURES.has(code) && (code.startsWith('HPE_') || code.startsWith('UND_ERR_'))) throw new GatewayBadResponseError('protocol');
      throw new GatewayNetworkError(false);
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
