import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { createRemoteJWKSet, importSPKI, jwtVerify, type JWTVerifyGetKey, type KeyLike } from 'jose';
import type { JwtIssuer } from './config';
import type { TokenVerifier, Viewer } from '../application/ports';

/**
 * Valida el JWT de Supabase contra los mismos emisores del Gateway: solo RS256/ES256 (sin `none` ni HS*), con `iss`, `aud`, `exp` y `sub` OBLIGATORIOS (un token sin `exp` se rechaza) y una tolerancia de reloj de 30 s (`CLOCK_TOLERANCE_SECONDS`: la desviación habitual entre un teléfono y el servidor).
 * El BFF no guarda sesión ni emite tokens, y no usa el rol (`app_role`) para decidir nada: un administrador que usa la app opera como cliente.
 */
/** Algoritmos aceptados (los de Supabase: RS256 con la clave heredada, ES256 con las claves de firma nuevas). Nunca `none` ni HS*. */
export const ACCEPTED_ALGORITHMS = ['RS256', 'ES256'];
/** Tolerancia de reloj, en segundos. */
export const CLOCK_TOLERANCE_SECONDS = 30;

export class JoseTokenVerifier implements TokenVerifier {
  private readonly keys = new Map<JwtIssuer, JWTVerifyGetKey | KeyLike>();
  constructor(private readonly issuers: JwtIssuer[]) {}
  private async keyFor(issuer: JwtIssuer): Promise<JWTVerifyGetKey | KeyLike> {
    let key = this.keys.get(issuer);
    if (!key) { key = issuer.jwksUri ? createRemoteJWKSet(new URL(issuer.jwksUri)) : await importSPKI(readFileSync(issuer.publicKeyFile!, 'utf8'), 'RS256'); this.keys.set(issuer, key); }
    return key;
  }
  async verify(token: string): Promise<Viewer | undefined> {
    for (const issuer of this.issuers) {
      try {
        const key = await this.keyFor(issuer); const options = { issuer: issuer.iss, audience: issuer.aud, algorithms: ACCEPTED_ALGORITHMS, clockTolerance: CLOCK_TOLERANCE_SECONDS, requiredClaims: ['exp', 'sub'] };
        const { payload } = typeof key === 'function' ? await jwtVerify(token, key, options) : await jwtVerify(token, key, options);
        if (typeof payload.sub !== 'string' || payload.sub.length === 0) continue;
        const metadata = (typeof payload.user_metadata === 'object' && payload.user_metadata !== null ? payload.user_metadata : {}) as Record<string, unknown>;
        const name = [metadata.full_name, metadata.name].find((value): value is string => typeof value === 'string' && value.length > 0 && value.length <= 120) ?? null;
        return { userId: payload.sub, emailVerified: payload.email_verified === true, name };
      } catch { /* probar el siguiente emisor */ }
    }
    return undefined;
  }
}
