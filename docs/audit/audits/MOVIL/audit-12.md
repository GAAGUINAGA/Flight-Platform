# Auditoría MOVIL — #12
- Fecha: 2026-12-08 · Commit auditado: f2ab3caf350f138af5a8fa610e340852b085d985 · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ |
| Pruebas de seguridad | ✘ |
| Checklist de cierre | ✘ |
| Conformidad con el contrato | ✔ |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | E09/E11, caso E · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile/App.xaml.cs:54`; `apps/mobile/src/FlightPlatform.Mobile.Core/Purchase/PurchaseService.cs:38`; prueba `ReopeningMustConsultTheOriginalHoldBeforeAnotherCheckout` | Tras perder la respuesta de una compra aplicada y reiniciar con la misma cuenta, elegir la misma oferta borra la intención guardada. La secuencia observada fue E08 → E09 de la nueva retención → E11 con clave nueva, sin E09 de la retención original. El doble registró dos reservas. |
| H2 | E11, «Verificar mi compra» · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile/Pages/PaymentPage.xaml:95`; `apps/mobile/src/FlightPlatform.Mobile.Core/Purchase/PurchaseService.cs:200`; prueba `VerifyAfterReturningFromPassengersMustUseTheOriginalKey` | Si el usuario vuelve a pasajeros, cambia el correo y regresa al pago, «Verificar mi compra» reemplaza la clave de la compra incierta y, con E09 en `CONSUMED`, envía E11 con la nueva clave. La compra sigue sin confirmar y la app no muestra la reserva original. |
| H3 | Aislamiento entre cuentas con E11 en curso · Seguridad | `apps/mobile/src/FlightPlatform.Mobile/App.xaml.cs:44`; `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/PaymentViewModel.cs:124`; `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/ConfirmationViewModel.cs:52`; prueba `AResponseFromTheSignedOutAccountMustNotOpenConfirmationForAnotherAccount` | Al cerrar la sesión de A con E11 en curso e iniciar sesión como B, la respuesta tardía de A repuebla la compra y abre Confirmación en B con acceso al PNR y los nombres de los pasajeros de A. |

## Observaciones (no bloquean → BACKLOG)

- El 503 transitorio del health v2 sigue asignado a M3.
- El consumo de la descompresión antes de cancelar sigue asignado a M4.
- Se mantienen los riesgos aceptados de MOVIL #11. H3 de ese informe queda en M3. Se verificó que `HOLD_EXPIRED` 410 en E11 muestra el aviso, deshabilita el pago y permite volver a buscar. H4, la protección general de comandos ante excepciones inesperadas, queda en M4.
