# ADR-F12d1-01 — Versiones exactas de OpenTelemetry
- Estado: Aceptado · Fecha: 2026-11-27 · Fase/Tarea: F12d1 / T1, T2
## Contexto
La plataforma corre en Node 20 (`.nvmrc`, imágenes `node:20-slim`) con Prisma `6.12.0` exacto. Las versiones más recientes de `@opentelemetry/sdk-node` (0.30x) y de las instrumentaciones de contrib (`express`, `undici`, `graphql`, `pino` 0.7x) exigen Node >= 22.15 y arrastran `@opentelemetry/instrumentation` 0.301.
## Decisión
Se fija (versión exacta, sin `^`) la familia **API 1.9.0 / SDK 2.1.0 / experimental 0.205.0**, que declara `engines: ^18.19 || >=20.6`, en `packages/shared` (D-8):
- `@opentelemetry/api` 1.9.0, `core` / `resources` / `sdk-trace-base` / `sdk-trace-node` 2.1.0, `semantic-conventions` 1.37.0.
- `exporter-trace-otlp-http` 0.205.0 (OTLP/HTTP JSON), `instrumentation` 0.205.0.
- Instrumentaciones: `http` 0.205.0, `grpc` 0.205.0, `express` 0.54.0, `undici` 0.16.0, `graphql` 0.53.0, `pino` 0.52.0 (todas dependen de `instrumentation` ^0.205.0, así que hay una sola copia).
- `@prisma/instrumentation` **6.12.0** (igual que Prisma).
- No se usa `sdk-node` ni `getNodeAutoInstrumentations()`: se compone `NodeTracerProvider` + `BatchSpanProcessor` a mano para cargar solo lo necesario (arranque en frío, B-052).
- `sdk-trace-node` y `sdk-trace-base` 2.1.0 muestran un aviso de deprecación (paquete `sdk-trace`); no afecta a la API y se revisará al subir de Node.
## Consecuencias
Subir a las versiones 0.30x exige antes subir Node a 22 (ADR aparte). `OTEL_SEMCONV_STABILITY_OPT_IN=http` se fija por omisión al arrancar el SDK para que `http` emita `http.request.method`, `http.route` y `http.response.status_code` (los de la lista blanca).
