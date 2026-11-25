# ADR-M0-01 — BFF móvil: Proxy + BFF + Aggregator entre la app y el Gateway
- Estado: **Propuesto** (a la espera de D2 y D7 del humano) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
La app Android necesita un punto de entrada propio. Hoy la web usa `platform/graphql` (solo operaciones conocidas, CORS de la web). El Gateway (`/api/v2/vuelos`) es el único contrato que consumen los clientes; su cupo de ritmo es por `sub`, compartido entre canales.
## Decisión
Un servicio REST `/mobile/v1` (`platform/mobile-bff`, NestJS + TypeScript, hexagonal, Cloud Run `us-east1`, mínimo 0) que:
1. **PROXY:** tabla fija de rutas (sin reenvío comodín), valida el JWT de Supabase con JWKS (RS256/ES256, `iss`, `aud`, `exp`), limita el ritmo y reenvía con lista blanca de cabeceras (`Authorization`, `X-Correlation-Id`, `X-Request-Id` nuevo, `X-Device-Fingerprint`, `Idempotency-Key`).
2. **BFF:** respuestas por pantalla con lista blanca de campos; errores en una forma única que conserva campo y pasajero (`fields`).
3. **AGGREGATOR:** E04, E07, E13 y E21; una parte obligatoria y partes opcionales que degradan a `null` + `degraded[]`; ≤ 8 llamadas al Gateway por llamada de la app; sin reintentos en el BFF.
Sin secretos propios, sin base de datos, sin rutas de administrador, sin CORS.
## Consecuencias
- No cambia ningún servicio existente ni contratos con Booking (regla A).
- Un catálogo de errores duplicado de GraphQL, con prueba de deriva; extraerlo queda en BACKLOG.
- Alternativas descartadas: Express sin Nest (reserva), .NET minimal API, ampliar GraphQL, GraphQL directo desde la app.
- Detalle: `docs/dev/movil-diseno.md` §2.
