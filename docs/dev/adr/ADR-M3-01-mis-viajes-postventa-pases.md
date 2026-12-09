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

## Corrección tras la auditoría MOVIL #17 (RECHAZADO, 11 hallazgos)
16. **Un SOLO motor de escrituras en Core** (decisión del humano, 2026-12-08): `Writes/WriteEngine` lo usan la compra (E11) y todas las escrituras de postventa y check-in (E15, E16, E18, E20, E21). Reúne el envío con la
    espera «despertando», la comprobación de «¿sigue siendo válido enviar?» ANTES de cada intento y la espera tras un 409 con Retry-After que CONSULTA el estado entre esperas. Invariantes (cada una con prueba y mutación):
    1. **Como máximo una escritura sin resolver POR RESERVA** (y una compra sin resolver por cuenta): mientras exista, no se envía ninguna otra sobre esa reserva, de ninguna acción (H1; regla `BlockOtherWhileUnconfirmed`).
    2. **Ante un 409 con Retry-After o una respuesta perdida, se espera y se CONSULTA** (E13, E14 o E22) antes de cualquier reenvío; solo se reenvía con la misma clave si la consulta confirma que NO se aplicó; si se aplicó, se cierra
       sin enviar nada (H2; regla `QueryBeforeResend`). Sustituye al reenvío directo con la misma clave que hacía postventa.
    3. **Una cotización se valida antes de CADA envío** (también el primer intento tras un 503 «despertando» y el reintento de una intención ya guardada): vencida, no se envía, se cierra la intención y se pide cotizar de nuevo
       (H3; regla `ValidateQuoteBeforeSend`). Nunca se reenvía una cotización vencida.
    4. Época de sesión, persistencia sin datos personales y clave única por intención, como en M2.
    El modelo `AfterSalesModelTests` cubre el motor con varias acciones sobre la misma reserva, 409 con y sin Retry-After, respuestas perdidas, un 503 prolongado con cotizaciones que vencen, cambio de cuenta y reinicio; cuatro
    mutaciones (una regla desactivada cada vez) encuentran su ruptura.
17. **Pases sin conexión** (H6–H8): la lectura del almacén cifrado y toda continuación asíncrona del pase comprueban la época antes de publicar; el servidor que devuelve la reserva sin pases, o cancelada, BORRA el pase guardado
    en ese momento (H7); «Pase guardado en este teléfono» en Inicio, Mis viajes y Detalle lee solo el almacén (el índice guarda el código de la reserva dentro del almacén cifrado) y respeta la época (H6).
18. **BFF (H10):** E13, E21 y E22 exigen `bookingId` en la respuesta de pases y que coincida con la reserva pedida; si falta o no coincide, 502 `identity:bookingId` (no se degrada en silencio).
19. **Compra recuperada (H9):** `ResolveResult.ConfirmedRoute` / `BeginResult.ConfirmedRoute` abren el detalle de la reserva encontrada (E13); la confirmación solo con el resultado en memoria.

## Corrección tras la auditoría MOVIL #18 (RECHAZADO, 4 hallazgos)
20. **Estados intermedios del servidor = intención SIN RESOLVER** (H1). Revisado `contracts/openapi/vuelos-openapi-v2.yaml` (solo lectura). Estados que se consideraron:
    - Reserva (`BookingStatus`): `PENDING`, `PENDING_PAYMENT`, `TICKET_ISSUING`, `CHANGE_PENDING`, `CANCELLATION_PENDING` (intermedios) frente a `CONFIRMED`, `FAILED`, `CANCELLED` (finales).
    - E15 equipaje: `202` / `outcome` ≠ `COMPLETED` → intermedio; E16 asientos: boleto `PENDING` (`TicketStatus`: `PENDING`, `ISSUED`, `FAILED`) → intermedio; E18 cambio de fecha: `202` `CHANGE_PENDING`; E20 cancelación: `202`
      `CANCELLATION_PENDING` (la respuesta admite `CANCELLED` o `CANCELLATION_PENDING`); E21 check-in (`CheckInStatus`): `IN_PROGRESS`, `AVAILABLE` y `NOT_ELIGIBLE` → no final; `COMPLETED` y `FAILED` → final.
    Un estado intermedio deja la intención guardada con la marca «en curso» y bloquea las demás escrituras de la reserva hasta que una CONSULTA exitosa (E14, E13 o E22) muestre un estado final (`CANCELLATION_PENDING` y
    `CHANGE_PENDING` en la consulta son «procesando», no «aplicada»; equipaje aceptado pero aún no contado, tampoco es «no se realizó»). «Verificar» se ofrece tras un `Pending`.
21. **La marca de «en curso» se conserva** (H2): se escribe en cuanto llega el 409 con Retry-After (o la respuesta de «en proceso»), antes de la comprobación de época; un fallo de la consulta posterior (red, 5xx) no la quita; solo una
    consulta exitosa con un estado final cierra la intención. Nunca se reenvía después de una consulta fallida.
22. **Pase retirado por el servidor** (H3): el 409 `BOARDING_PASS_NOT_AVAILABLE` de E22 (el código que el Gateway usa cuando retira los pases; E13 ya lo convierte en lista vacía) es una invalidación: se borra el pase guardado en ese
    momento y no vuelve a verse sin conexión; un fallo de red, en cambio, sigue mostrando el guardado. Es el único código del contrato v2 para pases retirados (también `NOT_FOUND` de otra reserva, que no es una retirada).
23. **Modelos de pruebas ampliados:** `AfterSalesModelTests` (estados intermedios en cada escritura, consultas que fallan tras un 409, reservas por cuenta, rechazos «ya está así»; mutaciones `PendingStaysUnresolved` y
    `KeepBusyMark` además de las cuatro anteriores) y `PassesModelTests` (red que cae, retirada de pases por 409/lista vacía/cancelación, cambio de cuenta; mutación `DropOnRetirement`).

## Corrección tras la auditoría MOVIL #19 (RECHAZADO)
24. **«Pase retirado» tiene UN solo tratamiento** (H3): `BoardingPassRetirement.Is` decide qué respuesta del contrato v2 lo significa (409 `BOARDING_PASS_NOT_AVAILABLE`; no hay otro código para pases retirados) y `CheckInViewModel.RetirePassesAsync` lo aplica en Ver pases, el check-in, «Verificar» y la recuperación (la consulta del servicio devuelve `Finding.Retired` → `EffectKind.PassRetired`, que cierra la intención). Se borra el pase guardado en ese momento, el QR no vuelve a verse ni sin conexión y NO se dice «no se realizó»: «El pase ya no está disponible.»

## Riesgos aceptados por el humano → M4 (auditoría MOVIL #19)
- **H1 de MOVIL #19:** con el check-in en curso y su reintento recibiendo un 409 `CHECK_IN_NOT_AVAILABLE`, una cancelación posterior puede enviarse. El servidor las serializa y el resultado es el que pidió el usuario. Sonda versionada con `Skip` (`M19H1_…`).
- **H2 de MOVIL #19:** un cambio de asiento que falla (`SEAT_TAKEN`) después de un 409 «en curso» puede dejar la intención bloqueada; en M4 se agrega una forma de descartarla. Sonda versionada con `Skip` (`M19H2_…`).

## Riesgos aceptados por el humano → M4 (auditoría MOVIL #18)
- **H4 de MOVIL #18:** un mensaje de la operación anterior («Aún no hay pases disponibles») puede publicarse tras cambiar de cuenta durante el borrado del pase. Es cosmético y no expone datos de la otra cuenta. (Al tocar ese código para H3 se añadió la comprobación de época antes de publicarlo; el riesgo queda registrado igualmente para M4, que revisa la época del resto de mensajes de las pantallas.)

## Riesgos aceptados por el humano → M4 (auditoría MOVIL #17)
- **H4:** un 429 de una parte opcional descarta el agregado completo (E07/E13/E21): hoy el 429 se propaga.
- **H5:** el check-in se oculta con la ida emitida y la vuelta ya dentro de la ventana (`CanCheckIn` exige que no haya pases).
- **H11:** el aumento y la restauración del brillo en la pantalla del pase, y compartir o guardar una copia.
Se suman a lo que ya estaba en M4: H4 de MOVIL #11 (la protección general de los comandos) y el consumo de la descompresión.

## Riesgos de M2 que M3 resuelve (cada uno con su prueba)
- **H1 de MOVIL #13:** tras un E09 que confirma `EXPIRED` no se envía más E11 (ni el reintento de calentamiento).
- **H2 de MOVIL #13:** «Verificar» con el original aún en curso no dice «no se realizó» ni habilita pagar: dice que sigue procesándose (`BuyKind.StillProcessing`).
- **H3 de MOVIL #11:** al llegar a 00:00 el pago se deshabilita aunque E09 falle (`HoldBannerViewModel.IsAtZero`).
- **Detalle de una compra aplicada tras un reinicio:** se busca la reserva por `holdId` (E12) y se muestra, sin PII guardada.
- **503 transitorio del health v2:** renumerado a H-5 en el diseño (§7.1) y anotado para el frente de Codex; sin acción aquí.

## Consecuencias
- Sin cambios en el servidor, el contrato v2 ni Booking (REGLA A). El contrato móvil crece en 12 operaciones (24 en total).
- La app depende de ZXing.Net (0.16.10) además de lo anterior.
