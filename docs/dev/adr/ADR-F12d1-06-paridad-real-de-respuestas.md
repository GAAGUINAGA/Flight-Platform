# ADR-F12d1-06 — Paridad real de respuestas con telemetría (TEL-I4; audit-60 H2)
- Estado: Aceptado · Fecha: 2026-12-01 · Fase/Tarea: F12d1 / T19
## Contexto
TEL-I4 comparaba un Gateway de prueba y solo los NOMBRES de las cabeceras. El objetivo del diseño §12 es demostrar, con las suites reales del Gateway v1/v2, que estado, cabeceras y cuerpo son iguales con la telemetría apagada y encendida.
## Decisión
- **Captura (solo código de pruebas).** `platform/api-gateway/test/e2e/response-capture.ts` se carga con `jest --setupFilesAfterEnv` y engancha `supertest` (`Test.prototype.end/assert`), que es la vía HTTP de las 23 suites (no hay otro helper común). Con `FP_RESPONSE_CAPTURE=<ruta>` escribe una línea JSONL por respuesta: suite, prueba, orden (de INICIO de la petición, porque las concurrentes terminan en cualquier orden), método, ruta plantilla (del OpenAPI), estado, TODAS las cabeceras y el cuerpo. Sin la variable no hace nada. Los secretos se sustituyen por su forma (`<bearer>`, `<jwt>`, `<secret>`), no se omiten. Cada suite también deja su pico de memoria.
- **Semilla de pruebas.** `FP_PARITY_SEED` vuelve reproducibles por suite `randomInt` y `randomUUID` de `node:crypto` (dos flujos independientes), de modo que las dos corridas comparten números de vuelo, rutas y minutos. Los UUID que genera el servidor siguen cambiando y los cubre la normalización. Solo pruebas: el código de producción no se toca.
- **Normalización con lista cerrada** (`scripts/local-platform/response-normalize.cjs`). Los valores enmascarados se RENOMBRAN por orden de primera aparición dentro de la suite (`<uuid#1>`, `<uuid#2>`…): una respuesta que repite, omite o cambia de lugar un valor produce nombres distintos, así que se conservan las relaciones de igualdad. El CONJUNTO de nombres de cabeceras se compara completo y sin máscara; no se enmascara ni descarta ninguna cabecera por nombre de forma general. Cada regla, con su justificación:

| Regla | Qué enmascara | Por qué cambia por naturaleza |
|---|---|---|
| R-H1 | valor de `Date` | la hora del servidor |
| R-H2 | valor de `ETag` | hash del cuerpo, que lleva IDs distintos |
| R-H3 | UUID dentro de `X-Correlation-Id` y `X-Request-Id` | los genera el Gateway por petición |
| R-H5 | UUID dentro de `Location` | id del recurso recién creado |
| R-B1 | UUID y clientes de prueba `t-<hex>-<hex>` en cualquier cadena | IDs generados (servidor y suites) |
| R-B2 | campos `pnr`, `bookingId`, `holdId`, `quoteId`, `ticketNumber`, `eTicketNumber`, `couponNumber`, `refundId`, `owner`, `nextCursor`/`cursor`, `confirmationCode` | identificadores generados al crear (secuencias, hashes, cursores con la hora) |
| R-B3 | fechas-hora ISO | horas de creación, expiración y vuelos construidos desde `Date.now()` |
| R-B4 | `ttl`, `expiresIn`, `remainingSeconds` | cuenta regresiva del reloj |
| R-B5 | `evt-vue-<n>` | secuencia de eventos que crece en cada corrida |
| R-B6 | `FP<4 dígitos>` | los sortean las suites; se renombran por orden de primera aparición (se conservan las relaciones: un número que se repite o cambia de lugar es diferencia) |
| R-B6 | `origin`/`destination`/`iataCode`/`aircraft`… | los sortean las suites; valor constante (salen de un conjunto pequeño) |
| R-B6 | `POST /api/v2/vuelos/bookings` | `flightNumber` | **excepción acotada**: la prueba web-channel a veces reutiliza un vuelo existente en lugar de crear uno nuevo, aun apagada contra apagada (`--baseline`: `<flight#249>` ↔ `<flight#116>`). Solo en ese endpoint y campo el número de vuelo es constante; en otro endpoint o campo un número distinto sí es diferencia |
| R-B7 | `seatNumber` | el servidor elige entre asientos iguales (1A/1B) |
| R-B8 | `uptime_seconds`, `latencia_ms`, `latency_ms` | medidas de tiempo |
| R-B9 | `n`, `kid` del JWKS | la suite genera una llave RSA por corrida |
| R-O1 | `GET /api/admin/v1/flights` | `items` | desempate por UUID aleatorio al listar por fecha sobre toda la base |
| R-O1 | `GET /api/v2/vuelos/operaciones/vuelos` | `items` | ídem |
| R-O1 | `POST /api/v2/vuelos/bookings` | `passengers`, `tickets` | reparto de asientos y orden de emisión |
| R-O1 | `GET /api/v2/vuelos/bookings/{bookingId}` | `passengers`, `tickets` | ídem |
| R-O1 | `GET /flights/v1/bookings/{bookingId}` | `passengers`, `tickets` | ídem |
| R-O1 | `GET /flights/v1/bookings/{bookingId}/tickets` | `tickets` | orden de emisión |
| R-O1 | `POST /flights/v1/bookings/{bookingId}/date-change` | `tickets` | orden de emisión |
| R-O1 | `GET /flights/v1/admin/fares` | `fares` | orden de lectura sin `ORDER BY` único |
| R-O2 | `GET /api/admin/v1/flights` | `items` | el desempate aleatorio cambia QUÉ vuelos caen en cada página (capacidades 8 ↔ 2, medido apagada contra apagada) |
| R-O2 | `GET /api/v2/vuelos/operaciones/vuelos` | `items` | ídem; además el conteo de `alerts[].message` («Quedan 1 asientos…») |

Alcance exacto de cada regla de orden y de pendiente:
- **R-O1:** los elementos de esas listas se ordenan por su JSON canónico y se comparan uno a uno, **sin alterar ningún valor**: ni números ni cadenas; solo se renombran los IDs generados de R-B1/R-B2/R-B3. La cantidad y la forma de cada elemento se comparan (un boleto de menos o de más es diferencia). La constante `UNORDERED_LISTS` de `response-normalize.cjs` es la única lista y `response-normalize.spec.ts` verifica que coincida con esta tabla (8 endpoints).
- **R-O2:** solo en esos dos listados, solo dentro de `items`: los valores **numéricos** se comparan por tipo (`<number>`) y los dígitos del campo `message` de las alertas se enmascaran; **ninguna otra cadena** se toca (`'A1'` contra `'A2'` es diferencia).
- **Sin R-O3: la carrera de `tickets` se elimina en la prueba, no en el comparador.** En `real-stack.e2e.spec.ts` (PLT-I5 / E) la respuesta repetida de `POST /flights/v1/bookings` llegaba con `tickets` vacía o completa porque la emisión es asíncrona a la confirmación y la prueba solo esperaba la reserva `CONFIRMED`. Ahora la prueba hace un sondeo acotado (tope 50 intentos, paso 100 ms) a que exista un boleto `ISSUED` antes de repetir la petición; no cambia ninguna aserción. El comparador **no tolera** una lista `tickets` vacía frente a una completa en ningún endpoint, ni un boleto de menos o de más.
- **R-O2, alcance cerrado:** los dos endpoints y los campos que se enmascaran están en `UNORDERED_LISTS` (`numbers: true`); `response-normalize.spec.ts` compara esa constante con las filas R-O2 de la tabla y exige que un campo faltante, un campo extra, un cambio de tipo en `items` y un cambio de texto (no de dígitos) en `alerts[].message` sigan siendo diferencia.
- **Content-Length:** sin regla de tolerancia. En cada modo debe ser igual a los bytes del cuerpo crudo de esa respuesta (`bodyBytes` de la captura); los cuerpos ya normalizados se comparan entre modos. Sustituye a la antigua R-H4.
- **Evidencia de que cada endpoint de R-O1 hace falta.** Con la lista completa la comparación da 0 diferencias en tres corridas de esta sesión (capturas `2026-12-01T21-33-38`, `2026-12-01T23-50-09` y `2026-12-02T01-53-19`, la última apagada contra apagada con `bodyBytes`). Quitando un endpoint de la constante aparecen diferencias en al menos una de ellas: `POST /api/v2/vuelos/bookings`, `GET /api/admin/v1/flights` y `GET /api/v2/vuelos/operaciones/vuelos` (las 3), `GET /flights/v1/bookings/{bookingId}` y `.../tickets` (2), `GET /api/v2/vuelos/bookings/{bookingId}`, `POST /flights/v1/bookings/{bookingId}/date-change` y `GET /flights/v1/admin/fares` (1). Los dos endpoints que antes figuraban de más (`POST /api/v2/vuelos/bookings/{bookingId}/date-change` y `POST /flights/v1/bookings`) no hicieron falta en ninguna y se quitaron.

- **Ruido propio de las suites.** `telemetry-parity.cjs --baseline` corre apagada contra apagada con el mismo comparador. Las reglas R-O1 y R-O2 y la excepción de R-B6 se añadieron solo para diferencias que el modo `--baseline` reproduce sin telemetría; con las reglas finales esa corrida da **0 diferencias** (se registra en la bitácora). Se anotan en `BACKLOG.md` para retirarlas si esas pruebas se hacen deterministas.
- **Comparador** (`scripts/local-platform/telemetry-parity.cjs`): corre las suites reales por grupos consecutivos (1: 8 suites, 2: 8, 3: 7), una vez apagada y otra con `TELEMETRY_TARGET=lab` hacia un receptor OTLP falso que solo CUENTA spans (no guarda ni texto ni spans: el receptor que los guardaba provocó el exit 134 de audit-60). Compara respuesta por respuesta (mismo número en ambos modos) y falla con el primer diff legible (suite, prueba, campo). En modo encendido verifica además que no haya `traceparent`, `tracestate`, `traceresponse`, `server-timing`, `baggage` ni `x-fp-*`. Registra el pico de memoria de cada grupo.
- **Control negativo obligatorio.** `--negative-control header|body` altera la CAPTURA del modo encendido (añade la cabecera `x-parity-negative-control` o un campo en el cuerpo) con una variable solo de pruebas; el comparador debe fallar, y sin el control pasa.
## Consecuencias
La paridad se demuestra con las suites reales, no con un Gateway de prueba. Las reglas O1–O2, la excepción de R-B6 y la semilla son concesiones al ruido de las suites, no a la telemetría, y quedan acotadas a endpoints concretos. Una cabecera nueva, un estado distinto o un campo de cuerpo distinto fuera de esa lista rompe la comparación.
