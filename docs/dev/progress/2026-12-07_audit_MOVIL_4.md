# Sesión audit — MOVIL — 2026-12-07 #4
- Agente: auditor · Inicio: 19:24 (UTC−05:00) · Commit inicial: f3fefa3757c9927660d665765bc7a5a4f7d76c8a

## Objetivo de la sesión

Verificar el cierre de H3 de MOVIL #3, la paridad con GraphQL y las regresiones de M1 en el SHA indicado por el humano.

## Registro

| Hora | Tarea | Acción | Resultado de la prueba |
|---|---|---|---|
| Inicio | M1 | Revisar MOVIL #3, la décima parte de la bitácora del developer en estado listo para auditoría de código, el diseño §2.4 y el contrato móvil. Clonar y hacer checkout de `f3fefa3` en `C:\Proyectos\fp-audit-movil-clean-f3fefa3`. | H3 era el único hallazgo abierto. Se auditó el SHA completo indicado en estas instrucciones. |
| Sesión | Regresiones | Ejecutar `npm ci --ignore-scripts`, `npm run lint`, `npx --no-install jest -c apps/mobile/tools/jest.config.cjs --runInBand` y, con `--prefix apps/mobile-bff`, `npm ci`, `npm run build`, `npm test` y `npm audit --audit-level=high`. | Node 20.20.2. Todos los comandos requeridos salieron con 0. Herramientas 9/9, BFF 190/190 en 11 suites y TypeScript sin errores. Audit del BFF registró 18 moderadas y cero altas o críticas. Una invocación adicional de lint con `--prefix` devolvió `Missing script: "lint"`. El workflow usa el lint de raíz, cuya configuración incluye el BFF. |
| Sesión | App | Desde `apps/mobile`, ejecutar `dotnet test tests/FlightPlatform.Mobile.Core.Tests -c Release -m:1` y `dotnet build-server shutdown`. | 176/176. Se cerraron los servidores de compilación. |
| Sesión | H3 · Matriz | Contar `CONDITIONS` y revisar la prueba exhaustiva desde `apps/mobile-bff/test/openapi-contract.test.ts:183`. | 16 condiciones, con entradas independientes para plazo y conexión. La prueba recorre 100–599 con el doble del puerto, en frío y activo, para búsqueda, estado y health profundo. Valida declaración, esquema y redacción de los errores de búsqueda y estado. |
| Sesión | H3 · Mutación | Excluir temporalmente el 501 de la rama que devuelve `badGateway()` en `apps/mobile-bff/src/domain/errors.ts:115`. Ejecutar `npm test --prefix apps/mobile-bff -- --runTestsByPath test/openapi-contract.test.ts -t EXHAUSTIVA`. | Salida 1 en `:194`, con búsqueda en frío, `gateway: 501, emitted: 501, declared: false`. Restauración byte a byte, `git diff --exit-code` con salida 0 y prueba completa del contrato restaurado 88/88. |
| Sesión | H3 · Reproducción | Usar Supertest y el `HttpGateway` de producción contra un servidor HTTP efímero en `127.0.0.1`. Enviar POST de búsqueda UIO–GYE para 2027-01-10 con un adulto y GET de estado de GA101 para la misma fecha. En cada secuencia activa confirmar primero un 200. | Con 408 ambas rutas dieron 504 `GATEWAY_TIMEOUT`; con 501, 502 `BAD_GATEWAY`. En frío, el 408 dio 503 con `warming: true` y el 501 dio 502. |
| Sesión | H3 · Adaptador | Con el mismo servidor, responder 302 con `Location: /never-follow`, 201 con JSON, 204 sin cuerpo o transmitir cabeceras 200 y el primer carácter `{` del JSON sin terminar la respuesta. Plazo configurado: 300 ms. Para cada caso frío, avanzar el reloj de la prueba 700 000 ms sin éxito antes de llamar. | El 302 dio 503 en ambas rutas, con `warming: true` en frío. Búsqueda devolvió 200 en activo con 201 y 204; estado dio 502. Al agotar el plazo durante el cuerpo, búsqueda dio 200 con `totalOffers: 0` y `offers: []`, y estado dio 200 con `departure: {}` y `arrival: {}` en ambos modos. Ninguna de esas respuestas incluyó el detalle sintético del Gateway. |
| Sesión | H3 · HTTP propio | Inyectar una excepción en el limitador en las siete operaciones. Enviar OPTIONS, DELETE, PATCH y HEAD al path de búsqueda, además de un POST con charset o encoding no admitidos y un GET con correlación y traza inválidas. | Las siete excepciones devolvieron 500 `INTERNAL_ERROR` sin detalle. Los métodos sin operación devolvieron 404. Charset y encoding dieron 400 `MALFORMED_REQUEST`. Las cabeceras de correlación y traza inválidas dieron 200 con un ID nuevo y sin reflejar la traza. Se cerró el servidor HTTP de prueba y se retiró el archivo temporal `apps/mobile-bff/test/movil-audit4.test.ts` del clon. |
| Sesión | H5 y seguridad | Repetir `error-catalog-parity.test.ts`, `jwt-verifier.test.ts` y `app.test.ts`. | 54/54. `GATEWAY_TIMEOUT` y `BAD_GATEWAY` constan como diferencias intencionales. La prueba fija que GraphQL conserva el 501. Se verificaron token, entradas inválidas, ausencia de rutas administrativas, redacción y logs. M1 carece de operaciones que acepten identificadores de recursos ajenos. |
| Sesión | CI y REGLA A | Ejecutar `gh pr view 3`, `gh pr checks 3`, consultar logs y ejecutar `git diff --exit-code origin/main...f3fefa3 -- packages platform contracts/openapi package.json package-lock.json`. | PR #3 en borrador con el SHA auditado y cuatro checks verdes. El contenedor respondió en `/mobile/v1/health` con PORT=8080 y usuario `flight`. `apksigner` emitió `DOES NOT VERIFY` y se publicó el APK sin firma. Diff vacío. [PR #3](https://github.com/GAAGUINAGA/Flight-Platform/pull/3) · [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47944205266) · [Gateway CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47944205281) |
| Sesión | Cloud Run | Consultar servicio, revisión y repositorio de imágenes con `gcloud`. Ejecutar `smoke-remote.ps1` contra la URL activa en un PowerShell independiente. | Revisión `mobile-bff-00004-cbc` lista y activa con 100 % del tráfico. Digest `sha256:448d40b5718650435a11a33441110edadb700819c87e3e690f98b33e855fbaa0`, único en el registro, con tag `f3fefa3`. El digest de `d511270` devolvió `Image not found`. Humo 7/7, salida 0. |

Salida de `smoke-remote.ps1 -BffUrl https://mobile-bff-gtl24uc77a-ue.a.run.app`.

```text
Humo remoto del BFF movil (UTC 2026-12-08 00:29:14)
PASS  health                                       HTTP 200    0.32 s  {"bff":"UP"}
PASS  health?deep=1 (Gateway real)                 HTTP 200    0.48 s  {"bff":"UP","gateway":"UP"}
PASS  airports                                     HTTP 200    0.13 s  19 aeropuertos
PASS  config                                       HTTP 200     0.1 s  envName=production testPaymentScenarios=False
PASS  /me sin token = 401                          HTTP 401     0.1 s  code=UNAUTHENTICATED
PASS  ruta de administracion = 404                 HTTP 404    0.17 s
PASS  busqueda UIO-GYE 2026-12-22                  HTTP 200    0.75 s  totalOffers=2
RESULTADO: OK (todas las comprobaciones pasaron)
```

## ADRs creados

Ninguno.

## Pendientes / bloqueos

Tres incumplimientos de H3. Se mantiene la decisión humana prevista por PLAN §4.4 regla 4. Se usó la integración remota de solo lectura de M1 aprobada en H7 de MOVIL #1. El clon quedó sin cambios según `git status --porcelain`.

## Cierre

- Commit final auditado: f3fefa3757c9927660d665765bc7a5a4f7d76c8a · Estado: auditoría emitida · Veredicto: RECHAZADO · Informe: `docs/audit/audits/MOVIL/audit-4.md`
