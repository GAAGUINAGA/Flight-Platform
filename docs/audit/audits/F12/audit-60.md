# Auditoría F12 — #60

- Fecha: 2026-12-01 · Commit auditado: 231c5ed6353ffe641d316f7fd2ab63ae45a5e09e · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ — TEL e2e 12/12, OPS-04 3/3, packages 214 aprobadas y 12 e2e omitidas en CI. La prueba de paridad TEL-I4 y los registros de T7 tienen las brechas indicadas abajo. |
| Pruebas de seguridad | ✔ — Regresiones aplicables de Gateway, ESB, Webhooks y Reservation en verde. RSV-SEC-02/04 pasó dos veces. TEL-I5 y las pruebas de redacción pasaron. |
| Checklist de cierre | ✘ — npm ci, 9 clientes Prisma, lint, build y suites unitarias pasaron en fp-audit. Las dos corridas apagadas y la verificación activa por grupos pasaron en el checkout principal. La política de dependencias falla. |
| Conformidad con el contrato | ✔ — Las comprobaciones de respuestas v1/v2 pasaron. TEL-I3 verificó la supresión de cabeceras de traza en los tres destinos de Booking, también con los destinos en FP_TRACE_PROPAGATE_TO. Diff vacío en infra, contratos y protos. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | Checklist F12d1 · política de dependencias | `npm run audit:policy` y `npm audit --audit-level=high` en fp-audit, ambos exit 1. `package-lock.json:6292`. | `cross-spawn@7.0.6` registra el aviso crítico GHSA-GHV9-86VM-4V8M. Los 11 workflows del PR fallan en el chequeo de dependencias y los humos de imagen aplicables quedan omitidos. |
| H2 | TEL-I4 · paridad de respuestas v1/v2 | `packages/shared/test/integration/telemetry-e2e.spec.ts:82`, `:188` y `scripts/local-platform/telemetry-regression.cjs:25` | La prueba de igualdad usa un Gateway de prueba y compara las claves de cabecera y la correlación. Las suites reales v1/v2 se reejecutan por modo sin comparar entre sí los cuerpos y encabezados. |
| H3 | T7 · campos de registro del contrato v2 §6 regla 4 | `microservices/operations-service/src/infrastructure/grpc/filters.ts:5` y `packages/shared/src/telemetry/log-fields.ts:34` | El registro de operaciones RPC de Operations omite `request_id` y `status`. El interceptor no aporta esos valores al formateador. |

## Observaciones (no bloquean → BACKLOG)

- Audit-59 H1 y H2 verificados. Webhooks pasó 12 suites y 87/87 pruebas. El fixture de Reservation pasó 3/3 en ambas corridas. Reservation completo pasó 49 suites y 346 pruebas, con 1 suite y 26 pruebas omitidas. El diff de H2 conserva las aserciones y el afterAll.
- Gateway completo pasó 576 pruebas con 528 omitidas. Con RUN_GATEWAY_REAL=true, cada corrida apagada pasó 655 pruebas en 23 suites, con 1 todo. La corrida activa conjunta terminó con exit 134 sin resumen después de exportar 6.629 spans. En tres grupos consecutivos pasaron las mismas 23 suites, con 655 pruebas aprobadas, 1 todo y 6.700 spans. ESB pasó 153/153 en las tres corridas y exportó 300 spans en modo activo.
- CI del PR #1 sobre 231c5ed. Pricing, Ancillaries, Ticketing, Gateway CI, Webhooks, Inventory, Reservation y Operations fallaron en `audit:policy`. GraphQL, ESB y Web CI fallaron en `npm audit --audit-level=high`. La base 0d65595 ya fija `cross-spawn@7.0.6`. [Checks del PR #1](https://github.com/GAAGUINAGA/Flight-Platform/pull/1/checks)
- La evidencia humana cubre el recorrido de referencia, las trazas de Jaeger y las imágenes probadas en el SHA anterior. El diff de `booking-events.controller.ts` y `journey.cjs` está vacío. Las diez fallas conocidas del recorrido real de pagos y los spans `request handler - /{*path}` constan en BACKLOG.
- La verificación remota de Cloud Run y Render corresponde a la auditoría de despliegue posterior al merge. Los workflows del PR en borrador se verificaron sin despliegue.

Requiere decisión humana (PLAN §4.4 regla 4)
