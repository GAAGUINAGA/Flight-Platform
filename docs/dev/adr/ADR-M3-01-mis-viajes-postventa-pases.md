# ADR-M3-01 — Mis viajes, postventa, check-in y pases en el móvil: decisiones no cubiertas por el plan
- Estado: **Aceptado para auditoría** · Fecha: 2026-12-08 · Fase/Tarea: M3 · Decisión del humano: pantallas, reglas de cotización, escrituras y pase sin conexión (resumidas abajo)

## Contexto
M3 añade al BFF móvil E07, E12–E22 y a la app Inicio, Mis viajes, Detalle, Gestionar, Estado de vuelo (E05), Check-in y pases. El plan fija que no se toca el servidor, el contrato v2 ni a Booking
(REGLA A). Estas son las decisiones de construcción que el plan no cubría; ninguna cambia el servidor ni lo que Booking recibe.

## Decisiones del humano (2026-12-08), tal como se cumplen
1. **Pantallas:** Inicio (próximo viaje y reservas activas, E07), Mis viajes (E12, paginada, Próximas/Pasadas/Canceladas y búsqueda por código), Detalle (E13), Gestionar (equipaje, asientos, cambio de
   fecha con cotización, cancelación con cotización: E14–E20), Estado de vuelo (E05, desde Inicio y desde el detalle) y Check-in (E21) con pases y QR (E22).
2. **Solo se ofrece lo que viene en `availableActions`;** la app no deduce reglas de negocio (ni siquiera la ventana de check-in: si el servidor la ofrece y aún no abre, muestra su mensaje).
3. **Las cotizaciones son siempre del servidor.** Con `QUOTE_EXPIRED`/`CHANGE_OFFER_EXPIRED` o por la hora, la app avisa, descarta la oferta y obliga a cotizar de nuevo; **nunca** confirma con una vencida.
4. **Las escrituras de postventa usan el patrón de la compra:** intención persistente con clave de idempotencia sin PII (una por acción y destino), época de sesión, consulta de estado antes de
   reintentar (E14 para equipaje, E13 para asientos/fecha/cancelación, E22 para el check-in), y una máquina de estados (`OperationMachine`) con invariantes cubierta por la prueba basada en modelo.
5. **Pase sin conexión (D13):** cifrado en SecureStorage; solo de reservas con salida futura; se borra 1 h después de la llegada, al cerrar sesión, al cambiar de cuenta y cuando el servidor lo invalida
   (reserva cancelada o fallida); el QR decodificado es exactamente el `barcode` del servidor.
6. **Agregadores (E07, E13, E21):** si una parte opcional falla se muestra el resto con un aviso; cada parte caída tiene su prueba.
7. **Aislamiento:** un recurso de otro dueño da 404 (prueba con dos usuarios); tras cambiar de sesión no queda nada de otra cuenta (época de sesión en todas las pantallas nuevas y `Reset()`).

## Decisiones de construcción
8. **E23 (reemisión de boletos) queda fuera de M3.** Es una acción del operador (`ISSUE_TICKETS`) sin pantalla en la web de cliente; la app no la ofrece aunque llegue en `availableActions`. Se retoma si el humano lo pide.
9. **El cambio de asientos se escribe (p. ej. `12B`); no hay mapa visual.** El Gateway solo publica el mapa de asientos por **oferta** (`GET /offers/{offerId}/seatmap`); con el id de una reserva responde 404
   (comprobado contra el Gateway real). Un mapa por reserva exigiría un cambio en el Gateway, fuera de alcance. La app valida solo la forma (`^\d{1,2}[A-K]$`); el servidor valida que esté libre y en la misma
   cabina (`SEAT_*`). Se registra como hallazgo H-6 en el diseño.
10. **`withPayment`:** E18 recibe `withPayment: boolean` de la app (a partir de `priceDifference`) y el BFF construye la referencia de pago con `paymentReferenceFor('ok', clave)`: la app no envía importes ni
    referencias, igual que en la compra.
11. **Inicio usa una sola página de 20 reservas** de E12 (suficiente para «próximo viaje + activas»); «Todos mis viajes» pagina de 10 en 10.
12. **`IAfterSalesClient` separado de `IBffClient`:** añadir las operaciones de M3 a `IBffClient` rompía todos los dobles de prueba de M1/M2; `BffClient` implementa ambas.
13. **QR con ZXing.Net, no con QRCoder** (el diseño nombraba QRCoder): hace falta **decodificar** en las pruebas para comprobar que el código dice exactamente el `barcode` (QR, AZTEC y PDF417 según el tipo del
    servidor); con texto no ASCII se declara UTF-8. Si el texto no cabe, se muestra en claro; nunca un código que decodifique otra cosa. El código se dibuja módulo a módulo (`BarcodeView`).
14. **Hora de vencimiento de una cotización en hora del teléfono;** las horas de vuelo, con el desfase que trae el servidor (hora del aeropuerto).
15. **Prueba basada en modelo propia** (`AfterSalesModelTests`) con la misma técnica que `PurchaseModelTests` (servidor ficticio con estado, secuencias aleatorias, `InstantTime` que invoca el temporizador en
    línea para que sea determinista) en vez de ampliar el `World` de M2: las acciones de postventa son por reserva y destino, no una compra única. El modelo demostró necesarias `BlockOtherWhileUnconfirmed` y `EpochGuard`.

## Riesgos de M2 que M3 resuelve (cada uno con su prueba)
- **H1 de MOVIL #13:** tras un E09 que confirma `EXPIRED` no se envía más E11 (ni el reintento de calentamiento).
- **H2 de MOVIL #13:** «Verificar» con el original aún en curso no dice «no se realizó» ni habilita pagar: dice que sigue procesándose (`BuyKind.StillProcessing`).
- **H3 de MOVIL #11:** al llegar a 00:00 el pago se deshabilita aunque E09 falle (`HoldBannerViewModel.IsAtZero`).
- **Detalle de una compra aplicada tras un reinicio:** se busca la reserva por `holdId` (E12) y se muestra, sin PII guardada.
- **503 transitorio del health v2:** renumerado a H-5 en el diseño (§7.1) y anotado para el frente de Codex; sin acción aquí.

## Consecuencias
- Sin cambios en el servidor, el contrato v2 ni Booking (REGLA A). El contrato móvil crece en 12 operaciones (24 en total).
- La app depende de ZXing.Net (0.16.10) además de lo anterior.
