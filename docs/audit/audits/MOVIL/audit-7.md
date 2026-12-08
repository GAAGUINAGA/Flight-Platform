# Auditoría MOVIL — #7
- Fecha: 2026-12-07 · Commit auditado: b297c286bea7fefe9ae6c01daa0ba5c032e79fa3 · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ · Lint raíz, Jest de herramientas 9/9, build BFF, Jest BFF 521/521, xUnit 216/216 y reproducción independiente 8/8. Las mutaciones de cierre, fecha e importe hicieron fallar las pruebas previstas. |
| Pruebas de seguridad | ✔ · JWT/JWKS, entrada inválida, ausencia de rutas administrativas, lista blanca de equipaje, errores genéricos, logs redactados y auditoría de dependencias al umbral alto. |
| Checklist de cierre | ✔ · REGLA A con diff vacío, CI 4/4, APK sin firma e imagen en 8080. Cloud Run sirve `b297c28` con el 100 % del tráfico y el digest de `67169a7` está ausente. Los humos UIO–GYE y GYE–UIO pasaron 7/7 cada uno. Se conserva la evidencia previa de PKCE y arranque en frío. |
| Conformidad con el contrato | ✘ · El Gateway real devuelve una oferta válida para la fecha local de E03 y el BFF la rechaza al comparar la fecha UTC (H7.1). |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H7.1 | M1 · E03 · H6.3 · Identidad de la fecha | `apps/mobile-bff/src/application/mobile-service.ts:25`, `:41` · POST de búsqueda LIM–MAD para `2026-12-22` | **(d) Funcionamiento.** El Gateway real devuelve HTTP 200 con la oferta FP500, cuya salida `2026-12-23T01:30:00.000Z` es el 22 a las 20:30 en Lima. El BFF devuelve HTTP 502 `BAD_GATEWAY` y registra `identity:departureDate`. La app pierde la oferta válida. |

## Observaciones (no bloquean → BACKLOG)

- Riesgo asumido por decisión humana para M2. El Gateway es propio y su contrato v2 está auditado. Un caso semánticamente absurdo que cumple la forma de v2 y solo produce el Gateway simulado queda como observación. El BFF debe garantizar la forma cerrada, tipos y formatos compatibles con .NET, identidad y validación de salida. Seguridad, autenticación y PII siempre bloquean. H7.1 se reprodujo con el Gateway real.
- M2 · En el ensayo directo de `guardOutput`, el reemplazo 502 salió con cero llamadas al validador (`apps/mobile-bff/src/infrastructure/app.ts:38–44`). El 400 por JSON mal formado y el 502 de la ruta `send` sí se validaron.
- M2 · Renumeración del 503 transitorio del health v2.
- Logo en trazos aproximadamente un 13 % más ancho, aceptado por el humano.
- Alineación de Telemetry pospuesta a F12d.
- Compresión · Queda sin medir el consumo previo a la cancelación.

Requiere decisión humana (PLAN §4.4 regla 4)
