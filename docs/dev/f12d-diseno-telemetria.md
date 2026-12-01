# F12d — Diseño de la telemetría (Bloque 0)

- Estado: **APROBADO (D-1 a D-14 como se recomendaron, 2026-11-27).** Precisión: TEL-I3 (sin cabeceras de traza hacia Booking) se adelanta a F12d-1, porque la política de propagación nace allí.
- Fecha: 2026-11-27 · Rama propuesta: `feat/F12d-telemetria` · Base: `0d65595` (main, F12 cerrada)
- Fuentes: «Semana 10. Observabilidad y trazas distribuidas» (libro de la clase: tres pilares, OpenTelemetry, Jaeger + ELK + Grafana, SLI/SLO, correlación); `docs/plan/PLAN_F12_v2.md` §8; contrato v2 §6 «Trazabilidad» (`contracts/openapi/vuelos-openapi-v2.yaml`); `docs/dev/f12b1-diseno-esb.md`; `docs/dev/f12b2-diseno-bus.md`; `docs/dev/backlog-triaje-2026-11.md` (G2); código de `main` en `0d65595`.

## 0. Resumen

1. **Una sola instrumentación con OpenTelemetry** en los 10 procesos de servidor (Gateway, GraphQL, ESB y los siete microservicios). El destino se elige solo por configuración.
2. **Dos destinos con la misma telemetría (D-1).**
   - **Nube:** Google Cloud Trace, Cloud Logging y Cloud Monitoring, dentro del tramo gratuito.
   - **Laboratorio local:** Jaeger, ELK y Prometheus + Grafana, que son los cuatro sistemas que pide la materia. Se usa con la plataforma local (`npm run local:up`) y se enciende solo cuando hace falta.
3. **Una traza por petición, de punta a punta, también por el camino asíncrono.** Cubre web o Booking → Gateway → ESB → microservicios por gRPC. La traza sigue por la outbox, RabbitMQ y Webhooks hasta la entrega del webhook (D-7).
4. **El `X-Correlation-Id` del contrato no cambia.** Identifica el proceso de negocio, que puede abarcar varias peticiones y por lo tanto varias trazas. Va como atributo en los spans y como campo en los registros, así que desde un `correlationId` se llega a todas sus trazas.
5. **Booking no nota nada (REGLA A).** No cambian las respuestas, las cabeceras, los webhooks ni el gRPC de stock. Hacia Booking no sale ninguna cabecera de traza.
6. **Sin datos personales.** Los atributos pasan por una lista blanca, las URL se reducen a su ruta plantilla y las excepciones se registran sin su mensaje.
7. **Sin costo.** En la nube no se exportan métricas OTLP, porque se cobran sin tramo gratuito (§6). Las métricas salen de las integradas de Cloud Run y de métricas basadas en registros. Se añaden un interruptor de apagado, límites de muestreo y una alerta de presupuesto.

## 1. Lo que pide la materia y cómo se cubre

| Exigencia (libro, Semana 10) | Dónde se cubre |
|---|---|
| Tres pilares correlacionados por `trace_id` | §4 trazas, §5 registros con `trace_id`/`span_id`, §6 métricas; flujo métrica → traza → registro en §8 |
| OpenTelemetry: SDK, auto-instrumentación, instrumentación manual, exporter, Collector | §4.2, §4.5; Collector solo en el laboratorio (§9) |
| Propagación W3C `traceparent` en HTTP y en mensajes AMQP (`inject`/`extract` manual) | §4.3, §4.4 |
| `SpanKind` y convenciones semánticas | §4.3 (SERVER/CLIENT/PRODUCER/CONSUMER), §4.6 |
| `service.name` único por servicio; `tracing` cargado antes que todo | §4.1 |
| Jaeger (trazas), ELK (registros), Prometheus + Grafana (métricas) | §9 laboratorio |
| SLI, SLO, SLA, error budget, burn rate | §7 |
| Muestreo (head, tail, por prioridad de negocio) | §4.7 |
| Debugging distribuido: cuello de botella y fallo en cascada | §8 |
| Checklist del anexo (primera línea de `main`, nombres únicos, misma traza a través de RabbitMQ, `trace_id` en cada registro) | §12 (pruebas TEL-*) y §13 (evidencia) |

Restricciones del proyecto que el diseño respeta:
- **REGLA A**, el contrato §6 (que se cumple más, no se cambia) y **SIN COSTO**: sin instancias mínimas ni CPU siempre asignada.
- Los 503 transitorios del escalado a cero están aceptados.
- Sin secretos en git ni en el chat.
- `infra/` solo lo modifica el humano.
- Tu máquina tiene entre 1 y 3 GB libres y Codex corre en paralelo.
- El frente móvil (`fp-movil`) avanza en paralelo.

## 2. Estado actual (lo que ya existe)

| Pieza | Hoy | Relevante para F12d |
|---|---|---|
| Web (React, Render Static) | Genera el `X-Correlation-Id` por proceso y lo manda a GraphQL. La CSP solo permite conectar con GraphQL y Supabase | El navegador no exporta telemetría (D-12) |
| GraphQL (Express, Cloud Run) | Acepta o crea el `correlationId` y lo reenvía al Gateway por `fetch` | Servicio de borde de la web |
| Gateway (Nest + Express, Render) | `nestjs-pino` con redacción (`packages/shared/src/logger.ts`). Llega al ESB con `fetch` (`esb-client.ts`). Ejecuta el scheduler cada 60 s (`expire-holds`, `resume-pending`, `dispatch-pending`, `recover-check-ins`, `stock-sync` y la purga) | Fuera de Google Cloud: no tiene identidad de GCP |
| ESB (Nest, Cloud Run) | Operaciones `POST /internal/v1/operations/<op>` (56, en 5 dominios: `clientes`, `postventa`, `reservas`, `sistema`, `vuelos`). Cliente gRPC hacia los servicios. Escribe una línea JSON por operación en stdout (`operation-logger.ts`, «preparado para F12d»). Tiene la outbox `esb.outbox_events` y publica en RabbitMQ con `amqplib` | El núcleo de la propagación |
| Microservicios (Nest gRPC, Cloud Run) | `pino`; el `x-correlation-id` va en la metadata gRPC (`packages/shared/src/grpc-client.ts`). Los eventos van al ESB por `EsbEventClient` | `main.ts` importa otros módulos antes que nada (hay que reordenar) |
| Webhooks | Retira lotes de `q.webhooks.entrega` con `basic.get`, ingresa el evento y entrega por `fetch` a los suscriptores (Booking) | `basic.get` no lo cubre la auto-instrumentación |
| Salidas hacia Booking | Respuestas REST v2 (con `X-Correlation-Id`), webhooks v2 (CloudEvents firmados) y gRPC de stock (`v2/stock/stock-sync.ts`) | **No deben cambiar** (§11) |
| Cloud Run | 512 MiB, 1 vCPU, escala a cero, facturación por petición (la CPU se restringe fuera de las peticiones) | Influye en el vaciado de spans (§4.8) |

El contrato v2 §6 regla 4 pide que cada servicio registre `correlation_id`, `request_id`, `service`, `operation`, `status`, `latency_ms` y `timestamp`. Hoy solo el ESB se acerca a ese formato; F12d lo uniforma (§5), y es un cambio interno.

## 3. Arquitectura propuesta (D-1)

```
                      ┌──────────────── NUBE (siempre disponible, gratis) ───────────────┐
 Web ─► GraphQL ─┐    │  Cloud Run: GraphQL, ESB, 7 servicios ──OTLP──► telemetry.googleapis.com ─► Cloud Trace
 Booking ────────┴─► Gateway (Render) ──OTLP + llave de SA──────────────────────────────┘          Cloud Logging
                      │  stdout JSON (Cloud Run) ─────────────────────────────────────────►        Cloud Logging
                      │  métricas integradas de Cloud Run + métricas basadas en registros ─►       Cloud Monitoring
                      └───────────────────────────────────────────────────────────────────┘

                      ┌──────────────── LABORATORIO LOCAL (se enciende a demanda) ────────┐
 npm run local:up ───►│  10 procesos ──OTLP──► OTel Collector ──► Jaeger (trazas)         │
   -Telemetry         │                                  └──────► /metrics ◄── Prometheus ◄── Grafana
                      │  .local/logs/*.log ──► Filebeat ──► Elasticsearch ◄── Kibana      │
                      └───────────────────────────────────────────────────────────────────┘
```

- **El código es el mismo en los dos destinos.** Solo cambian las variables `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER` y `TELEMETRY_TARGET=google|lab|none`.
- **En la nube no hay Collector.** Un Collector en Cloud Run sería otro servicio, con CPU restringida o con costo; los servicios exportan directo a la Telemetry API, que es la vía que Google recomienda.
- **El laboratorio recibe la telemetría de la plataforma local, no la de la nube.** Los servicios en la nube no pueden llegar a tu máquina. Para ver datos de la nube en Grafana existe D-13.
- **Interruptor:** `OTEL_SDK_DISABLED=true` (estándar de OpenTelemetry) apaga todo sin tocar el código, tanto en la nube como en local.

## 4. Trazas

### 4.1 Servicios y arranque

`service.name` es único por proceso: `fp-gateway`, `fp-graphql`, `fp-esb`, `fp-inventory`, `fp-pricing`, `fp-ancillaries`, `fp-reservation`, `fp-ticketing`, `fp-operations` y `fp-webhooks`.

Atributos de recurso:
- `service.version`: el SHA del despliegue, que ya conocen los workflows.
- `deployment.environment.name`: `produccion` o `local`.
- `cloud.provider` y `cloud.platform`, por detección.

El arranque de OpenTelemetry va como **primera línea de `main.ts`** en cada proceso, antes de `reflect-metadata` y de `bind-host`. La prueba TEL-U6 vigila que siga así.

### 4.2 Instrumentación automática: solo lo necesario

No se usa `getNodeAutoInstrumentations()` completo: carga decenas de módulos y alarga el arranque en frío, que ya es un problema abierto (B-052). Se activan solo estas:

| Instrumentación | Para | Ajustes |
|---|---|---|
| `http` + `express` | Servidores del Gateway, GraphQL y ESB | Sin spans de middleware (solo el de la ruta); se ignoran `/health*` |
| `undici` (el `fetch` de Node 20) | GraphQL → Gateway, Gateway → ESB, emisores → ESB y Webhooks → suscriptores | Propagación **solo hacia orígenes propios** (lista blanca); hacia Booking, Supabase u otros externos no se inyecta nada (§4.3) |
| `grpc` (`@grpc/grpc-js`) | ESB → servicios, servicio → servicio y Gateway → Booking (stock) | Igual: sin inyección hacia el destino de stock de Booking |
| `@prisma/instrumentation` (alineada con Prisma 6.12.0) | Consultas a Supabase | Solo `prisma:client:operation` y `prisma:engine:db_query`; sin valores de parámetros |
| `graphql` | Servidor GraphQL | Sin spans de resolvers triviales, profundidad limitada y sin variables |
| `pino` | Inyecta `trace_id`/`span_id` en cada registro (§5) | En el Gateway también envía los registros por OTLP (D-5) |

**`amqplib` no se auto-instrumenta.** La publicación sale de la outbox y el consumo usa `basic.get`; los dos se instrumentan a mano (§4.4), como indica el libro para RabbitMQ.

### 4.3 Propagación por salto

| Salto | Transporte | Contexto | Kind |
|---|---|---|---|
| Web → GraphQL | `fetch` del navegador | Ninguno: el navegador no se instrumenta (D-12). GraphQL abre la traza y guarda el `correlationId` de la web como atributo | SERVER |
| Booking → Gateway | REST v2 | Un `traceparent` que mande Booking **no se continúa**: el Gateway abre su propia traza y guarda el de Booking como **enlace** (D-4) | SERVER |
| GraphQL → Gateway | `fetch` | `traceparent` y, además, la cabecera interna `x-fp-traceparent` (D-4) | CLIENT → SERVER |
| Gateway → ESB | `fetch` | `traceparent` + `x-fp-traceparent` + la `x-correlation-id` actual | CLIENT → SERVER |
| ESB → servicio | gRPC | Metadata `traceparent` + `x-fp-traceparent` (además de la `x-correlation-id` actual) | CLIENT → SERVER |
| Emisor → ESB `clientes.publicar-evento` | `fetch` (`EsbEventClient`) | Igual que Gateway → ESB | CLIENT → SERVER |
| ESB: ingreso en la outbox | Fila en `esb.outbox_events` | El contexto del span activo se guarda en el sobre interno (§4.4) | span `create` (INTERNAL) |
| ESB → RabbitMQ | `amqplib` `publish` | Cabeceras AMQP `traceparent`; además la propiedad AMQP `correlation_id`, que pide el contrato §6 y es un cambio interno | PRODUCER |
| RabbitMQ → Webhooks | `basic.get` | `extract` manual de las cabeceras del mensaje | CONSUMER |
| Webhooks → suscriptor (Booking) | `fetch` | **Nada.** El POST sale idéntico al de hoy | CLIENT (solo local) |
| Gateway → Booking (stock) | gRPC | **Nada.** La metadata sale idéntica | CLIENT (solo local) |
| Reservation → API de pagos de Booking (`BOOKING_PAYMENTS_BASE_URL`) | `fetch` | **Nada.** La consulta sale idéntica (agregada en F12d1) | CLIENT (solo local) |
| Scheduler del Gateway → ESB | `fetch` | Cada ejecución de tarea es una traza raíz propia (§4.7) | INTERNAL → CLIENT |

Las salidas hacia Booking (webhooks, stock gRPC, API de pagos) suprimen la propagación por destino en el código; la lista `FP_TRACE_PROPAGATE_TO` solo gobierna los saltos internos y no puede habilitarlas (corrección de audit-58 H1).

**Por qué hay una cabecera interna `x-fp-traceparent`.** En Cloud Run, la capa de entrada de Google puede reescribir el `traceparent`: cambia el span padre por uno suyo y puede alterar la bandera de muestreo, lo que deja spans huérfanos o descartados. Además, el Gateway no puede distinguir un `traceparent` propio (de GraphQL) de uno de Booking.

El propagador compuesto funciona así:
1. Extrae primero `x-fp-traceparent`.
2. Si no viene, usa `traceparent`, pero solo en saltos internos.
3. En el borde (Gateway y GraphQL), un `traceparent` sin la cabecera interna se trata como externo y se guarda como enlace.

Riesgo a confirmar en el primer despliegue (R-2). La propagación W3C `baggage` **se desactiva** para que no viaje ningún dato de contexto.

### 4.4 La outbox y el bus: la traza sigue por el camino asíncrono

1. **Ingreso.** En `clientes.publicar-evento`, el ESB crea un span `create <eventType>` y escribe en el sobre CloudEvents interno, ya guardado en `outbox_events.envelope` (JSONB), los atributos `traceparent` (y `tracestate` si existe). Lo hace según la **extensión de trazado distribuido de CloudEvents**. No hace falta migración.
2. **Publicación** (tick de `dispatch-pending`, hasta 60 s después).
   - Por cada fila, `publish <eventType>` (PRODUCER) tiene **como padre el contexto guardado**, de modo que aparece dentro de la traza de la petición original.
   - Lleva un **enlace** a la traza del tick.
   - Inyecta `traceparent` en las cabeceras AMQP.
3. **Consumo.**
   - Webhooks extrae el contexto de cada mensaje y abre `process <eventType>` (CONSUMER) como hijo del PRODUCER.
   - Los reintentos (`.espera.N`) conservan las cabeceras: cada intento es otro CONSUMER de la misma traza, con `messaging.message.delivery_count`.
   - El paso a `fallidos` marca el span con error y añade el evento `dead_lettered`.
4. **Entrega al suscriptor (D-7).**
   - Webhooks guarda el contexto del CONSUMER en una columna nueva y opcional de `webhooks.events` (migración aditiva; los eventos anteriores quedan con nulo).
   - En el tick siguiente, cada `deliver` (CLIENT) cuelga de ese contexto. Así la traza llega hasta «Booking respondió 200» o hasta el reintento.
   - **El cuerpo y las cabeceras del POST no cambian.**
5. **El CloudEvent que ve el cliente no cambia.** Lo sigue construyendo `buildCloudEvent` a partir del `payload`; el `traceparent` interno nunca sale del bus. TEL-I3 lo comprueba byte a byte.

Resultado: una compra muestra en **una sola traza** la petición síncrona, el evento entrando a la outbox, la publicación, el consumo y la entrega del webhook. Los huecos de hasta un tick entre etapas se ven como espacios en el Gantt (el caso de «tiempo en cola» del libro, §10.5).

### 4.5 Spans manuales (estructura de negocio)

Solo donde la instrumentación automática ve un bloque indiferenciado. Hay un span por etapa con sentido propio, no uno por línea:

| Servicio | Spans manuales |
|---|---|
| ESB | `esb.operacion <nombre>` (atributos: operación, dominio, resultado, código gRPC/catálogo; reutiliza lo que ya registra `operation-logger`) · `outbox.reclamar_lote` · `outbox.limpiar` |
| Gateway | `compra.validar` · `compra.reservar` · `compra.emitir` en la fachada v2 de reserva · `scheduler.<tarea>` (raíz de cada tick) · `stock.sync` |
| Reservation | `reserva.crear`, con hijos `precio`, `inventario`, `pago_simulado` y `persistir` · `reserva.reanudar_pendiente` |
| Ticketing | `ticket.emitir` |
| Webhooks | `webhooks.ingresar_lote` · `webhooks.entregar_lote` |
| Inventory | `inventario.expirar_holds` (con el número de holds expirados como atributo) |

Los nombres exactos se cierran en el desarrollo, con la regla de **verbo de negocio y sin identificadores en el nombre**.

### 4.6 Atributos permitidos y privacidad

Un procesador de spans aplica una **lista blanca** antes de exportar y **elimina todo atributo que no esté en ella**:
- **Convenciones semánticas técnicas:** `http.request.method`, `http.route`, `http.response.status_code`, `rpc.system`, `rpc.service`, `rpc.method`, `rpc.grpc.status_code`, `messaging.system`, `messaging.destination.name`, `messaging.operation.type`, `messaging.message.id` (= `eventId`), `messaging.message.delivery_count`, `db.system.name`, `db.operation.name`, `server.address` y `server.port` (solo los propios), `error.type`.
- **Atributos propios `fp.*`:** `fp.correlation_id`, `fp.operation`, `fp.domain`, `fp.outcome`, `fp.catalog_code`, `fp.event_type`, `fp.task`, `fp.batch_size`, `fp.cabin_class`, `fp.api_version`, `fp.cold_start`.

Además:
- **URL:** se exporta `http.route` (`/api/v2/vuelos/bookings/:id`), nunca `url.full`, `url.path` ni `url.query`. El nombre del span usa la ruta plantilla.
- **Fuera siempre:** `client.address`, `user_agent.original`, cabeceras, cuerpos, variables de GraphQL, valores de consultas, `ownerId`, correo, nombres, documento, teléfono, `pnr`, `bookingId` y referencia de pago. Es la misma política que ya rige en los registros (`REDACTED_LOG_PATHS` y la política del ESB).
- **Excepciones:** solo `exception.type` y el código interno. El mensaje y la pila **no se exportan**, porque un mensaje de Zod puede llevar el valor recibido; quedan en el registro local, que ya pasa por la redacción.
- **Sin `baggage`** (§4.3).

TEL-I5 lo comprueba recorriendo una compra con datos sembrados y buscando esos valores en todo lo exportado.

### 4.7 Muestreo (D-3)

El sampler decide en el borde y el resto lo sigue (ParentBased):

| Origen de la traza | Tasa | Por qué |
|---|---|---|
| Peticiones de clientes (web vía GraphQL) y de Booking | **100 %** | Volumen académico bajo (§10). Es la prioridad de negocio del libro: toda compra se ve |
| Ticks del scheduler | **5 %** (`FP_TRACE_SCHEDULER_RATIO`) | Cada minuto hay 5 tareas con varios saltos cada una; al 100 % agotarían el tramo gratuito si la plataforma quedara encendida |
| Etapas asíncronas (§4.4) | Heredan la decisión de la petición original | No dependen del 5 % del tick |

- En el borde **se ignora la bandera de muestreo entrante.** Ni Booking ni la capa de Cloud Run pueden forzar ni apagar el muestreo.
- No hay muestreo por cola (tail-based): requiere un Collector central con todos los spans de la traza, y en la nube eso cuesta. Con el 100 % en las peticiones no se pierden trazas con error.
- El libro (ejercicio del 1 %) muestra el riesgo contrario. Queda documentado.

### 4.8 Particularidades de Cloud Run y del Gateway en Render

- **Vaciado antes de responder (D-6).** Con la facturación por petición, la CPU se restringe al terminar la respuesta, y el lote de spans en memoria puede no salir nunca. Cada servicio en Cloud Run vacía su lote (`forceFlush`) al cerrar el span SERVER, **antes** de devolver la respuesta, con un tope de `FP_TRACE_FLUSH_TIMEOUT_MS=300`.
  - Si el envío falla o vence el tope, la petición sigue y esos spans se pierden; no hay error para el cliente.
  - Costo: unas decenas de ms por salto hacia `telemetry.googleapis.com` desde us-east1, a medir.
  - El Gateway (Render, con CPU continua) usa el lote normal.
- **Arranque en frío.** El span SERVER de la primera petición de cada instancia lleva `fp.cold_start=true`. Junto con la métrica integrada de latencia de arranque, eso da los datos que faltan para decidir B-052.
  - Criterio de aceptación: la instrumentación no suma más de 500 ms al arranque medido (R-3).
- **Autenticación hacia Google.**
  - En Cloud Run: la cuenta de servicio de ejecución de cada servicio, que ya existe, más el rol `roles/telemetry.tracesWriter`.
  - En el Gateway (Render, D-5): una cuenta de servicio nueva, solo con `roles/telemetry.tracesWriter` y `roles/logging.logWriter`. Su llave se guarda como **Secret File** de Render (no en git ni en el chat) y se rota al cerrar el proyecto.
  - El exportador es el OTLP de OpenTelemetry con credenciales de `google-auth-library`, según la guía de Google para migrar al endpoint OTLP.

## 5. Registros

**Formato común (una línea JSON por evento, en stdout).** Los campos que pide el contrato §6 (regla 4) más los de traza:

| Campo | Fuente |
|---|---|
| `timestamp`, `severity`, `message` | pino / registrador del ESB (`severity` ya es el campo que entiende Cloud Logging) |
| `service`, `operation`, `status`, `latency_ms` | Por servicio (el ESB ya los tiene con otros nombres; se agregan los del contrato sin quitar los actuales, para no romper búsquedas existentes) |
| `correlation_id`, `request_id` | Los actuales |
| `trace_id`, `span_id`, `trace_flags` | Instrumentación de `pino`; en el ESB, un `mixin` en su registrador JSON |
| `logging.googleapis.com/trace` (`projects/<PROJECT_ID>/traces/<trace_id>`), `logging.googleapis.com/spanId`, `logging.googleapis.com/trace_sampled` | El mismo `mixin`, solo con `TELEMETRY_TARGET=google`. Son los campos especiales que usa Cloud Logging para el botón «Ver traza» |

La redacción actual (`REDACTED_LOG_PATHS`) no cambia y se aplica antes de escribir.

- **Nube:**
  - Cloud Run ya envía stdout a Cloud Logging, sin costo dentro de 50 GiB por proyecto y mes.
  - El Gateway en Render envía sus registros por OTLP a la Telemetry API, con la misma llave de D-5, y además sigue escribiendo en stdout de Render. Así los registros de los 10 procesos están en un solo lugar.
  - Retención de 30 días (la del bucket `_Default`, sin costo).
- **Laboratorio:** Filebeat lee `.local/logs/*.log`, que ya escribe `local:up`, y los envía a Elasticsearch en el índice `fp-logs-*`. En Kibana se busca por `trace_id` o `correlation_id`. En el laboratorio no se usa Logstash (D-10).

## 6. Métricas

**Restricción de costo verificada:**
- Las métricas OTLP que llegan a Cloud Monitoring por la Telemetry API se facturan como muestras de Prometheus, **sin tramo gratuito**.
- Las métricas medidas por bytes, incluidas las basadas en registros, tienen 150 MiB gratis al mes por cuenta de facturación.
- Las métricas integradas de Cloud Run no se cobran.

Por eso (D-2):

| Métrica | Nube (Cloud Monitoring) | Laboratorio (Prometheus) |
|---|---|---|
| Peticiones, latencia, instancias, arranque, CPU y memoria por servicio | Integradas de Cloud Run (gratis). El Gateway queda fuera de Cloud Run: sus métricas salen de sus registros | `http.server.request.duration` y `rpc.server.call.duration` del SDK (histogramas → p50/p95/p99) |
| Operaciones del ESB por operación y resultado | Métrica de contador basada en registros sobre la línea por operación | Contador del SDK `fp.esb.operaciones` |
| Latencia por dominio del ESB | Distribución basada en registros con la etiqueta `domain` (5 series) | Histograma del SDK |
| Bus: ingresados, publicados, consumidos, reintentos, fallidos, pendientes en la outbox | Contador basado en registros sobre las líneas de `publicar-eventos` y de la ingesta (el tamaño de la outbox y de `fallidos` se registra en cada corrida; alimenta B-091 y B-087 sin implementarlos) | Contadores y medidores del SDK |
| Negocio: reservas confirmadas y tickets emitidos por cabina | Contador basado en registros (`fp.cabin_class`; sin identificadores) | Contadores del SDK |

**Presupuesto de cardinalidad en la nube:** como máximo unas 200 series de contador y unas 20 de distribución. Los contadores pesan 8 bytes por punto y las distribuciones unos 80. Aun con la plataforma encendida todo el mes, el volumen queda por debajo de 150 MiB. Se confirma en el informe de facturación tras la primera semana. En la nube el SDK de métricas queda apagado (`OTEL_METRICS_EXPORTER=none`); en el laboratorio se exporta al Collector.

## 7. SLI, SLO y error budget (D-11)

Valores **provisionales**. Se ajustan con una semana de línea base medida, que es el método del libro (§10.4).

| # | SLI (cómo se mide) | SLO (30 días, por peticiones) | Error budget |
|---|---|---|---|
| SLO-1 | Disponibilidad de la API v2: peticiones a `/api/v2/vuelos/*` sin 5xx propio (los 4xx no cuentan; los 503 de arranque en frío **sí**, a propósito) | 99,0 % | 1 % (ej.: 20 de 2 000 peticiones) |
| SLO-2 | Latencia de `POST /api/v2/vuelos/search` | 95 % < 1,5 s | 5 % más lentas |
| SLO-3 | Compra: creación de reserva hasta su respuesta (span `compra.*` del Gateway) | 95 % < 4 s | 5 % |
| SLO-4 | Frescura de eventos: desde `create` en la outbox hasta `deliver` con 2xx al suscriptor | 95 % ≤ 120 s (dos ticks) | 5 % |

- No hay **SLA** propio: el contrato con Booking no fija uno, y por la REGLA A no se propone uno.
- **Burn rate:**
  - En el laboratorio, Grafana usa dos reglas de varias ventanas: 14,4x en 1 h y 5 min, y 6x en 6 h y 30 min.
  - En la nube no se crean políticas de alerta de Cloud Monitoring (pueden generar cargo). Las SLO se ven en un tablero, y la única alerta es la de presupuesto de facturación (gratuita, §10).
- **Uso para decidir:** SLO-1 cuantifica el costo real de los 503 del escalado a cero y da la evidencia para la decisión pendiente de B-052.

## 8. Flujo de diagnóstico (métrica → traza → registro)

**Caso 1: Booking reporta un fallo y entrega su `X-Correlation-Id`.**
1. En Cloud Trace (Trace Explorer) se filtra por el atributo `fp.correlation_id` y se ven todas las trazas de ese proceso de negocio.
2. Se abre la traza con error y se busca el span hoja rojo, por ejemplo un `rpc.grpc.status_code` o el `fp.catalog_code` del ESB.
3. «Ver registros» en el span lleva a las líneas de Cloud Logging de **todos** los servicios con ese `trace_id`.
4. En el laboratorio, el mismo flujo va de Jaeger (búsqueda por la etiqueta) a Kibana (`trace_id: …`).

**Caso 2: la latencia sube.**
1. El tablero (Grafana en el laboratorio, Cloud Monitoring en la nube) muestra el salto de p95 por servicio.
2. Se filtran las trazas lentas en esa ventana y se mira la barra más larga.
3. Si el retraso es un arranque en frío, aparece `fp.cold_start=true`. Si es un fallo en cascada, se ven varios spans que terminan juntos esperando al mismo servicio.

**Caso 3: «el webhook no llegó».** Se abre la traza de la compra y se sigue `create → publish → process → deliver`. El hueco o el error muestra en qué etapa se quedó: outbox, cola, `fallidos` o la respuesta del suscriptor. Hoy este caso exige cruzar cuatro fuentes a mano.

## 9. Laboratorio local (Jaeger + ELK + Prometheus/Grafana)

**Ubicación:** `observability/` en la raíz (D-9). Contiene el `docker-compose` del laboratorio, la configuración del Collector, la de Filebeat, la de Prometheus y el aprovisionamiento de Grafana (fuentes y tableros como archivos). Solo se usa en local y nunca se despliega.

| Componente | Imagen | Puerto (solo `127.0.0.1`) | Límite de memoria |
|---|---|---|---|
| OTel Collector (contrib) | `otel/opentelemetry-collector-contrib` | 4317, 4318 (OTLP), 8889 (`/metrics`) | 200 MB |
| Jaeger **v2** (la v1 y `all-in-one` del libro llegaron a su fin de vida el 31-12-2025) | `jaegertracing/jaeger` | 16686 (UI) | 256 MB, almacenamiento en memoria |
| Prometheus | `prom/prometheus` | 9090 (raspa el Collector: modelo *pull* del libro) | 256 MB |
| Grafana | `grafana/grafana` | **3300** (el 3000 es del Gateway local) | 256 MB |
| Elasticsearch (un nodo, heap 512 MB, sin seguridad, solo localhost) | `elasticsearch` 8.x | 9200 | 1 GB |
| Kibana | `kibana` 8.x | 5601 | 700 MB |
| Filebeat | `filebeat` 8.x | — (lee `.local/logs` en solo lectura) | 100 MB |

- **Perfiles de compose** para no pasar de tu memoria libre (D-9):
  - `trazas` (Collector, Jaeger, Prometheus y Grafana): unos 0,5 GB reales.
  - `registros` (Elasticsearch, Kibana y Filebeat): unos 1,3 a 1,6 GB.
  - `todo`.
  - Con la plataforma local completa más Codex, lo realista es un perfil a la vez. Para la demostración de los cuatro juntos hace falta una ventana con más memoria libre (sin cerrar nada de Codex por script).
  - Docker Desktop toma memoria de WSL2: conviene fijar un tope en `.wslconfig`. Lo haces tú.
- **Tableros de Grafana aprovisionados:**
  - «Salud por servicio» (RED: tasa, errores, duración p50/p95/p99).
  - «Bus de eventos» (outbox, cola, reintentos, fallidos).
  - «SLO» (SLO-1 a SLO-4 con error budget y burn rate).
  - «Compra» (vista de negocio).
  - Las fuentes de datos son Prometheus, Jaeger y Elasticsearch, enlazadas por `trace_id` (de un panel a la traza, de la traza a los registros).
- **Integración con los scripts** (`scripts/`, lo hace el developer):
  - `npm run local:up -- -Telemetry` arranca el laboratorio si no está y pasa a cada proceso solo por entorno `TELEMETRY_TARGET=lab`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` y el `OTEL_SERVICE_NAME`.
  - `local:health` informa si el Collector responde.
  - `local:down -- -Telemetry` apaga el laboratorio.
  - Sin `-Telemetry` todo queda como hoy, con el SDK apagado.
- **Datos:** efímeros. Jaeger guarda en memoria y Elasticsearch usa un volumen con retención de 3 días por ILM. No hay datos personales (§4.6, y los registros ya pasan por la redacción).

## 10. Costo

| Señal | Tramo gratuito (verificado 2026-11) | Estimación F12d |
|---|---|---|
| Cloud Trace | 2,5 M spans/mes por cuenta de facturación | ~40 spans por petición (con la ruta asíncrona). 20 000 peticiones/mes ≈ 0,8 M. Ticks al 5 % con la plataforma encendida todo el mes ≈ 0,2 M. **Total < 1,1 M** |
| Cloud Logging | 50 GiB/proyecto/mes; 30 días de retención | < 1 GiB |
| Cloud Monitoring | Integradas de Cloud Run: gratis. Por bytes: 150 MiB/mes | Métricas basadas en registros < 150 MiB (§6). **Sin métricas OTLP en la nube** |
| Lecturas (Grafana contra Google, D-13) | 1 M de lecturas/mes | Muy por debajo con refresco de 1 min y pocos paneles |
| Cloud Run | — | Sin instancias mínimas y sin CPU siempre asignada. El vaciado (§4.8) solo alarga cada petición unos ms |

Salvaguardas:
- **Alerta de presupuesto de facturación de 1 USD** (gratuita, la creas tú).
- El interruptor `OTEL_SDK_DISABLED`.
- `FP_TRACE_SCHEDULER_RATIO` y una tasa general `FP_TRACE_REQUEST_RATIO` (por defecto 1.0) para bajar el muestreo sin redesplegar código.
- Revisar el informe de facturación de Observability al cerrar la primera semana.

## 11. Qué cambia y qué no

**No cambia (REGLA A), y se demuestra con TEL-I3 y TEL-I4:**
- Para Booking:
  - Las respuestas REST v1 y v2, sus códigos, cuerpos y cabeceras (`X-Correlation-Id` y `ProblemDetails.correlation_id` siguen igual).
  - No se agrega ninguna cabecera de respuesta.
  - Los webhooks v1 y v2: cuerpo, firma, `id = evt-vue-<seq>`, `correlationid` y reintentos.
  - El POST de entrega sin `traceparent`, `baggage` ni `x-fp-*`.
  - El gRPC de stock con la misma metadata.
- Para la web: GraphQL responde igual y la CSP y el CORS no cambian.
- `contracts/` y los `.proto` no se modifican.

**Cambia (interno):**
- Una dependencia y un módulo de telemetría en `packages/shared` (D-8).
- La primera línea de cada `main.ts`.
- Los campos agregados a los registros.
- El `traceparent` en el sobre interno de la outbox.
- La propiedad AMQP `correlation_id`, que cumple lo que el contrato §6 ya declara y no la ve Booking.
- Una columna opcional en `webhooks.events` (D-7).
- Spans manuales (§4.5).
- Los scripts locales (`-Telemetry`).
- La carpeta `observability/`.

No hace falta avisar a Booking, porque no reciben nada distinto. Si tú lo prefieres, se les puede comentar como mejora de soporte: «con su `X-Correlation-Id` encontramos la traza».

## 12. Pruebas

Las pruebas usan exportadores en memoria salvo que se indique otra cosa. Fallan rápido si falta la base o el broker, y corren dos veces seguidas.

| ID | Qué demuestra |
|---|---|
| TEL-U1 | Lista blanca: elimina atributos fuera de la lista, `url.*`, `client.address` y el mensaje de excepción; conserva `http.route` y `fp.*` |
| TEL-U2 | Sampler: en el borde ignora la bandera entrante; 100 % en peticiones; tasa del scheduler; ParentBased en saltos internos |
| TEL-U3 | Propagador: prefiere `x-fp-traceparent`; un `traceparent` externo en el borde produce un enlace y no un padre; sin `baggage` |
| TEL-U4 | Registros: `trace_id`, `span_id` y los campos `logging.googleapis.com/*` con `TELEMETRY_TARGET=google`; sin span activo no hay campos vacíos; la redacción intacta |
| TEL-U5 | Sobre interno con `traceparent`; el CloudEvent de cliente idéntico al de hoy (instantánea) |
| TEL-U6 | Cada `main.ts` importa el arranque de telemetría como primera sentencia (prueba estática sobre los 10 archivos) |
| TEL-I1 | Gateway → ESB → servicio → Prisma: un solo `trace_id` en los tres procesos, con la jerarquía SERVER/CLIENT correcta |
| TEL-I2 | Outbox → RabbitMQ → Webhooks (broker real): `publish` es hijo del contexto guardado; `process` es hijo de `publish`; los reintentos están en la misma traza; `fallidos` lleva error |
| TEL-I3 | Entrega a un suscriptor de prueba, stock gRPC a un servidor de prueba y consulta a la API de pagos de Booking simulada: **sin** `traceparent`, `tracestate`, `baggage` ni `x-fp-*`; cuerpo y firma idénticos a `main` |
| TEL-I4 | Captura de las suites reales del Gateway v1/v2 en ambos modos, normalización con lista cerrada (ADR-F12d1-06) y comparación de estado, cabeceras y cuerpo; control negativo obligatorio |
| TEL-I5 | Privacidad: `local:journey` con exportación a archivo; ninguno de los valores sembrados (correo, nombres, documento, teléfono, `pnr`, `ownerId`, referencia de pago) aparece en spans ni en métricas |
| TEL-I6 | `OTEL_SDK_DISABLED=true`: comportamiento idéntico; pasan las suites de regresión |
| TEL-I7 | Exportador caído (puerto cerrado): las peticiones responden igual y el vaciado no supera su tope |
| Regresión | Suites reales del Gateway v1 y v2, del ESB, del bus y `local:journey`, dos veces, con la telemetría encendida y apagada; sin cambiar ninguna aserción |

## 13. Entregas y verificación

| Entrega | Contenido | Evidencia que das tú |
|---|---|---|
| **F12d-1** Base y trazas síncronas | Módulo de telemetría, arranque en los 10 procesos, propagación HTTP y gRPC, lista blanca, sampler, registros con `trace_id`, laboratorio perfil `trazas`, `-Telemetry` en los scripts | Captura de Jaeger con una compra local en **una** traza con Gateway, ESB y los servicios; TEL-U1..U6 e I1, I3..I7 en verde |
| **F12d-2** Camino asíncrono y spans de negocio | §4.4 (outbox, bus, consumo, entrega con D-7), §4.5 | Captura de Jaeger con `create → publish → process → deliver` dentro de la traza de la compra; TEL-I2 (y TEL-I3 repetida con la entrega instrumentada) |
| **F12d-3** Laboratorio completo, métricas y SLO | Perfil `registros` (ELK), métricas del SDK → Prometheus, tableros y reglas de burn rate en Grafana | Kibana filtrando por un `trace_id` con líneas de varios servicios; tableros con datos de `local:journey` |
| **F12d-4** Nube | Exportación a la Telemetry API, campos de Cloud Logging, registros del Gateway por OTLP, métricas basadas en registros, tablero de Cloud Monitoring con las SLO, guía en `docs/dev/guia-operacion.md` | Cloud Trace con una compra real (o de humo) de punta a punta; «Ver registros» desde un span; informe de facturación en 0; latencia y arranque antes y después |

Cada entrega sigue el ciclo de siempre: diseño aprobado → desarrollo → tu verificación y la bitácora → auditoría de código → despliegue (solo F12d-4 despliega; las demás no alteran la nube porque sin `TELEMETRY_TARGET` el SDK queda apagado) → auditoría de despliegue → etiqueta (`telemetria-desplegada`).

**Coordinación con `fp-movil`:**
- F12d toca `packages/shared`, `platform/*`, `microservices/*`, `scripts/local-platform` y `observability/`.
- El frente móvil trabaja en su propia carpeta del BFF. El único punto de choque probable es `package-lock.json`: conviene integrar F12d-1 y la rama móvil en momentos distintos.
- Cuando el BFF móvil exista, adopta el mismo módulo (con `service.name=fp-bff-movil`) y propaga `x-fp-traceparent` hacia el Gateway. Queda anotado, no se hace en F12d.

## 14. Riesgos

| # | Riesgo | Mitigación |
|---|---|---|
| R-1 | El laboratorio completo no entra en la memoria libre de tu máquina | Perfiles; límites por contenedor; `.wslconfig`; demostración en una ventana con más memoria (D-9) |
| R-2 | La capa de entrada de Cloud Run reescribe `traceparent` (spans huérfanos o descartados) | Cabecera interna `x-fp-traceparent` y sampler de borde (§4.3, §4.7); se verifica en el primer despliegue de F12d-4 |
| R-3 | La instrumentación alarga el arranque en frío (B-052) | Solo las instrumentaciones necesarias; medir la métrica integrada de arranque antes y después; tope de +500 ms o se recorta |
| R-4 | El vaciado por petición suma latencia | Tope de 300 ms; medir p95 antes y después con `scripts/local-platform/latency.cjs` contra la nube |
| R-5 | La llave de la cuenta de servicio del Gateway en Render (repo público, rotación pospuesta) | Rol mínimo de solo escritura de telemetría; Secret File de Render; alerta de presupuesto; rotación al cierre. Si la política de la organización impide crear llaves, el Gateway queda solo con sus registros de Render y la traza empieza en el ESB (alternativa de D-5) |
| R-6 | Un atributo con datos personales se cuela por una instrumentación nueva | Lista blanca (no lista negra) + TEL-I5 en cada entrega |
| R-7 | Cambios en la tarificación de Google | Alerta de presupuesto; revisión semanal del informe; interruptor |

## 15. Lo que necesito que hagas tú

1. **Antes de F12d-1:** decidir D-1 a D-14. Comprobar Docker Desktop con WSL2 y, si quieres, fijar el tope de memoria en `.wslconfig`.
2. **Antes de F12d-4** (todo fuera de git, sin pegar valores en el chat):
   - Habilitar `telemetry.googleapis.com` y `cloudtrace.googleapis.com` en el proyecto.
   - Dar `roles/telemetry.tracesWriter` a las 9 cuentas de ejecución de Cloud Run.
   - Crear la cuenta de servicio del Gateway con `roles/telemetry.tracesWriter` + `roles/logging.logWriter`, su llave como Secret File en Render y `GOOGLE_CLOUD_PROJECT` en el Gateway.
   - Crear la alerta de presupuesto de 1 USD.
   - Agregar las variables `TELEMETRY_TARGET=google` y `FP_TRACE_*` en Cloud Run y Render (la guía de despliegue de F12d-4 dará la lista exacta).
   - Crear las métricas basadas en registros y el tablero (la guía dará los filtros).
   - Si eliges D-13, crear también una cuenta de solo lectura para Grafana.
3. **`infra/scripts/gcp-setup.sh`:** si quieres que los roles queden en el script, es tuyo (está en `infra/`). Se aprovecha para cerrar B-085 (agregar el ESB).

## 16. Decisiones que necesito de ti

1. **D-1 — Topología híbrida.** Nube → Google (Trace, Logging y Monitoring, gratis y siempre disponible). Jaeger + ELK + Prometheus/Grafana como laboratorio local sobre la plataforma local, con la misma instrumentación. *Recomendado: sí.* Alternativas:
   - (a) Los cuatro sistemas en una VM gratuita (p. ej. Oracle Cloud Always Free). Costo cero, pero pide registrar una tarjeta y tú operas la VM.
   - (b) Solo el laboratorio local, sin Google: no hay telemetría de la nube.
2. **D-2 — Métricas en la nube sin OTLP.** Se usan las integradas de Cloud Run y métricas basadas en registros; el SDK de métricas solo exporta al laboratorio. *Recomendado: sí.* Alternativa: exportar métricas OTLP a Cloud Monitoring. Es más completo, pero tiene un costo pequeño y continuo (sin tramo gratuito), que rompe SIN COSTO.
3. **D-3 — Muestreo.** 100 % de las peticiones de clientes y de Booking, 5 % de los ticks del scheduler, la ruta asíncrona hereda la decisión y el borde ignora la bandera entrante. *Recomendado: sí.*
4. **D-4 — Contexto de terceros.** El `traceparent` de Booking no se continúa: se guarda como enlace. Entre servicios propios se usa la cabecera `x-fp-traceparent`. *Recomendado: sí.* Alternativa: continuar el `traceparent` de cualquiera (más simple, pero expuesto a la reescritura de Cloud Run y a que un tercero fuerce el muestreo).
5. **D-5 — Gateway en Render.** Exporta trazas y registros a Google con una llave de cuenta de servicio de rol mínimo (Secret File). *Recomendado: sí.* Alternativa: el Gateway no exporta; la traza empieza en el ESB y se pierde el tramo de borde (validación, idempotencia, fachada v2).
6. **D-6 — Vaciado en Cloud Run.** Vaciar antes de responder, con un tope de 300 ms. *Recomendado: sí.* Alternativas:
   - CPU siempre asignada: tiene costo y se descarta.
   - Aceptar la pérdida de spans en instancias con poco tráfico: las trazas quedan incompletas justo en las pruebas.
7. **D-7 — Entrega de webhooks dentro de la traza.** Columna nueva y opcional en `webhooks.events` (migración aditiva) para que `deliver` cuelgue de la traza original. *Recomendado: sí.* Alternativa: la traza termina en el ingreso a Webhooks; la entrega queda en la traza del tick, buscable por `eventId`.
8. **D-8 — Dónde vive el código.** Un módulo en `packages/shared` (`src/telemetry/`), sin tocar `infra/Dockerfile.service`. Costo: dispara los workflows de todos los servicios y agrega dependencias de OpenTelemetry a `shared`. *Recomendado: sí.* Alternativa: un paquete `@flight-platform/telemetry` nuevo; es más limpio, pero exige que modifiques `infra/Dockerfile.service` y el Dockerfile del ESB.
9. **D-9 — Laboratorio en `observability/`** (raíz, lo escribe el developer porque nunca se despliega), con perfiles `trazas`, `registros` y `todo`, y límites de memoria. *Recomendado: sí.* Alternativa: `infra/observability/`; coherente con la regla de `infra/`, pero lo aplicas tú a partir de bloques exactos (unos 6 archivos).
10. **D-10 — Filebeat en lugar de Logstash** para la «L» de ELK. Es parte del mismo stack y el libro los presenta como intercambiables («Logstash/Filebeat»); Logstash pide 1 GB más. *Recomendado: sí.* Si el docente exige Logstash literal, se agrega como perfil opcional.
11. **D-11 — SLO provisionales** (SLO-1 a SLO-4, §7), ajustados tras una semana de línea base, sin SLA propio y sin políticas de alerta de Cloud Monitoring en la nube. *Recomendado: sí.*
12. **D-12 — Fuera de alcance de F12d:**
    - La instrumentación del navegador (exigiría cambiar la CSP y el CORS y exponer un receptor público).
    - El panel «Telemetría» del administrador web: queda en BACKLOG; mientras tanto, el tablero de Grafana o de la consola.
    - El BFF móvil: lo adopta cuando exista.
    - B-087 y B-091: F12d deja las métricas que necesitan, no las herramientas.

    *Recomendado: sí.*
13. **D-13 — Grafana del laboratorio conectado también a Google Cloud** (Cloud Monitoring, Trace y Logging, con una cuenta de solo lectura), para mostrar en Grafana datos reales de la nube además de los locales. *Recomendado: sí, opcional.* Es útil en la demostración ante el docente y su costo de lectura queda dentro del tramo gratuito.
14. **D-14 — Cuatro entregas** (F12d-1 a F12d-4, §13). Solo la última despliega. *Recomendado: sí.* Alternativa: dos entregas (1+2 y 3+4); menos ciclos, pero auditorías más grandes.
