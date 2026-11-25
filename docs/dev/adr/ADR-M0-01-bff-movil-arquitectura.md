# ADR-M0-01 — BFF móvil: Proxy + BFF + Aggregator entre la app y el Gateway
- Estado: **Aceptado** (decisiones D2 y D7 del humano, 2026-11-24) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
La app Android necesita un punto de entrada propio. Hoy la web usa `platform/graphql` (solo operaciones conocidas, CORS de la web). El Gateway (`/api/v2/vuelos`) es el único contrato que consumen los clientes; su cupo de ritmo es por `sub`, compartido entre canales. El Gateway está en Render (se duerme) y el BFF irá en Cloud Run.
## Decisión
Un servicio REST `/mobile/v1` en **`apps/mobile-bff`**, NestJS + TypeScript (adaptador Express), arquitectura hexagonal, **app propia del monorepo con su `package.json`, su lock y su Dockerfile, fuera de los workspaces y separada del Gateway**. Cloud Run `us-east1`, mínimo 0 instancias. Hace de:
1. **PROXY:** tabla fija de rutas (sin reenvío comodín); valida el JWT de Supabase con JWKS (RS256/ES256, `iss`, `aud`, `exp`); limita el ritmo; reenvía con lista blanca de cabeceras. **La autenticación va directo de la app a Supabase: el BFF nunca ve contraseñas ni emite tokens.**
2. **BFF:** respuestas por pantalla con lista blanca de campos; errores en una forma única con `fields` (campo y pasajero); la app **nunca envía precios** (el servidor calcula).
3. **AGGREGATOR:** E04, E07, E13 y E21 (una parte obligatoria y partes opcionales que degradan a `null` + `degraded[]`; ≤ 8 llamadas al Gateway; sin reintentos en el BFF).

Además E24 (validación de pasajeros, ADR-M0-04). **Arranque en frío = espera, no error:** plazos largos, despertar previo de las escrituras, reintento y pantalla de espera (diseño §2.8). **Propaga `traceparent` y el ID de correlación** (preparación de F12d; puerto `Telemetry` vacío).
## Condiciones
- No se toca el `package.json` ni el `package-lock.json` de la raíz (evita conflictos con `fix/contrato-booking`); si fuera inevitable, se rebasa sobre `main` tras fusionar esa entrega. Las reglas compartidas se copian por script (`sync-shared-rules`), sin depender de `@flight-platform/shared`.
- Puerto local 4100.
## Consecuencias
Sin cambios en servicios existentes ni en contratos con Booking (regla A). Catálogo de errores duplicado de GraphQL con prueba de deriva (extraerlo: BACKLOG). Plan de reserva: Express sin Nest si el arranque en frío resulta un problema. Detalle: `docs/dev/movil-diseno.md` §2.
