# ADR-F12d2-01 — Contexto de traza en el sobre interno de la outbox

- Estado: aceptado (F12d2, T1/T2)
- Fecha: 2026-12-03

## Contexto
La traza debe cruzar la outbox del ESB, RabbitMQ y Webhooks. El sobre interno (`esb.outbox_events.envelope`) es un CloudEvent; el CloudEvent de cliente (cuerpo del POST al suscriptor) debe quedar byte a byte igual (REGLA A).

## Decisión
- Se usa la extensión de trazado distribuido de CloudEvents: atributos de nivel superior `traceparent` y, si existe, `tracestate`, escritos al final del sobre **solo** si hay un span muestreado y grabando (`currentTraceCarrier`). Sin telemetría el sobre es idéntico al anterior: sin claves vacías.
- En AMQP el contexto viaja en las cabeceras `traceparent`/`tracestate` del mensaje, no en el cuerpo. La propiedad AMQP `correlation_id` **no se fija en ningún caso** (decisión del humano).
- El cuerpo que Webhooks entrega es construido por `webhook-payload` a partir de campos conocidos (`eventId`, `eventType`, `data`, ...): el `traceparent` del sobre nunca se copia. Lo comprueban TEL-I3 (en memoria y e2e): el POST no lleva `traceparent`, `tracestate`, `baggage` ni `x-fp-*`, y cuerpo y firma son idénticos con la telemetría apagada y encendida.

## Consecuencias
- `correlation_id` AMQP queda fuera de F12d2: fijarlo es cumplimiento del contrato v2 §6, no telemetría (entrada en `BACKLOG.md`). Se quitó lo implementado en T2. Con telemetría apagada el mensaje AMQP es idéntico al de `main`; con telemetría la única diferencia son las cabeceras de traza.
- Un evento ingresado sin telemetría no tiene contexto: se publica y entrega igual, sin spans nuevos.
