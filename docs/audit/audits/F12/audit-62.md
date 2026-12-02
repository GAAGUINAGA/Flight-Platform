# Auditoría F12 — #62
- Fecha: 2026-12-02 · Commit auditado: e9fc0f4e921ac47de3d4e0387e62df8ecbbb5d4f · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ · Registros 22/22 y normalizador 36/36. Los casos sintéticos de H3 reprodujeron cuatro divergencias de TEL-I4. |
| Pruebas de seguridad | ✔ · Redacción verificada en la prueba de contrato de registros y ausencia de cabeceras de traza en la corrida con telemetría activa. |
| Checklist de cierre | ✘ · TEL-I4 incumplido por H3. |
| Conformidad con el contrato | ✔ · Los registros de operación de los diez procesos cumplen los siete campos de v2 §6 regla 4. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H3a | T19 · TEL-I4 (R-O2) | `scripts/local-platform/response-normalize.cjs:107` | En ambos listados paginados, el comparador iguala `Terminal 1` y `Terminal 2` en `items[].message`, fuera de `alerts[].message`. |
| H3b | T19 · TEL-I4 (X-2) | `scripts/local-platform/response-normalize.cjs:218` y `:220` | La exclusión del POST de `b1` se valida en ambos modos con un GET de `b1` cuyo único boleto `ISSUED` pertenece a `b2`. |
| H3c | T19 · TEL-I4 (R-B3) | `scripts/local-platform/response-normalize.cjs:13` y `:65` | El comparador iguala los valores inválidos `2026-12-01T12:00:00Z.invalid` y `2026-12-01T13:00:00Z.invalid` al enmascarar sus prefijos. |
| H3d | T19 · TEL-I4 (R-B6) | `scripts/local-platform/response-normalize.cjs:37`, `:62` y `:95` | En `GET /api/v2/vuelos/operaciones/vuelos`, iguala `items[].flightNumber` de `[FP1234, FP1234]` y `[FP1234, FP5678]`. La excepción documentada corresponde al POST v2 de reservas. |

## Observaciones (no bloquean → BACKLOG)

- Verificación dirigida de F12d1. H1 y H2 de audit-61 quedaron resueltos. El control negativo del ESB omitió `timestamp` en memoria, falló identificando `esb` y `timestamp` y volvió a 22/22 al retirar la alteración.
- Las corridas locales dieron paridad en los tres grupos. Baseline con 735/735, 485/485 y 728/728 respuestas. Telemetría activa con 735/735, 485/485 y 730/730. Los controles negativos devolvieron «PARIDAD ROTA» para `x-parity-negative-control` y `cuerpo.parityNegativeControl`.
- En `fp-audit`, Prisma, lint, audit y audit:policy dieron exit 0. Jest registró 214 pruebas de paquetes aprobadas (12 omitidas), 95/95 de scripts y 3/3 de registros RPC de Operations. El build raíz inicial falló con TS2307 en `packages/format/src/airports.ts:2` porque npm ejecutó `format` antes de `shared`. El build raíz terminó con exit 0 en la corrida con `shared` compilado previamente.
- Los once workflows del PR #1 pasaron en el SHA auditado. El diff en `infra`, `contracts`, `.github` y `scripts/audit-policy.cjs` está vacío. [Checks del PR #1](https://github.com/GAAGUINAGA/Flight-Platform/pull/1/checks)
- El humano aportó registros de siete procesos con los siete campos y corridas del comparador con paridad y controles negativos correctos sobre T21d. Los casos sintéticos de esta auditoría ejercitan situaciones distintas de esas corridas.

Requiere decisión humana (PLAN §4.4 regla 4)
