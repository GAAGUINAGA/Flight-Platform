# ADR-F12d1-02 — Cómo se importa el arranque sin cargar antes el índice de `shared`
- Estado: Aceptado · Fecha: 2026-11-27 · Fase/Tarea: F12d1 / T1, T8
## Contexto
Las instrumentaciones parchean `http`, `express`, `@grpc/grpc-js` y Prisma al cargarse esos módulos, así que el SDK debe iniciar antes. El índice de `@flight-platform/shared` importa `@grpc/grpc-js` y `nestjs-pino`, por lo que `import '@flight-platform/shared'` como primera línea los cargaría antes del SDK.
## Decisión
- Cada `main.ts` empieza con `import '@flight-platform/shared/dist/src/telemetry/start';` (ruta profunda al JS compilado; `shared` no tiene mapa `exports`). Va antes de `reflect-metadata` y de `bind-host`.
- `start.ts` solo importa `./runtime`, que solo importa `./config` (más `node:process` y `node:timers`). El SDK completo vive en `sdk.ts` y se carga con `require` perezoso solo si `TELEMETRY_TARGET=lab` y `OTEL_SDK_DISABLED` no es `true`: con la telemetría apagada no se carga ningún módulo de OpenTelemetry.
- `service.name`: `OTEL_SERVICE_NAME` o, si falta, se deduce del archivo de arranque (`.../inventory-service/dist/main.js` → `fp-inventory`). `TELEMETRY_TARGET=google` aborta el arranque con un mensaje claro (es de F12d4); cualquier otro fallo del SDK se registra en stderr y el servicio arranca igual.
- GraphQL agrega `@flight-platform/shared` como dependencia; su Dockerfile y su workflow construyen `shared` antes. El Gateway en Render (`platform/api-gateway/Dockerfile`) ya construía `shared`: verificado.
- TEL-U6 (`packages/shared/test/telemetry-startup.spec.ts`) comprueba de forma estática que esa sea la primera sentencia de los 10 `main.ts` y que el punto de entrada no importe nada pesado.
## Consecuencias
Cualquier `main.ts` nuevo debe seguir la regla (la prueba cubre los 10 actuales). El módulo de registros y el helper del scheduler sí se exportan por el índice porque no dependen del SDK.
