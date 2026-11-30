/* global fetch, AbortSignal */
import { withoutTracePropagation } from '@flight-platform/shared';
import { HttpPoster } from '../../application/ports';
export class FetchHttpPoster implements HttpPoster { async post(url: string, body: string, headers: Record<string, string>, timeoutMs: number): Promise<number> { // Los suscriptores son siempre clientes externos: sin contexto de traza, sea cual sea su URL (audit-58 H1).
    const response = await withoutTracePropagation(() => fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })); return response.status; } }
