# Auditoría MOVIL — #18
- Fecha: 2026-12-08 · Commit auditado: `1b1ec7e6239f59c7c3e073352ae0774064772260` · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ |
| Pruebas de seguridad | ✔ |
| Checklist de cierre | ✘ |
| Conformidad con el contrato | ✔ |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | E20/E16 · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:194`, `:227`–`:230` · sonda H1 | Un E20 con `CANCELLATION_PENDING` elimina la intención y el motor envía E16 sobre esa misma reserva mientras la cancelación sigue en curso. |
| H2 | E20 · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:175`–`:182`, `:204`–`:214`, `:306`–`:309` · sonda H2 | Tras un 409 con `Retry-After` y una consulta que falla por red, se pierde la marca de «en curso» y un detalle posterior todavía `CONFIRMED` provoca otro POST con la misma clave sin confirmar que el original dejó de procesarse. |
| H3 | E22/D13 · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:177`–`:184`, `platform/api-gateway/src/v2/problem.ts:17` · sonda H7 | Ante el 409 `BOARDING_PASS_NOT_AVAILABLE` que el Gateway usa cuando retira los pases, «Ver pases» conserva el pase cifrado y vuelve a mostrar el QR invalidado. |
| H4 | E22/D13 · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:181`–`:183` · sonda H8 | Si cambia la cuenta durante el borrado del pase tras un E22 vacío, la continuación publica en la época nueva el mensaje «Aún no hay pases disponibles» de la operación anterior. |

## Observaciones (no bloquean → BACKLOG)

- `movil-verify.ps1` pasó los seis pasos en el clon limpio, con 11 pruebas de herramientas, 1.190 del BFF y 474 del núcleo. La imagen respondió 200 en `/mobile/v1/health` con `PORT=8080`. El PR #5 seguía en borrador con 4/4 checks aprobados para el SHA auditado y ambos diffs de alcance quedaron vacíos.
- Pasaron las reproducciones versionadas de MOVIL #17, incluida la expiración durante un 503 (H3), el acceso al pase por cuenta desde las tres pantallas (H6), la ruta al detalle de la compra recuperada (H9) y el 502 `identity:bookingId` de E13/E21/E22 (H10). «Pase guardado» abre la pantalla de check-in sin ejecutar una escritura remota al tocarlo. La lectura del índice puede purgar localmente un pase vencido.
- El modelo de postventa pasó 2.000 secuencias de 40 pasos y detectó las cuatro mutaciones (semillas 1, 4, 1 y 2 para `BlockOtherWhileUnconfirmed`, `QueryBeforeResend`, `ValidateQuoteBeforeSend` y `EpochGuard`, respectivamente). El generador aplica el efecto antes de emitir el primer 409 con espera, no emite respuestas 202 pendientes ni ejecuta la pantalla de pases. Tampoco inicia otra escritura mientras retiene una respuesta ni fuerza un primer 409 de la misma intención sin `Retry-After`.
- M2 pasó las regresiones automáticas de compra, idempotencia, retención y vencimiento, época y almacenamiento sin PII en claro. La cobertura de E04 y E08–E11 incluye matriz HTTP, esquemas, ejemplos, corpus, seguridad y suites contra el adaptador HTTP real con servidor local.
- El humano confirmó OK en los ítems 13 y 18. La reinstalación y las lecturas de Inicio con el BFF local constan en la bitácora del developer. El dispositivo y el paquete instalado se comprobaron por ADB. Los ítems 17, 19 y 20 se evaluaron por pruebas automáticas y de modelo según la decisión humana.
- Siguen aceptados para M4 H4, H5 y H11 de MOVIL #17, H4 de MOVIL #11 y la descompresión. En el frente Codex quedan el error de `/estado` informado por el developer y la ausencia de `SEAT_NOT_ALLOWED` en el catálogo compartido con GraphQL.
