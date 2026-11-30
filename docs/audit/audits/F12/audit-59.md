# Auditoría F12 — #59
- Fecha: 2026-11-30 · Commit auditado: 0e443ccf50695a654ed89e5927643ccde02d3aeb · Veredicto: RECHAZADO
## Verificaciones ejecutadas
| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ — TEL-U: `packages` 221/221, e2e omitida 12/12; TEL-I3 activa 12/12; OPS-04 3/3. Mutación de H1: TEL-I3 falla 1/12; restaurada: 12/12. |
| Pruebas de seguridad | ✘ — la regresión completa de Reservation no pasó por tiempos agotados en pruebas con Postgres, incluidas pruebas `RSV-SEC`. |
| Checklist de cierre | ✘ — regresión completa de Webhooks y Reservation fallida; `npm ci`, `lint`, `build` y `audit:policy` en clon limpio pasaron. |
| Conformidad con el contrato | ✔ — TEL-I3 verifica ausencia de cabeceras de traza hacia los tres destinos Booking y paridad de cuerpos, firmas y cabeceras; `infra/` y `contracts/` sin cambios. |
## Hallazgos (bloquean)
| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | Checklist F12d-1 · regresión Webhooks | `npx jest microservices/webhooks-service --runInBand --silent`: 10 fallidas, 77 aprobadas; repetición aislada `webhooks.spec.ts`: 2 fallidas, 5 aprobadas; `bus-consumer.spec.ts`: 5 fallidas, 4 aprobadas | La suite completa no pasa: el consumidor agota el tiempo de inicialización o de casos y las pruebas de entrega también agotan 5 s. |
| H2 | Checklist F12d-1 · regresión Reservation y seguridad | `npx jest microservices/reservation-service --runInBand --silent`: 8 fallidas, 338 aprobadas, 26 omitidas | Las pruebas con Postgres, incluidas `RSV-SEC`, agotan 5 s; Jest queda abierto tras la corrida fallida. |
## Observaciones (no bloquean → BACKLOG)
- H1 de audit-58 quedó corregido: `withoutTracePropagation` cubre webhook, stock gRPC y pagos; al quitar temporalmente la marca, TEL-I3 detecta `traceparent` y `x-fp-traceparent` en el webhook, y al restaurarla pasa 12/12.
- OPS-04 pasó 3/3. La corrida unitaria de Webhooks en el clon quedó sin resultado tras varios minutos y se detuvo. Los puertos locales de Postgres y RabbitMQ respondieron durante la auditoría.
