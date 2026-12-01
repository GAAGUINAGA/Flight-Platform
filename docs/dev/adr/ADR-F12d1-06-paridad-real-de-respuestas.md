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
| R-H4 | `Content-Length` | **solo** si el cuerpo normalizado es igual (varió únicamente por un valor enmascarado); si el cuerpo difiere, se reporta el cuerpo |
| R-H5 | UUID dentro de `Location` | id del recurso recién creado |
| R-B1 | UUID y clientes de prueba `t-<hex>-<hex>` en cualquier cadena | IDs generados (servidor y suites) |
| R-B2 | campos `pnr`, `bookingId`, `holdId`, `quoteId`, `ticketNumber`, `eTicketNumber`, `couponNumber`, `refundId`, `owner`, `nextCursor`/`cursor`, `confirmationCode` | identificadores generados al crear (secuencias, hashes, cursores con la hora) |
| R-B3 | fechas-hora ISO | horas de creación, expiración y vuelos construidos desde `Date.now()` |
| R-B4 | `ttl`, `expiresIn`, `remainingSeconds` | cuenta regresiva del reloj |
| R-B5 | `evt-vue-<n>` | secuencia de eventos que crece en cada corrida |
| R-B6 | `FP<4 dígitos>` y `origin`/`destination`/`iataCode`/`aircraft`… | los sortean las suites (sin numerar: salen de un conjunto pequeño) |
| R-B7 | `seatNumber` | el servidor elige entre asientos iguales (1A/1B) |
| R-B8 | `uptime_seconds`, `latencia_ms`, `latency_ms` | medidas de tiempo |
| R-B9 | `n`, `kid` del JWKS | la suite genera una llave RSA por corrida |
| R-O1 | orden de `items`, `passengers`, `tickets`, `fares` en 8 endpoints concretos | el orden varía aun apagada contra apagada (ver abajo); se compara como multiconjunto y sin numerar |
| R-O2 | números dentro de `items` de `GET /api/admin/v1/flights` y `GET /api/v2/vuelos/operaciones/vuelos` | el desempate aleatorio cambia QUÉ vuelos caen en cada página; claves, tipos y cadenas se siguen comparando |
| R-O3 | lista `tickets` de `POST /flights/v1/bookings` | carrera de la emisión en la prueba de cancelación (PLT-I5 / E): llega vacía o con 1 elemento |

- **Ruido propio de las suites.** `telemetry-parity.cjs --baseline` corre apagada contra apagada con el mismo comparador. Las reglas R-O1 a R-O3 se añadieron solo para diferencias que el modo `--baseline` reproduce sin telemetría; se anotan en `BACKLOG.md` para retirarlas si esas pruebas se hacen deterministas.
- **Comparador** (`scripts/local-platform/telemetry-parity.cjs`): corre las suites reales por grupos consecutivos (1: 8 suites, 2: 8, 3: 7), una vez apagada y otra con `TELEMETRY_TARGET=lab` hacia un receptor OTLP falso que solo CUENTA spans (no guarda ni texto ni spans: el receptor que los guardaba provocó el exit 134 de audit-60). Compara respuesta por respuesta (mismo número en ambos modos) y falla con el primer diff legible (suite, prueba, campo). En modo encendido verifica además que no haya `traceparent`, `tracestate`, `traceresponse`, `server-timing`, `baggage` ni `x-fp-*`. Registra el pico de memoria de cada grupo.
- **Control negativo obligatorio.** `--negative-control header|body` altera la CAPTURA del modo encendido (añade la cabecera `x-parity-negative-control` o un campo en el cuerpo) con una variable solo de pruebas; el comparador debe fallar, y sin el control pasa.
## Consecuencias
La paridad se demuestra con las suites reales, no con un Gateway de prueba. Las reglas O1–O3 y la semilla son concesiones al ruido de las suites, no a la telemetría, y quedan acotadas a endpoints concretos. Una cabecera nueva, un estado distinto o un campo de cuerpo distinto fuera de esa lista rompe la comparación.
