# Auditoría MOVIL — #20

- Fecha: 2026-12-08 · Commit auditado: `d0ccd45d5169c0dde02584d6139c53053b2c4139` · Veredicto: **APROBADO**

Cierre de la auditoría de código de M3 tras MOVIL #19, con el criterio de la decisión humana bajo PLAN §4.4, regla 4.

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ `movil-verify.ps1 -BaseRef origin/main` 6/6 en clon limpio. Herramientas 11/11, BFF 1.190/1.190 y núcleo móvil 492 aprobadas y 2 omitidas por decisión humana. |
| Pruebas de seguridad | ✔ Matrices HTTP del BFF y del cliente, controles de autenticación y de aislamiento de reservas y pases en verde. Sin hallazgos de fuga, autenticación o acceso entre cuentas. Auditoría npm del BFF aprobada con umbral alto. |
| Checklist de cierre | ✔ PR #5 en borrador con 4/4 checks para el SHA auditado, incluido el APK Release sin firmar. Humo local del BFF en imagen construida desde otro clon limpio y ejecutada con `PORT=8080`. |
| Conformidad con el contrato | ✔ Dif vacío de `packages`, `platform`, `contracts/openapi`, `package.json` y `package-lock.json` entre `origin/main...d0ccd45`. También dif vacío de `contracts/proto` contra la base y de `apps/mobile-bff` desde `fdfa3ca`. |

### Cierre de H3 de MOVIL #19

- OpenAPI v2 declara 409 para la consulta de pases mediante `Problem409` y `BOARDING_PASS_NOT_AVAILABLE` es el único código del catálogo que expresa indisponibilidad del pase. `CHECK_IN_NOT_AVAILABLE` describe el check-in. La asociación del código de pases con HTTP 409 está en el catálogo del Gateway. Referencias en `contracts/openapi/vuelos-openapi-v2.yaml:1093`, `:1692`, `:3613` y `platform/api-gateway/src/v2/problem.ts:17`.
- En el núcleo móvil, `BoardingPassRetirement.Is` concentra la comparación del código. `CheckInViewModel.RetirePassesAsync` elimina la copia guardada y el QR cuando recibe la señal desde «Ver pases», el rechazo directo de check-in, «Verificar» y la recuperación. El servicio también propaga el retiro si lo detecta durante la espera del 409 «en curso». Las diferencias de «Ver pases» y del agregado E21 se detallan abajo.
- La sonda `VerifyCheckInMustInvalidateRetiredPass`, reconstruida a partir del informe #19, reprodujo el fallo en `fdfa3ca` y pasó en `d0ccd45` con respuesta perdida y con 409 «en curso» seguido de una consulta fallida. «Verificar» muestra «El pase ya no está disponible», cierra la intención y retira el QR de pantalla y del almacenamiento. Al reabrir sin conexión el QR no reaparece. También pasó la recuperación con la intención persistida, tanto al verificar como al consultar antes de un eventual reenvío, sin otro POST de check-in.
- Pasaron `M19H3_VerifyCheckInMustInvalidateRetiredPass` y las cuatro variantes de `M19H3_EveryPathThatReadsPassesTreatsARetirementTheSameWay`. Contra `fdfa3ca` fallaron 4 de 5. La variante «Ver pases» ya pasaba.

## Hallazgos (bloquean)

Ninguno.

## Observaciones (no bloquean → BACKLOG)

| # | Tarea | Dónde | Resultado observado |
|---|---|---|---|
| O1 | E22 · Intención pendiente | `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:125` y `:196` | Si se perdió la respuesta del check-in y el usuario toca «Ver pases» mientras la intención está pendiente, el 409 borra la copia y el QR y muestra «Aún no hay pases disponibles». La intención sigue guardada y el panel oculta «Verificar» hasta que se recarga la pantalla. Reproducido en `ViewPassesHidesVerificationButLeavesTheIntent`. |
| O2 | E21/D13 · Pase del propio usuario | `apps/mobile-bff/src/application/bookings-service.ts:137` y `:183` · `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/StatusAndCheckInViewModels.cs:176` | Si el check-in completa y la lectura opcional de pases recibe el 409 de retiro, E21 entrega 200 con `passes: []`. La app conserva el QR anterior de esa cuenta y reserva, y lo vuelve a mostrar al reabrir sin conexión. Reproducido con la sonda HTTP del agregado y `SuccessfulE21WithEmptyPassesKeepsTheOldQr` en el núcleo. |

- H1 y H2 de MOVIL #19 están aceptados para M4 en ADR-M3-01 y en el §6 de `movil-diseno.md`. Sus pruebas versionadas son marcadores vacíos con `Skip`, con el motivo y la referencia a M4. Allí se escribirán sus cuerpos. Siguen aceptados H4 de #18, H4, H5 y H11 de #17, H4 de #11 y la medición del consumo de la descompresión.
- Los modelos pasaron 2.000 secuencias de postventa y 60 de pases de 40 pasos, y 3.000 de compra de 45 pasos. Las diez mutaciones esperadas fueron detectadas.
- En el teléfono solo se consultó por ADB que GabatAIR estaba instalado. Las sondas usaron datos simulados. La auditoría de despliegue queda fuera de este cierre.
