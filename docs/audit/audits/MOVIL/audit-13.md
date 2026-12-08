# Auditoría MOVIL — #13
- Fecha: 2026-12-08 · Commit auditado: b5b55fe92b87b909c17957cf0c4e8f84419a6ce3 · Veredicto: RECHAZADO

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
| H1 | E09/E11, invariante 5 · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/Purchase/PurchaseService.cs:266` y `:520`, prueba `Audit13_WarmingMustNotSendAnotherE11AfterE09ConfirmsExpiry` | Con E11 en espera por un 503 de arranque, E09 confirma `EXPIRED` y la app vuelve a enviar E11 sobre esa retención. Se observaron dos solicitudes E11 al BFF, incluida una después de confirmar el vencimiento. |
| H2 | E11, 409 con `Retry-After` · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/Purchase/PurchaseService.cs:434` y `:510`, `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/PaymentViewModel.cs:133`, prueba `Audit13_VerifyingAnInProgressBookingMustKeepPaymentDisabled` | Tras agotar la espera de un 409 con `Retry-After`, «Verificar mi compra» lee `HELD`, afirma «Tu compra no se realizó» y habilita Pagar aunque la solicitud original sigue en curso. |

## Observaciones (no bloquean → BACKLOG)

- M3 conserva el 503 transitorio del health v2 y el riesgo aceptado de MOVIL #11 cuando falla E09 al llegar a cero.
- M4 conserva el consumo de descompresión antes de cancelar y la protección general de los comandos.

Requiere decisión humana (PLAN §4.4 regla 4)
