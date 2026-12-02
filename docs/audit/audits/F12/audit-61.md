# Auditoría F12 — #61

- Fecha: 2026-12-01 · Commit auditado: 91713e476341adb446af096e91113b1eeff5e509 · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ · TEL e2e 12/12, OPS-04 3/3 y controles negativos de cabecera y cuerpo con exit 1 esperado. Los registros de T18 y las reglas de TEL-I4 presentan los incumplimientos de abajo. |
| Pruebas de seguridad | ✔ · §2.5, incluidos RSV-SEC-02/04, redacción, TEL-I3 y TEL-I5. |
| Checklist de cierre | ✘ · Prisma, lint, build, audit, audit:policy y regeneración de contratos con exit 0. Las suites unitarias de CI pasaron. La carga del arranque añadió una mediana de 211,5 ms. El criterio de TEL-I4 queda incumplido por H3. |
| Conformidad con el contrato | ✘ · Las pruebas de respuestas v1/v2 y de supresión hacia Booking pasaron. Los registros incumplen v2 §6 regla 4. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | T18 · Registros RPC | `microservices/operations-service/src/infrastructure/grpc/server.ts:17`, `packages/shared/src/telemetry/log-fields.ts:34`, `microservices/operations-service/test/unit/rpc-log-fields.spec.ts:19` | El logger de producción de Operations omite `service` sin `OTEL_SERVICE_NAME` y emite `time` sin `timestamp`. La prueba de los siete campos inyecta ambos campos ausentes en su logger propio. |
| H2 | T18 · Registros de ESB, Gateway y GraphQL | `microservices/esb-service/src/infrastructure/logging/operation-logger.ts:18`, `platform/api-gateway/src/app.ts:110`, `platform/graphql/src/infrastructure/audit-log.ts:20` | ESB omite `request_id` y `timestamp`. El nivel superior del registro HTTP del Gateway omite `operation`, `correlation_id` y `request_id`. GraphQL omite `operation` en los registros sin nombre. |
| H3 | T19 · TEL-I4 | `scripts/local-platform/response-normalize.cjs:52`, `:60`, `:78`, `:149` y `docs/dev/adr/ADR-F12d1-06-paridad-real-de-respuestas.md:26` | R-O1 abarca diez endpoints para ocho documentados. R-O2 iguala cadenas distintas con dígitos en `items`. R-O3 descarta cualquier lista `tickets` de creación v1, incluidas listas de cero y dos elementos. R-H4 acepta cambios de `Content-Length` con un cuerpo idéntico. |

## Observaciones (no bloquean → BACKLOG)

- En TEL-I4, 23 suites y 655 pruebas pasaron por modo. Los tres grupos compararon 735/735, 485/485 y 722/722 respuestas, sin cabeceras de traza en modo activo. El pico de heap/RSS reportado por grupo fue 721/1009, 680/967 y 784/1092 MB en apagada y 762/1041, 708/995 y 851/1146 MB en modo activo.
- Audit-60 H1 resuelto. `cross-spawn@7.1.2` es la única versión en raíz. `grpc-tools` y `tar` están fuera de ese árbol y la regeneración dejó un diff vacío. El aviso alto de `tar` en la herramienta de regeneración manual consta en BACKLOG.
- Los once workflows del PR #1 y los nueve pasos de humo de imagen aplicables pasaron en este SHA. El humo remoto corresponde a la auditoría posterior a la fusión. [Checks del PR #1](https://github.com/GAAGUINAGA/Flight-Platform/pull/1/checks)
- Audit-58 y audit-59: TEL-I3 verificó los tres destinos Booking incluidos en la lista de propagación. La mutación consta en audit-59. Webhooks pasó 87/87 y el fixture de Reservation pasó también en una corrida aislada.
- La evidencia humana de Jaeger y de los recorridos de referencia se conserva en la bitácora del developer. La rama real de pagos obtuvo 20/30 en ambos modos y el diff de `booking-events.controller.ts` y `journey.cjs` contra la base está vacío. El aislamiento de `BOOKING_EVENTS_CLIENT_ID`, los nombres de spans del Gateway y la medición con 512 MiB constan en BACKLOG.

- La segunda pasada real del Gateway pasó 655 pruebas en 23 suites tras repetirla por grupos. La corrida conjunta terminó con exit 134. El Gateway habitual pasó 576 pruebas. El ESB pasó 153/153 en cada corrida, con 300 spans en modo activo.
- Diff vacío en infra, contratos, protos y política de auditoría. En los workflows solo cambió deploy-graphql.yml.

Requiere decisión humana (PLAN §4.4 regla 4)
