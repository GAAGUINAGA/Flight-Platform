# Auditoría MOVIL — #17
- Fecha: 2026-12-08 · Commit auditado: `4a0a6e32e5ba7f963d51e38fd66ec6b72949f32e` · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ |
| Pruebas de seguridad | ✘ |
| Checklist de cierre | ✘ |
| Conformidad con el contrato | ✘ |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | Postventa · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:76`, `:123`–`:134` | Tras perder la respuesta de E15, un E18 o E20 de la misma reserva puede enviarse con otra clave mientras E15 sigue sin confirmar. El bloqueo consulta solo la acción que se intenta enviar. |
| H2 | E15/E16/E18/E20/E21 · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:154`–`:172`; `apps/mobile/tests/FlightPlatform.Mobile.Core.Tests/AfterSalesTests.cs:216`–`:223` | Tras un 409 con `Retry-After`, se reenvía la escritura con la misma clave sin consultar el estado. La prueba de cancelación también confirma un segundo envío directo tras perder la respuesta original. |
| H3 | E18/E20 · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/AfterSales/AfterSalesService.cs:129`–`:132`, `:149`, `:286`–`:295` | Una cotización vigente al confirmar puede vencer durante un 503 de arranque. El siguiente envío conserva la cotización vencida aunque el primer intento nunca alcanzó el Gateway. |
| H4 | E07/E13/E21 · Funcionamiento de la app | `apps/mobile-bff/src/application/bookings-service.ts:20`, `:92`–`:96`, `:175`–`:184`; `.git/e21-optional-rate-limit.log` | Un 429 de una parte opcional descarta el agregado completo. Con el adaptador HTTP real, E21 recibió check-in 200 y pases 429 y devolvió 429 sin confirmación, tanto en frío como en activo. |
| H5 | E21 · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:102`; `microservices/operations-service/src/application/check-in.ts:48`–`:55` | Con pase de ida todavía disponible y vuelta ya dentro de ventana, la app oculta «Hacer check-in» aunque `availableActions` lo ofrece y el servicio admite completar el tramo pendiente. |
| H6 | D13 · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/TripsViewModels.cs:105`–`:109`, `:172`–`:176`, `:221`; `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:93`–`:116` | Al abrir la app sin conexión desde Inicio, ni la lista ni el detalle permiten llegar al QR guardado. La lectura del pase cifrado solo ocurre al entrar a la pantalla de check-in con el ID de reserva. |
| H7 | D13 · Integridad de datos | `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:96`–`:116`, `:160`–`:165`; `microservices/operations-service/src/application/boarding-passes.ts:15`, `:25`–`:28` | Si el servidor retira un pase por cancelación y la pantalla de check-in recibe la reserva sin pases, conserva el QR guardado. Al cargar esa pantalla después sin red vuelve a mostrarlo. |
| H8 | D13 · Seguridad | `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:109`–`:117`; `apps/mobile/src/FlightPlatform.Mobile/App.xaml.cs:31`–`:50` | Si la lectura de SecureStorage iniciada en la cuenta A concluye después del cambio a B, la continuación publica el QR de A en el modelo de vista sin comprobar la época. |
| H9 | Compra recuperada con E12/E13 · Funcionamiento de la app | `apps/mobile/src/FlightPlatform.Mobile.Core/Purchase/PurchaseService.cs:183`–`:185`; `apps/mobile/src/FlightPlatform.Mobile/App.xaml.cs:79`–`:81`; `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/ConfirmationViewModel.cs:33`–`:39` | Tras reiniciar, el servicio encuentra la reserva por el hold y devuelve su ID. La navegación ignora el ID y abre Confirmación con el resultado de compra en memoria vacío, por lo que no muestra el detalle. |
| H10 | E13/E21/E22 · Integridad de datos | `apps/mobile-bff/src/application/bookings-service.ts:26`, `:143`, `:168`; `contracts/openapi/vuelos-openapi-v2.yaml:2658`; `.git/e22-missing-booking-id.log` | Un 200 de pases sin `bookingId` supera la validación y el BFF entrega sus códigos sin poder comprobar la reserva. El esquema v2 exige ese identificador. |
| H11 | E22/D13 · Funcionamiento de la app | `docs/dev/movil-diseno.md:515`, `:633`; `apps/mobile/src/FlightPlatform.Mobile/Pages/CheckInPage.xaml:29`–`:48` y `CheckInPage.xaml.cs:10`–`:12` | La pantalla del pase carece del aumento y restauración de brillo y de la acción de compartir o guardar una copia, funciones incluidas en M3. |

## Observaciones (no bloquean → BACKLOG)

- En el clon limpio pasaron los seis pasos de `movil-verify.ps1`, con 11 pruebas de herramientas, 1.180 del BFF y 459 de Core. Pasaron las suites publicadas de estados, esquemas, ejemplos, corpus, entradas, seguridad y registros. La prueba de aislamiento con dos usuarios está en E13 y usa un Gateway falso. Las suites versionadas contra `HttpGateway` cubren M1/M2. La comprobación independiente de E21 consta en H4.
- Las pruebas versionadas detectaron las mutaciones `BlockOtherWhileUnconfirmed` (semilla 9, dos claves aplicadas) y `EpochGuard` (semilla 2, respuesta de época anterior). Pasaron las regresiones H1/H2 de MOVIL #13 y H3 de MOVIL #11 y el caso de búsqueda de una compra por su hold. La presentación de ese resultado queda en H9.
- La Regla A y el diff ampliado quedaron vacíos. El humo de la imagen con `PORT=8080` pasó. El PR #5 continuaba en borrador con 4/4 checks aprobados para el SHA auditado. E23 está fuera de alcance por ADR-M3-01.
- El humano informó OK en check-in con QR, pase en modo avión, dos cuentas, cambios reales de fecha y asiento, cancelación real y comparación visual con la web. Las ocho capturas del developer incluyen el rechazo local de `99Z` (H-6) y el mensaje de check-in fuera de ventana. La escritura de equipaje consta en su bitácora.
- Frente Codex: `/estado` en la web devolvió `Internal Server Error` según la bitácora del developer, falta `SEAT_NOT_ALLOWED` en el catálogo compartido con GraphQL y el 503 transitorio del health v2 quedó renumerado a H-5.
- Se mantienen para M4 H4 de MOVIL #11 (protección general de comandos) y el consumo de la descompresión.
