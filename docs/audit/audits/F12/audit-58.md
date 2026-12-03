# Auditoría F12 — #58
- Fecha: 2026-11-30 · Commit auditado: 7f7c2481e0b3221244ab996fcbd272e1c252012c · Veredicto: RECHAZADO
## Verificaciones ejecutadas
| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ — TEL-I3: 11/11 pasan, pero una aserción confirma cabeceras de traza hacia el suscriptor; OPS-04 3/3 y unitarias de CI en verde. |
| Pruebas de seguridad | ✔ — TEL-U1/U2/U3/U4/U6 y TEL-I5/I6 en verde; regresión Gateway/ESB: 729/729 dos veces apagada y una encendida. |
| Checklist de cierre | ✘ — REGLA A incumplida; `lint`, `build`, `audit:policy` y regresión en verde; imágenes y Jaeger según evidencia humana registrada. |
| Conformidad con el contrato | ✘ — TEL-I3 permite cabeceras internas en el POST al suscriptor Booking. |
## Hallazgos (bloquean)
| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | T3/T14 · TEL-I3 | `packages/shared/test/integration/telemetry-e2e.spec.ts:296-298`; `packages/shared/src/telemetry/propagator.ts:48` | Con `FP_TRACE_PROPAGATE_TO` apuntando al suscriptor Booking, el POST recibe `traceparent` y `x-fp-traceparent`, contra REGLA A; la aserción que lo confirma pasa. |
## Observaciones (no bloquean → BACKLOG)
- `git diff --stat 0d65595 7f7c248 -- .github` muestra tres líneas nuevas en `deploy-graphql.yml` para construir `shared`; la nota de auditoría que lo describe vacío no coincide con el commit.
- Los spans breves `request handler - /{*path}` del Gateway siguen presentes en la evidencia humana de Jaeger.
