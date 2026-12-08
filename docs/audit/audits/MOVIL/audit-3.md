# Auditoría MOVIL — #3

- Fecha: 2026-12-07 · Commit auditado: d511270ad9c98ae3e7eeaaef54774ce36cdec27e · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ · Lint de raíz, herramientas 9/9, build y Jest del BFF 184/184, .NET 176/176. |
| Pruebas de seguridad | ✔ · JWT/JWKS 13/13, entradas inválidas, rutas administrativas 404, errores sin detalles y logs redactados. `npm audit --audit-level=high` salió con 0. |
| Checklist de cierre | ✔ · Cuatro checks verdes en el SHA auditado, APK sin firma, humo del contenedor en 8080, REGLA A con diff vacío, Cloud Run con 100 % de tráfico en d511270 y humo remoto 7/7. Se conserva la evidencia de PKCE y arranques en frío de MOVIL #2. |
| Conformidad con el contrato | ✘ · Reproducciones originales de H3 superadas. Búsqueda y estado de vuelo aún pueden emitir estados ausentes del OpenAPI móvil. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H3 | M1 · Conformidad de estados HTTP | `apps/mobile-bff/src/application/gateway-client.ts:67–82`, `apps/mobile-bff/src/domain/errors.ts:99`, `contracts/mobile/mobile-bff-openapi.yaml:68` y `:90` | Con el Gateway simulado activo tras un 200, búsqueda y estado de vuelo emiten 408 y 501 con `INTERNAL_ERROR` cuando reciben esos mismos estados del Gateway. Ninguna de las dos operaciones los declara. |

## Observaciones (no bloquean → BACKLOG)

- `apps/mobile-bff/test/openapi-contract.test.ts:94–114` enumera 15 condiciones para siete rutas. La bitácora del developer indica 16.
- El `503` transitorio del health v2 queda para renumeración en M2.
- El humano aceptó el logo en trazos aproximadamente un 13 % más ancho.
- La alineación de Telemetry queda pospuesta a F12d.

Requiere decisión humana (PLAN §4.4 regla 4)
