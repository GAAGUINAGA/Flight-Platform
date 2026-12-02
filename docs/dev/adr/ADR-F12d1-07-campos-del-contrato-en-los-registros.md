# ADR-F12d1-07 — Los 7 campos del contrato v2 §6 regla 4 en los registros de los 10 procesos (audit-61 H1 y H2)
- Estado: Aceptado · Fecha: 2026-12-01 · Fase/Tarea: F12d1 / T20
## Contexto
audit-61 encontró que, con el entorno de producción (sin `OTEL_SERVICE_NAME` ni `TELEMETRY_TARGET`), los registros de operación no traían los 7 campos: Operations omitía `service` y emitía `time` en lugar de `timestamp`; el ESB omitía `request_id` y `timestamp`; el Gateway no traía `operation`, `correlation_id` ni `request_id` en el nivel superior; GraphQL omitía `operation` en las operaciones sin nombre. La prueba de Operations los inyectaba en un registrador propio, por lo que no probaba producción.
## Decisión
- **Una sola definición, en `shared`** (`packages/shared/src/contract-log.ts`): `CONTRACT_LOG_FIELDS`, `PROCESS_SERVICE`, `resolveRequestId` y `contractLoggerOptions(proceso)`. Los 7 campos van en el nivel superior de la línea: `service`, `operation`, `status`, `latency_ms`, `correlation_id`, `request_id`, `timestamp` (ISO 8601). Son **aditivos**: `time`, `msg`, `req`, `res`, `correlationId`, etc. siguen; la redacción (`REDACTED_LOG_PATHS`) no cambia.
- **`service` es una constante de cada proceso**, siempre presente, sin leer `OTEL_SERVICE_NAME`; coincide con el `service.name` del diseño §3: `fp-gateway`, `fp-graphql`, `fp-esb`, `fp-inventory`, `fp-pricing`, `fp-ancillaries`, `fp-reservation`, `fp-ticketing`, `fp-operations`, `fp-webhooks`.
- **`timestamp`**: opción `timestamp` de pino (`,"time":<ms>,"timestamp":"<ISO>"`), de modo que `time` se conserva. El ESB, que no usa pino, lo agrega en su línea.
- **Semántica**:

| Campo | gRPC (7 servicios) | Gateway | GraphQL | ESB |
|---|---|---|---|---|
| `status` | código gRPC numérico (0 = OK) | código HTTP de la respuesta | código HTTP de la respuesta | código HTTP de la respuesta (200 o el de `httpStatusFor`) |
| `operation` | método RPC (`rpc`) | ruta plantilla: `<MÉTODO> <ruta de Express>` (`POST /api/v2/vuelos/bookings`, `GET .../:id`); sin ruta, `<MÉTODO> (sin ruta)` | `operationName`; si no tiene, `<tipo>:<campo raíz>` (`query:flights`); si el documento no se pudo leer, `unknown` | nombre de la operación del ESB |
| `request_id` | `x-request-id` de la metadata si es seguro (`^[\w.:-]{1,128}$`); si no, uno generado | `X-Request-Id` de la respuesta (v2) o de la petición si es seguro; si no, uno generado por petición | el de la petición (ya existente) | `x-request-id` de la petición si es seguro; si no, uno generado |
| `correlation_id` | `x-correlation-id` de la metadata (nunca vacío: si falta, se genera) | `X-Correlation-Id` de la respuesta | el existente | el existente |
| `latency_ms` | `ms` | `responseTime` | `latencyMs` | `latencyMs` |

  El criterio de `request_id` es uno solo (`resolveRequestId`): el valor entrante si es seguro; si no, uno generado **por operación** (ya no se usa la correlación como sustituto, como hacía audit-60 H3).
- **Cambios visibles en campos existentes (únicos):**
  - GraphQL: el campo `status` (`'ok' | 'error' | 'rejected'`) pasa a ser el código HTTP (numérico) porque el contrato manda esa semántica con ese nombre; el valor anterior se conserva como `outcome`. El `service` de GraphQL pasa de `graphql` a `fp-graphql` (el nombre único del diseño §3).
  - Gateway: el registro de pino-http sigue igual; se agregan `operation`, `correlationId` y `requestId` con `customSuccessObject`/`customErrorObject` (no con `customProps`, que corre también al iniciar la petición y duplica claves en el JSON). Las respuestas HTTP no cambian: en v1 no se agrega la cabecera `X-Request-Id`.
  - ESB: la entrada de operación agrega `httpStatus` y `requestId` (opcional); el `CallContext` agrega `requestId` opcional que el controlador toma de `x-request-id`. En `sistema.salud` con dependencias caídas la respuesta HTTP es 503 pero el registro de la operación dice 200 (la operación terminó bien; el 503 lo decide el controlador después).
- **Fábricas extraídas sin cambio de comportamiento** para poder probar el registrador real sin arrancar el servicio: `createLogger` de cada servicio gRPC pasa a `src/infrastructure/grpc/logger.ts` (`server.ts` lo reexporta con el mismo nombre) y el Gateway toma sus opciones de `src/logging.ts`.
## Prueba
`scripts/ci/log-contract.spec.ts` construye, para cada uno de los 10 procesos, su registrador real (la misma fábrica que el arranque), sin `OTEL_SERVICE_NAME` ni `TELEMETRY_TARGET`, emite una operación exitosa y una fallida por la ruta real (interceptores gRPC con `InternalKeyInterceptor` y metadata real; `ExecuteOperation` del ESB; `PinoAuditLog` de GraphQL; un servidor Express con las opciones de pino-http del Gateway) y exige los 7 campos en el nivel superior, con tipo correcto y no vacíos. El fallo nombra el proceso y el campo (`{ process: 'esb', missing: ['timestamp'] }`). `rpc-log-fields.spec.ts` de Operations se endureció para usar el registrador real.
## Consecuencias
Quien lea los registros en Cloud Logging encuentra los mismos 7 nombres en los 10 procesos. Un proceso nuevo o un registro que pierda un campo rompe la prueba de contrato.
