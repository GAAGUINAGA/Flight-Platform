# ADR-F12d2-03 — Camino directo gRPC de eventos (T5)

- Estado: aceptado (F12d2, T5)
- Fecha: 2026-12-03

## Contexto
Además del bus, Webhooks recibe eventos por gRPC (`publish`) cuando un emisor no tiene `ESB_URL`. Revisado: en local (`scripts/local-platform/up.ps1`) inventory, reservation y operations reciben `ESB_URL`, y en producción los workflows `deploy-inventory`, `deploy-operations` y `deploy-reservation` también. El camino directo es hoy solo un respaldo y ningún entorno lo usa.

## Decisión
- Aun así se cubre: `publish` guarda `currentTraceCarrier()` en la misma columna `trace_context` (ADR-F12d2-02); el contexto activo es el span SERVER gRPC de la llamada, y `deliver` cuelga de él.
- No se crea un camino de código propio: el mismo `recordEvent` sirve a ambos orígenes.

## Consecuencias
- Qué camino usa cada entorno: local y producción, el bus (outbox → RabbitMQ); el gRPC directo, ninguno (respaldo).
- Sin telemetría, la columna queda NULL en ambos caminos.
