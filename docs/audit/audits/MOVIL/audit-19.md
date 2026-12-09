# Auditoría MOVIL — #19
- Fecha: 2026-12-08 · Commit auditado: fdfa3ca98991b8fe8ce020e0000e1fccef29b5bb · Veredicto: RECHAZADO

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
| H1 | E21/E20 · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:214` y `:328` · `microservices/operations-service/src/application/check-in.ts:30` · sonda `CheckInStillRunningMustBlockADifferentWriteEvenIfARetryReturns409` | Se pierde la respuesta del check-in original y su reintento recibe el 409 `CHECK_IN_NOT_AVAILABLE` mientras el original sigue en curso. La app cierra la intención y envía un POST E20 sobre esa reserva. |
| H2 | E16/E20 · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:180` y `:274` · `platform/api-gateway/src/v2/idempotency.ts:40` · sonda `AnInProgressConflictMustNotPermanentlyBlockOtherWritesAfterTheOriginalFailed` | Si el cambio de asiento original termina en `SEAT_TAKEN` después del 409 con espera, E13 sigue mostrando el asiento anterior y la app deja indefinidamente el cambio «en curso», bloquea «Cancelar» y no ofrece descartar la intención. |
| H3 | E22/D13 · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:329` · `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:209` · sonda `VerifyCheckInMustInvalidateRetiredPass` | «Verificar» recibe el 409 `BOARDING_PASS_NOT_AVAILABLE` de un pase retirado, muestra «No se realizó» para el check-in que ya había emitido el pase y conserva el QR visible, incluso al reabrir sin red. |

## Observaciones (no bloquean → BACKLOG)

- Pasaron las 9 sondas `M18`, incluido el borrado del pase desde «Ver pases» y el control de red. Las dos sondas de cambio de cuenta confirmaron que la intención conserva la marca al llegar un 409 con espera o una respuesta pendiente. H4 de #18 sigue aceptado para M4, al igual que H4, H5 y H11 de #17, H4 de #11 y la descompresión.
- E15, E18 y E20 reconocen los 202 de equipaje, cambio y cancelación. La sonda E16 inyecta `PENDING` en `seats[].status`, que usa `SeatStatus`; v2 devuelve `BOOKED` o `TICKETED` para el cambio atómico aplicado. `PENDING` e `ISSUING` pertenecen al boleto de la reserva. E21 admite `IN_PROGRESS` en el esquema de v2; el servicio real devuelve un 409 cuando la ejecución previa sigue activa.
- Los modelos pasaron 2.000 secuencias de escritura y 60 de pases, de 40 pasos cada una, y las siete mutaciones fueron detectadas. Toda escritura diferida del modelo acaba aplicándose. En el modelo de pases, E13 ya entrega la lista vacía antes de «Ver pases», y el generador no ejecuta «Verificar». La mutación `KeepBusyMark` detectó un reenvío con la misma clave, que por sí solo queda como observación.
- `movil-verify.ps1 -BaseRef origin/main` pasó 6/6 pasos en el clon limpio, con 11 pruebas de herramientas y 1.190 del BFF. El humo local con `PORT=8080` pasó. PR #5 en borrador con 4/4 checks para `fdfa3ca`. Diffs vacíos de contratos OpenAPI/Proto y de `packages`/`platform` contra `origin/main`.
- En el teléfono solo se comprobó la instalación de GabatAIR por ADB. Las sondas se ejecutaron con servicios simulados y sin escrituras sobre reservas reales.

Requiere decisión humana (PLAN §4.4 regla 4)
