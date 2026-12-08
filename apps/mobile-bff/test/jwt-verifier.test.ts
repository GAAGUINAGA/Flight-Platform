/* global Buffer, TextEncoder */
import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type JWK, type KeyLike } from 'jose';
import request from 'supertest';
import { JoseTokenVerifier } from '../src/infrastructure/jose-verifier';
import { harness, ok, type Harness } from './helpers';

/**
 * H1 (auditoría MOVIL #1): el verificador REAL (JoseTokenVerifier) contra un JWKS REAL: un servidor HTTP local que publica claves generadas en la prueba.
 * Sin el verificador falso de helpers.ts. Un token solo vale si trae `exp`, `sub`, el `iss` y la `aud` configurados, un algoritmo RS256/ES256 y firma válida.
 */
const ISS = 'https://project.example.test/auth/v1';
const AUD = 'authenticated';
let server: Server; let jwksUri: string;
let rsa: { privateKey: KeyLike; publicJwk: JWK }; let ec: { privateKey: KeyLike; publicJwk: JWK }; let other: { privateKey: KeyLike };
let h: Harness | undefined;

async function pair(alg: string, kid: string): Promise<{ privateKey: KeyLike; publicJwk: JWK }> {
  const { publicKey, privateKey } = await generateKeyPair(alg, { extractable: true });
  return { privateKey, publicJwk: { ...(await exportJWK(publicKey)), kid, alg, use: 'sig' } };
}
beforeAll(async () => {
  rsa = await pair('RS256', 'rsa-1'); ec = await pair('ES256', 'ec-1'); other = await pair('RS256', 'rsa-1'); // «other»: otra clave con el MISMO kid (firma de un atacante)
  server = createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ keys: [rsa.publicJwk, ec.publicJwk] })); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  jwksUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/jwks.json`;
});
afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });
afterEach(async () => { await h?.app.close(); h = undefined; });

const now = (): number => Math.floor(Date.now() / 1000);
interface Opts { alg?: string; kid?: string; key?: KeyLike; iss?: string; aud?: string; exp?: number | null; sub?: string | null }
async function sign(o: Opts = {}): Promise<string> {
  const alg = o.alg ?? 'RS256';
  let jwt = new SignJWT({ email_verified: true, user_metadata: { full_name: 'Ana' } }).setProtectedHeader({ alg, kid: o.kid ?? (alg === 'ES256' ? 'ec-1' : 'rsa-1') }).setIssuer(o.iss ?? ISS).setAudience(o.aud ?? AUD).setIssuedAt(now() - 10);
  if (o.sub !== null) jwt = jwt.setSubject(o.sub ?? 'user-123');
  if (o.exp !== null) jwt = jwt.setExpirationTime(o.exp ?? now() + 600);
  return jwt.sign(o.key ?? (alg === 'ES256' ? ec.privateKey : rsa.privateKey));
}
const b64 = (value: object | string): string => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
async function status(token: string): Promise<number> {
  h ??= await harness({ verifier: new JoseTokenVerifier([{ iss: ISS, aud: AUD, jwksUri }]), handler: () => ok({}) });
  return (await request(h.app.getHttpServer()).get('/mobile/v1/me').set('Authorization', `Bearer ${token}`)).status;
}

describe('JWT contra un JWKS real (GET /mobile/v1/me)', () => {
  it('token válido RS256 → 200', async () => { expect(await status(await sign())).toBe(200); });
  it('token válido ES256 → 200', async () => { expect(await status(await sign({ alg: 'ES256' }))).toBe(200); });
  it('vencido → 401 (aun con la tolerancia de 30 s)', async () => { expect(await status(await sign({ exp: now() - 120 }))).toBe(401); });
  it('vencido hace menos de la tolerancia → 200 (la tolerancia es pequeña y declarada)', async () => { expect(await status(await sign({ exp: now() - 10 }))).toBe(200); });
  it('sin exp → 401', async () => { expect(await status(await sign({ exp: null }))).toBe(401); });
  it('sin sub → 401', async () => { expect(await status(await sign({ sub: null }))).toBe(401); });
  it('alg none → 401', async () => { expect(await status(`${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: ISS, aud: AUD, sub: 'user-123', exp: now() + 600 })}.`)).toBe(401); });
  it('HS256 firmado con un secreto (también con la clave pública como secreto) → 401', async () => {
    const hs = (secret: Uint8Array): Promise<string> => new SignJWT({}).setProtectedHeader({ alg: 'HS256', kid: 'rsa-1' }).setIssuer(ISS).setAudience(AUD).setSubject('user-123').setExpirationTime(now() + 600).sign(secret);
    expect(await status(await hs(new TextEncoder().encode('un-secreto-cualquiera-de-32-bytes-ok!!')))).toBe(401);
    expect(await status(await hs(new TextEncoder().encode(JSON.stringify(rsa.publicJwk))))).toBe(401);
  });
  it('firma alterada → 401', async () => {
    const [head, body, sig] = (await sign()).split('.'); const flipped = `${sig.slice(0, -4)}${sig.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA'}`;
    expect(await status(`${head}.${body}.${flipped}`)).toBe(401);
    expect(await status(`${head}.${b64({ iss: ISS, aud: AUD, sub: 'admin', exp: now() + 600 })}.${sig}`)).toBe(401); // cuerpo cambiado con la firma original
  });
  it('firmado con otra clave que usa el mismo kid → 401', async () => { expect(await status(await sign({ key: other.privateKey }))).toBe(401); });
  it('otro iss → 401', async () => { expect(await status(await sign({ iss: 'https://otro.example.test/auth/v1' }))).toBe(401); });
  it('otra aud → 401', async () => { expect(await status(await sign({ aud: 'service_role' }))).toBe(401); });
  it('sin token o con basura → 401', async () => { expect(await status('no-es-un-jwt')).toBe(401); expect(await status('')).toBe(401); });
});
