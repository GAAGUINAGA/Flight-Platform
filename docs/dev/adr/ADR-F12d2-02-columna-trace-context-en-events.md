# ADR-F12d2-02 — Columna `webhooks.events.trace_context`

- Estado: aceptado (F12d2, T4)
- Fecha: 2026-12-03

## Contexto
La entrega ocurre en otro tick, tiempo después del consumo. Para que `deliver` cuelgue de la misma traza hay que recordar el contexto entre el consumo y la entrega.

## Decisión
- Columna `trace_context VARCHAR(128) NULL` (Prisma `Event.traceContext`), migración aditiva `20261203000000_events_trace_context`: solo `ALTER TABLE ... ADD COLUMN`, sin default ni reescritura de la tabla.
- Se guarda el `traceparent` (55 caracteres) del span **CONSUMER** (`process`), no el del PRODUCER: `deliver` es hijo de `process`, y así cada etapa cuelga de la anterior. El `tracestate` no se guarda porque el propagador interno no lo usa.
- Sin telemetría la columna queda NULL. `listEvents` usa `omit` para no exponerla; la lectura (`traceContexts`) tolera fallos y devuelve un mapa vacío (la entrega nunca falla por la telemetría).

## Consecuencias
- Despliegue: aplicar la migración antes que el código nuevo (el código viejo ignora la columna; el nuevo la escribe solo con telemetría).
