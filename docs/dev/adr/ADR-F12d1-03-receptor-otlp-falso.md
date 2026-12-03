# ADR-F12d1-03 — Formato del receptor OTLP falso de las pruebas
- Estado: Aceptado · Fecha: 2026-11-27 · Fase/Tarea: F12d1 / T12
## Contexto
La integración de F12d-1 debe correr sin Docker, con procesos reales que exportan a algo que la prueba pueda inspeccionar.
## Decisión
- `scripts/local-platform/otlp-receiver.cjs`: servidor HTTP solo en `127.0.0.1` que acepta `POST /v1/traces` en **OTLP/HTTP JSON** (`OTEL_EXPORTER_OTLP_PROTOCOL=http/json`; el exportador `exporter-trace-otlp-http` ya emite JSON), responde `200 {}` y aplana cada span a `{ service, resource, traceId, spanId, parentSpanId, name, kind, attrs, status, links, events }` (ids en hex, atributos en objeto). También guarda el texto crudo de cada petición para buscar valores sembrados.
- Como módulo (`startReceiver()`, puerto 0) lo usa la prueba; como CLI (`--port`, `--out archivo.jsonl`) sirve para recorrer `local:journey` sin Docker. Nunca imprime el contenido de los spans.
- Los procesos de la prueba (`packages/shared/test/fixtures/telemetry/*.cjs`) usan el código real compilado (`shared` con el arranque, Express, undici, gRPC, Prisma del cliente de pricing contra el Postgres local, `FetchHttpPoster` de Webhooks y `GrpcStockPusher` del Gateway). Se lanzan con `child_process`, se cierran por PID en `afterAll` y no se detiene ningún otro `node`.
- `FP_TRACE_PROPAGATE_TO=127.0.0.1` en los fixtures: los puertos aleatorios de la prueba no están en la lista por defecto de la plataforma.
## Consecuencias
El receptor no valida el contrato OTLP completo (no es un Collector); la verificación con Jaeger real queda para el humano (perfil `trazas`). En Windows `SIGTERM` termina el proceso sin cierre ordenado, por eso el tope de vaciado de TEL-I7 se mide con `shutdownTelemetry()` en un fixture propio (`flush.cjs`).
