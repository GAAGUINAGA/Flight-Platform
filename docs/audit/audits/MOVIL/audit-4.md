# Auditoría MOVIL — #4

- Fecha: 2026-12-07 · Commit auditado: f3fefa3757c9927660d665765bc7a5a4f7d76c8a · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ · Lint de raíz, Jest de herramientas 9/9, build y Jest del BFF 190/190, .NET 176/176. Matriz de 16 condiciones. La prueba exhaustiva detectó la mutación y la suite restaurada pasó 88/88. |
| Pruebas de seguridad | ✔ · JWT/JWKS, entradas inválidas, ausencia de administración, errores sin detalle y logs redactados. `npm audit --audit-level=high` salió con 0. |
| Checklist de cierre | ✔ · REGLA A con diff vacío. PR #3 en borrador con cuatro checks verdes, APK sin firma y humo del contenedor en 8080. Cloud Run con 100 % de tráfico en `f3fefa3`, imagen `d511270` ausente y humo remoto 7/7. Se conserva la evidencia de PKCE y arranque en frío de MOVIL #2. |
| Conformidad con el contrato | ✘ · Con el Gateway activo tras un 200, 408 y 501 se traducen correctamente en ambas rutas. Con el adaptador HTTP real quedan tres incumplimientos de la traducción cerrada de §2.4 y del OpenAPI móvil. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H3.1 | M1 · Traducción de estados del Gateway | `apps/mobile-bff/src/infrastructure/http-gateway.ts:15`, `:16` y `contracts/mobile/mobile-bff-openapi.yaml:152` | Un Gateway HTTP que devuelve 302 con `Location` provoca 503 `GATEWAY_UNAVAILABLE` en búsqueda y estado de vuelo, con `warming: true` en frío. La tabla exige 502 `BAD_GATEWAY` en ambos modos. |
| H3.2 | M1 · Plazo de la respuesta del Gateway | `apps/mobile-bff/src/infrastructure/http-gateway.ts:19` y `contracts/mobile/mobile-bff-openapi.yaml:285` | Si el Gateway envía cabeceras 200 y deja el JSON incompleto hasta agotar el plazo, ambas rutas emiten 200 en frío y activo. Se exige 503 con `warming` en frío o 504 `GATEWAY_TIMEOUT` en activo. El 200 de estado de vuelo omite `flightNumber` y `status`. |
| H3.3 | M1 · Traducción de éxitos inesperados | `apps/mobile-bff/src/application/mobile-service.ts:48`, `apps/mobile-bff/src/application/gateway-client.ts:80` y `contracts/openapi/vuelos-openapi-v2.yaml:454` | Tras un 200, si el Gateway devuelve 201 con JSON o 204 sin cuerpo, búsqueda emite 200. El Gateway solo declara 200 como éxito de búsqueda y §2.4 exige 502 `BAD_GATEWAY` para los 2xx inesperados. |

## Observaciones (no bloquean → BACKLOG)

- El `503` transitorio del health v2 queda para renumeración en M2.
- El humano aceptó el logo en trazos aproximadamente un 13 % más ancho.
- La alineación de Telemetry queda pospuesta a F12d.
- Clon de verificación disponible para borrado en `C:\Proyectos\fp-audit-movil-clean-f3fefa3`. La prueba temporal se retiró y la mutación se revirtió.

Requiere decisión humana (PLAN §4.4 regla 4)
