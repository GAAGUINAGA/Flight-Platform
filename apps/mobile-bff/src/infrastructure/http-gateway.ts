/* global fetch, Response, AbortSignal */
import { URL } from 'node:url';
import { GatewayNetworkError, type GatewayPort, type GatewayRequest, type GatewayResponse } from '../application/ports';

/** Adaptador HTTP del Gateway (fetch). Plazo máximo por llamada; un fallo de red o un plazo agotado es `GatewayNetworkError` (nunca el detalle interno). `redirect: 'error'`. */
export class HttpGateway implements GatewayPort {
  constructor(private readonly baseUrl: string, private readonly fetchImpl: typeof fetch = fetch) {}
  async send(request: GatewayRequest): Promise<GatewayResponse> {
    const url = new URL(`${this.baseUrl}${request.path}`);
    for (const [name, value] of Object.entries(request.query ?? {})) if (value !== undefined && value !== '') url.searchParams.set(name, value);
    const headers: Record<string, string> = { Accept: 'application/json', ...request.headers };
    if (request.body !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: request.method, headers, ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}), signal: AbortSignal.timeout(request.timeoutMs), redirect: 'error' });
    } catch (error) { throw new GatewayNetworkError((error as { name?: string } | undefined)?.name === 'TimeoutError'); }
    const retryAfter = response.headers.get('retry-after');
    if (response.status === 204) return { status: 204, body: undefined, retryAfter, invalidBody: false };
    const text = await response.text().catch(() => '');
    if (text === '') return { status: response.status, body: undefined, retryAfter, invalidBody: false };
    try { return { status: response.status, body: JSON.parse(text), retryAfter, invalidBody: false }; } catch { return { status: response.status, body: undefined, retryAfter, invalidBody: true }; }
  }
}
