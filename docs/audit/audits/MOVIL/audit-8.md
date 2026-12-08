# Auditoría MOVIL — #8
- Fecha: 2026-12-08 · Commit auditado: `0f0d3d40034fefab4d84de232206a54fd9a69cbf` · Veredicto: APROBADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ · Lint raíz, Jest de herramientas 9/9, build del BFF, Jest BFF 545/545 y .NET 216/216. La mutación del prefijo hizo fallar 17 pruebas. Tras restaurar el archivo, las dos suites pasaron 97/97. |
| Pruebas de seguridad | ✔ · JWT/JWKS, entrada inválida, ausencia de rutas administrativas, lista blanca del Gateway, errores sin detalles internos y logs redactados. `npm audit --audit-level=high` salió 0. |
| Checklist de cierre | ✔ · REGLA A con diff vacío, CI 4/4, APK sin firma y humo de la imagen en 8080. Se conserva la evidencia humana de PKCE y arranque en frío. `mobile-bff-00008-hwb` sirve `0f0d3d4` con el 100 % del tráfico y el digest de `b297c28` está ausente. |
| Conformidad con el contrato | ✔ · H7.1 cerrado bajo el criterio (d), funcionamiento de la app. El Gateway real y el BFF servido en Cloud Run devolvieron HTTP 200 para la búsqueda y el estado de FP500 del 22 de diciembre en Lima, con salida `2026-12-23T01:30:00.000Z`. Pasaron los dos humos y el barrido UIO–GYE de 1 a 10 días. Cloud Logging devolvió cero `contractViolation` hasta 30 minutos después de la primera serie de búsquedas de la revisión. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|

## Observaciones (no bloquean → BACKLOG)

- O8.1 · M2 · El health v2 puede emitir un HTTP 503 transitorio, según MOVIL #7.
- O8.2 · M2 · El reemplazo HTTP 502 de `guardOutput` sale sin pasar por el validador (`apps/mobile-bff/src/infrastructure/app.ts:38`).
- O8.3 · M2 · Queda sin medir el consumo de la descompresión previo a la cancelación.
- O8.4 · El logo en trazos es aproximadamente un 13 % más ancho. El humano aceptó la diferencia.
- O8.5 · La alineación de Telemetry quedó pospuesta a F12d.
- M2 · Se mantiene el riesgo asumido para respuestas semánticamente absurdas que cumplen la forma de v2 y solo produce el Gateway simulado. Los hallazgos de seguridad siempre bloquean.
