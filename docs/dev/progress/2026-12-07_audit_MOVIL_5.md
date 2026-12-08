# Sesión audit — MOVIL — 2026-12-07 #5
- Agente: auditor · Inicio: 20:03 (UTC−05:00) · Commit inicial: e3d93165f4f7f272f10d109e90177f690b4d6ccb

## Objetivo de la sesión

Verificar el cierre de H3.1, H3.2 y H3.3 y las regresiones de M1 dentro del alcance fijado por el humano.

## Registro

| Hora | Tarea | Acción | Resultado de la prueba |
|------|-------|--------|------------------------|
| 20:03 | M1 | Abrir bitácora, confirmar el estado listo para auditoría y la undécima parte de la bitácora del developer, revisar MOVIL #4 y hacer checkout de `e3d9316` en el clon limpio `C:\Proyectos\fp-audit-movil-clean-e3d9316`. | HEAD completo confirmado. Se aplicó el alcance MOVIL #5 y la integración de solo lectura con el Gateway real vía BFF desplegado, según el criterio M1 del diseño. |
| 20:04 | REGLA A | `git diff --exit-code origin/main...e3d9316 -- packages platform contracts/openapi package.json package-lock.json`. | Salida 0 sin diff. Cotejo con v2: búsqueda declara 200 y estado de vuelo declara 200 y 404. |
| Sesión | Regresiones raíz | `npm ci --ignore-scripts`, `npm run lint` y `npx --no-install jest -c apps/mobile/tools/jest.config.cjs --runInBand`. | Salida 0. Lint y verificaciones de layout, SQL y entorno de despliegue correctas. Jest de herramientas 9/9, con Node 20.20.2. |
| Sesión | Regresiones BFF y seguridad | En `apps/mobile-bff`: `npm ci`, `npm run build`, `npm test -- --testPathIgnorePatterns=movil-audit5.test.ts` y `npm audit --audit-level=high`. | Salida 0 en todos. 297/297 en 12 suites, incluidas 107 del adaptador real. Se verificaron JWT/JWKS, input inválido, ausencia de rutas admin, errores sin detalle y logs redactados. M1 carece de RPC con llave interna y de operaciones sobre recursos de otro usuario. Audit reportó 18 moderadas de herramientas de desarrollo. |
| Sesión | H3.1–H3.3 · Cobertura | Revisar `test/http-gateway-real.test.ts`: Nest y Supertest llaman al `HttpGateway` real con `fetch` y servidor HTTP efímero. | Cubre ambas rutas y ambos modos, cuerpo retenido y cortado, protocolo roto, respuesta grande, tipo JSON, campos superiores, 3xx, 2xx inesperados y 404 de estado. Comprueba estado, código, contrato y redacción. La suite usa 400 ms y 1 KiB configurable. |
| Sesión | H3.1–H3.3 · Reproducción independiente | En el clon, `npm test -- --runTestsByPath test/movil-audit5.test.ts` con un servidor efímero, plazo de 300 ms y tope de producción. Para calentar, llamar primero al mismo endpoint con un 200 válido. | 28/35. En ambas rutas, frío y activo, 302 → 502 y cero solicitudes a `/never-follow`; JSON retenido tras enviar `{` → 503 con `warming: true` en frío y 504 en activo; 201/204 → 502. Cuerpo superior a 5 MiB → 502. Un 103 previo al 200 se absorbió y el cuerpo a goteo agotó el plazo como se esperaba. |
| Sesión | H4.1–H4.4 · Evidencia | Misma prueba independiente contra `e3d9316`. | 101 con `Connection: close` y sin cambio de protocolo → 503 en 4/4 casos (fetch de Node 20 confirmó `UND_ERR_SOCKET`, `other side closed`). E03 con un itinerario vacío → 200. E05 con `delayMinutes` de tipo string → 200. E03 con 429 y `Retry-After: 2147483648` → 429 con ese entero en el JSON, fuera del rango de `ErrorBody.RetryAfterSeconds`. |
| Sesión | H3.1 · Mutación | Cambiar temporalmente `redirect: 'manual'` a `redirect: 'error'` y ejecutar `npm test -- --runTestsByPath test/http-gateway-real.test.ts -t '3xx con Location'`. | Fallaron los 8 casos de 302/308: 503 `GATEWAY_UNAVAILABLE` en vez de 502 `BAD_GATEWAY`. Restauración byte a byte, retiro del fixture temporal, `git diff --exit-code` con salida 0 y prueba restaurada 8/8. |
| Sesión | App | Desde `apps/mobile`: `dotnet test tests/FlightPlatform.Mobile.Core.Tests -c Release -m:1` y `dotnet build-server shutdown`. | 176/176. Servidores de compilación apagados. |
| Sesión | CI | `gh pr view 3`, `gh pr checks 3` y logs de ejecución. | PR en borrador con base main y head `e3d9316`. Cuatro checks verdes. El BFF respondió con PORT=8080 y usuario `flight`. `apksigner` registró `DOES NOT VERIFY` para el APK sin firma. [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47956098178) · [Gateway CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47956098350) |
| Sesión | Cloud Run | Consultar servicio y revisión, listar imágenes y buscar el digest previo. Ejecutar el smoke remoto indicado. | `mobile-bff-00005-66r` lista y activa con 100 % del tráfico; digest `sha256:65950719b7f064d6503d9b2383d4cf52ebfb36f1a8ee5badfb410f6b6d1e8554` con tag `e3d9316`. El digest anterior de `f3fefa3` devolvió `Image not found`. Smoke 7/7. |

Salida de `smoke-remote.ps1 -BffUrl https://mobile-bff-gtl24uc77a-ue.a.run.app`.

```text
Humo remoto del BFF movil (UTC 2026-12-08 01:09:35)
PASS  health                                       HTTP 200    0.53 s  {"bff":"UP"}
PASS  health?deep=1 (Gateway real)                 HTTP 200     0.5 s  {"bff":"UP","gateway":"UP"}
PASS  airports                                     HTTP 200    0.12 s  19 aeropuertos
PASS  config                                       HTTP 200    0.11 s  envName=production testPaymentScenarios=False
PASS  /me sin token = 401                          HTTP 401    0.13 s  code=UNAUTHENTICATED
PASS  ruta de administracion = 404                 HTTP 404     0.1 s
PASS  busqueda UIO-GYE 2026-12-22                  HTTP 200    1.02 s  totalOffers=2
RESULTADO: OK (todas las comprobaciones pasaron)
```

## ADRs creados

Ninguno.

## Pendientes / bloqueos

Cuatro hallazgos bloqueantes. Aplica la decisión humana de PLAN §4.4 regla 4. El clon de verificación queda en `C:\Proyectos\fp-audit-movil-clean-e3d9316` con `git status --short` vacío.

## Cierre

- Commit final: e3d93165f4f7f272f10d109e90177f690b4d6ccb · Estado: auditoría emitida · Veredicto: RECHAZADO · Informe: `docs/audit/audits/MOVIL/audit-5.md`.
