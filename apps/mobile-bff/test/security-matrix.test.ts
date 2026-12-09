/* global fetch, Response, __dirname */
import { afterAll, describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { harness, ok, type Handler, type Harness } from './helpers';

/**
 * Matriz de seguridad del BFF (M2, defecto 2), por HTTP real (servidor escuchando en un puerto efímero, verificador de JWT de prueba): para CADA operación de
 * contracts/mobile/mobile-bff-openapi.yaml, sin Authorization → 401 UNAUTHENTICATED y sin llamar al Gateway; con token válido → no 401. Las públicas funcionan sin token.
 * Es la contraparte de SecurityMatrixTests.cs (que comprueba que la app SÍ envía el token donde el contrato lo exige).
 */
const spec = readFileSync(join(__dirname, '..', '..', '..', 'contracts', 'mobile', 'mobile-bff-openapi.yaml'), 'utf8').split(/\r?\n/);
interface Op { id: string; method: string; path: string; secured: boolean }
function operations(): Op[] {
  const ops: Op[] = []; let path = ''; let method = ''; let current: Op | undefined;
  for (const line of spec) {
    const p = /^ {2}(\/\S+):\s*$/.exec(line); if (p) { path = p[1]; continue; }
    const m = /^ {4}(get|post|put|delete|patch):\s*$/.exec(line); if (m) { method = m[1].toUpperCase(); continue; }
    const o = /^ {6}operationId:\s*(\w+)/.exec(line); if (o) { current = { id: o[1], method, path, secured: false }; ops.push(current); continue; }
    if (current && /^ {6}security:\s*\[\s*\{\s*bearerAuth/.test(line)) current.secured = true;
  }
  return ops;
}
const ID = '3f1c2a9e-5d1b-4c0e-9b6a-1a2b3c4d5e6f'; const HOLD = '8d0c6f4e-2b1a-4c3d-9e7f-5a6b7c8d9e0f';
const concrete = (p: string): string => p.replace('{flightNumber}', 'FP100').replace('{offerId}', 'offer-1').replace('{holdId}', HOLD).replace('{bookingId}', ID) + (p.includes('seatmaps') ? '?segmentIds=seg-1' : p.includes('status') ? '?date=2027-01-10' : '');
const handler: Handler = (r) => (r.path.endsWith('/health') ? ok({ status: 'HEALTHY' }) : ok({}));

const harnesses: Harness[] = [];
afterAll(async () => { await Promise.all(harnesses.map((h) => h.app.close())); });

describe('matriz de seguridad por HTTP real', () => {
  it('se leen todas las operaciones del contrato', () => {
    const ops = operations();
    expect(ops.length).toBeGreaterThanOrEqual(12);
    expect(ops.filter((o) => o.secured).map((o) => o.id).sort()).toEqual(['addBaggage', 'cancelBooking', 'changeSeats', 'checkIn', 'confirmDateChange', 'createBooking', 'createHold', 'getBaggageOptions', 'getBoardingPasses', 'getBookingDetail', 'getCancellationQuote', 'getHold', 'getHome', 'getMe', 'listBookings', 'quoteDateChange', 'releaseHold', 'validatePassengers']);
  });

  for (const op of operations()) {
    it(`${op.id} (${op.method} ${op.path}): ${op.secured ? 'sin token 401; con token no 401' : 'pública: sin token no es 401'}`, async () => {
      const h = await harness({ handler }); harnesses.push(h);
      await h.app.listen(0);
      const base = `http://127.0.0.1:${(h.app.getHttpServer().address() as AddressInfo).port}`;
      const body = op.method === 'POST' || op.method === 'PUT' ? JSON.stringify({}) : undefined;
      const headers = (token: boolean): Record<string, string> => ({ 'content-type': 'application/json', 'x-device-fingerprint': 'device-fingerprint-0001', 'idempotency-key': ID, ...(token ? { authorization: 'Bearer good' } : {}) });
      const anonymous = await fetch(base + concrete(op.path), { method: op.method, headers: headers(false), body });
      if (op.secured) {
        expect(anonymous.status).toBe(401);
        expect(((await anonymous.json()) as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
        expect(h.gateway.sent.filter((s) => !s.path.endsWith('/health'))).toHaveLength(0);
        const authed = await fetch(base + concrete(op.path), { method: op.method, headers: headers(true), body });
        expect(authed.status).not.toBe(401);
      } else expect(anonymous.status).not.toBe(401);
    });
  }

  it('E24 con token y datos válidos responde 200 o 422 (nunca 401); sin token, 401', async () => {
    const h = await harness({ handler }); harnesses.push(h); await h.app.listen(0);
    const base = `http://127.0.0.1:${(h.app.getHttpServer().address() as AddressInfo).port}`;
    const { request: example } = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'contracts', 'mobile', 'examples', 'validatePassengers.json'), 'utf8')) as { request: unknown };
    const request = (token: boolean): Promise<Response> => fetch(`${base}/mobile/v1/passengers/validate`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-fingerprint': 'device-fingerprint-0001', ...(token ? { authorization: 'Bearer good' } : {}) }, body: JSON.stringify(example) });
    expect([200, 422]).toContain((await request(true)).status);
    expect((await request(false)).status).toBe(401);
  });
});
