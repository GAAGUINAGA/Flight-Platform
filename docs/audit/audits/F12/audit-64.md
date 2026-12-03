# Auditoría F12 — #64
- Fecha: 2026-12-02 · Commit auditado: a0f9e912da309e3617c94cbbd59aa53aefbdf435 · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ · Audit-63 aprobó 958442c. El merge solo agrega documentación de auditoría respecto a ese SHA. `log-contract.spec.ts` pasó 22/22 en clon limpio. |
| Pruebas de seguridad | ✔ · La búsqueda anónima sin `X-Device-Fingerprint` devolvió 400 `VALIDATION_FAILED` con detalle genérico. Las tres respuestas públicas comprobadas carecían de `traceparent`, `tracestate`, `traceresponse`, `server-timing`, `baggage` y `x-fp-*`. |
| Checklist de cierre | ✘ · 11 workflows en verde. Nueve revisiones de Cloud Run Ready con 100 % del tráfico, imagen del merge y sin `TELEMETRY_TARGET` ni `OTEL_*`. Health 200 `HEALTHY`, siete dependencias `UP`. Evidencia de Render, dos muestras de Cloud Logging y humo de postventa pendientes. |
| Conformidad con el contrato | ✔ · Diff vacío en `contracts/openapi/` frente al primer padre. Ajv validó `SearchResponse` (200, dos ofertas), `VuelosHealthResponse` (200) y `ProblemDetails` (400). Las tres respuestas preservaron `X-Correlation-Id`. Las respuestas exitosas de búsqueda y salud expusieron el mismo conjunto de nombres de cabeceras. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | F12d1 · Revisiones, telemetría apagada y T20 en Render | Render Dashboard, `flight-gateway` | El control del navegador se interrumpió antes de verificar el SHA y la hora del deploy Live, los nombres de variables y los siete campos de los registros del Gateway. |
| H2 | F12d1 · T20 en Cloud Run | `gcloud logging read`, revisiones `ancillaries-service-00027-9bf` y `ticketing-service-00033-n7h`, stdout/stderr desde la fusión | Cero líneas de operación disponibles para verificar los siete campos y la redacción de estas dos revisiones. |
| H3 | F12d1 · Humo remoto | `gh run list --workflow post-sale-smoke.yml` → `[]` | El smoke de postventa requiere una ejecución manual por el humano. No hay un resultado para el commit de fusión. |

## Observaciones (no bloquean → BACKLOG)

- PR #1 fusionado a las 21:31:17 COT. `success` en [Deploy Ancillaries](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378965), [Deploy ESB](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378754), [Deploy GraphQL](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378816), [Deploy Inventory](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378925), [Deploy Operations](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378969), [Deploy Pricing](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020379171), [Deploy Reservation](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378859), [Deploy Ticketing](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020379038), [Deploy Webhooks](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378940), [Gateway CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378973) y [Web CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47020378796).
- Revisiones de Cloud Run en `us-east1`: `ancillaries-service-00027-9bf`, `esb-service-00016-b9h`, `graphql-service-00012-dsj`, `inventory-service-00033-mkl`, `operations-service-00024-2kc`, `pricing-service-00026-f57`, `reservation-service-00037-4h4`, `ticketing-service-00033-n7h`, `webhooks-service-00029-fbn`.
- T20. Las muestras de ESB, GraphQL, Inventory, Operations, Pricing, Reservation y Webhooks tenían los siete campos de v2 §6 regla 4 en el nivel superior. La línea de Pricing tenía un marcador de redacción. La búsqueda de correos y tokens en esas muestras no arrojó coincidencias.
- Arranque en frío de Inventory, de `Starting new instance` a sonda TCP exitosa por `DEPLOYMENT_ROLLOUT`: 2697 ms en `00032-gxl` y 3860 ms en `00033-mkl`, +1163 ms frente al criterio de 500 ms. Una muestra por revisión.
