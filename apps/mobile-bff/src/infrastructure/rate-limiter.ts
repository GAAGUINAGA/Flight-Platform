/**
 * Límite en memoria por instancia (ventana de 1 min). RIESGO CONOCIDO (diseño §2.5): la huella la genera el cliente y puede cambiarse; con varias instancias el límite no es global.
 * Es contención de abuso: la barrera real es el Gateway (por `sub`) y los topes por usuario.
 */
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  /** `retryAfterSeconds` > 0 si se excedió; `0` si pasa. */
  hit(key: string, limit: number): number {
    const now = this.now(); const current = this.windows.get(key);
    const state = !current || current.resetAt <= now ? { count: 0, resetAt: now + 60_000 } : current;
    state.count += 1; this.windows.set(key, state);
    if (this.windows.size > 10_000) for (const [name, value] of this.windows) if (value.resetAt <= now) this.windows.delete(name);
    return state.count > limit ? Math.max(1, Math.ceil((state.resetAt - now) / 1000)) : 0;
  }
}
