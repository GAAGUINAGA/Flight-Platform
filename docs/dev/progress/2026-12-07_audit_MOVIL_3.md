# Sesión audit — MOVIL — 2026-12-07 #3
- Agente: auditor · Inicio: 18:06 (UTC−05:00) · Commit inicial: d511270ad9c98ae3e7eeaaef54774ce36cdec27e

## Objetivo de la sesión

Auditar el código de M1 en d511270, reproducir H3 de MOVIL #2 y verificar las regresiones, CI y despliegue.

## Registro

| Hora (UTC−05:00) | Tarea | Acción | Resultado de la prueba |
|------|-------|--------|------------------------|
| 18:06 | M1 | Revisar MOVIL #1, MOVIL #2 y la novena parte de la bitácora del developer. Clonar el repositorio y hacer checkout de d511270. | Dos rechazos anteriores. H3 era el único hallazgo abierto. Se usó el SHA indicado para MOVIL #3. |
| Sesión | Raíz y BFF | En el clon limpio, `npm ci --ignore-scripts`, `npm run lint`, `npx --no-install jest -c apps/mobile/tools/jest.config.cjs --runInBand`, y para `--prefix apps/mobile-bff`, `npm ci`, `npm run build`, `npm test` y `npm audit --audit-level=high`. | Node 20.20.2. Todas las salidas fueron 0. Herramientas 9/9 y BFF 184/184 en 11 suites. TypeScript compiló sin errores. Audit del BFF registró 18 vulnerabilidades moderadas. |
| Sesión | App | Desde `apps/mobile`, `dotnet test tests/FlightPlatform.Mobile.Core.Tests -c Release -m:1` y `dotnet build-server shutdown`. | SDK 10.0.203. 176 superadas, 0 fallos, 0 omitidas. Los servidores de compilación se cerraron. |
| Sesión | H3 | Repetir peticiones GET con los ETag capturados del `app.ts` de 5a0a733, con comodín y con `If-Modified-Since`. Enviar 308 bytes JSON con el límite configurado en 64. | Las cinco repeticiones con ETag produjeron 304 en 5a0a733. En d511270 los cinco GET respondieron 200 sin ETag para todas las variantes. El cuerpo grande también produjo 200 en los cinco GET, incluidos health, config, airports y me. |
| Sesión | H3 | Con el mismo BFF, responder primero 200 desde el doble del Gateway y luego 502 o 504 en búsqueda y estado de vuelo. | Ambos estados aparecen en las dos operaciones. Ajv validó los cuatro cuerpos reales y los cuatro ejemplos. Código `PROVIDER_UNAVAILABLE`, reintentable. |
| Sesión | H3 | Ejecutar `npm test --prefix apps/mobile-bff -- test/openapi-contract.test.ts -t 'H3: matriz'` con solo `app.ts` de 5a0a733. Luego cambiar temporalmente el nombre de una condición en `NOT_APPLICABLE` y ejecutar con `-t 'solo nombra condiciones'`. | Contra el código anterior, salida 1 y 11 fallos: cinco GET condicionales, cuatro GET con cuerpo grande y dos pruebas directas. Con la entrada inválida, salida 1. Restaurada la entrada, salida 0. Las exclusiones corresponden a autenticación en rutas públicas, JSON en GET o fallos en rutas sin Gateway. |
| Sesión | H3 | Ampliar temporalmente el harness y Supertest de `openapi-contract.test.ts`. Inyectar una excepción en el limitador, probar OPTIONS y DELETE, cabeceras inválidas y agotar la señal real de plazo del adaptador HTTP con una espera simulada. | Excepción local: 500 `INTERNAL_ERROR` con esquema válido y sin detalle interno en 7/7 operaciones. OPTIONS y DELETE: 404 `NOT_FOUND` en métodos sin operación. Charset y encoding no admitidos: 400 `MALFORMED_REQUEST`. Correlación y traza inválidas: 200 con ID nuevo y sin devolver la traza. Plazo del adaptador agotado: 503 `GATEWAY_UNAVAILABLE` para búsqueda y estado en frío y activo, con `warming: true` en frío. Health: 200 `WARMING`. |
| Sesión | H3 | En ese harness, hacer que el doble del Gateway devuelva 200 seguido de 408 o 501 sin cuerpo. Repetir en POST de búsqueda y GET de estado. | Las dos operaciones devuelven HTTP 408 y 501 con `INTERNAL_ERROR`. El OpenAPI carece de las cuatro respuestas. Se observó con el doble local. Los archivos de prueba y `app.ts` se restauraron. `git diff --exit-code` salió con 0 y `git status --porcelain` quedó vacío en el clon. |
| Sesión | Seguridad | Ejecutar las suites publicadas del BFF. Revisar JWT/JWKS, entradas inválidas, ausencia de rutas de administración, manejo de errores y logs. | JWT/JWKS 13/13 dentro de 184/184. Las rutas de M1 no aceptan identificadores de recursos ajenos ni ofrecen operaciones administrativas. La integración aplicable es el humo del BFF contra el Gateway de Render, según la decisión de H7 de MOVIL #1. |
| Sesión | CI y REGLA A | `gh pr view 3`, `gh pr checks 3`, logs de Mobile CI y `git diff --exit-code origin/main...d511270 -- packages platform contracts/openapi package.json package-lock.json`. | PR #3 en borrador con d511270 y cuatro checks verdes. La imagen pasó humo con PORT=8080 y usuario `flight`. El APK devolvió `DOES NOT VERIFY` y se publicó como `GabatAIR-unsigned-apk`. Diff vacío. [PR #3](https://github.com/GAAGUINAGA/Flight-Platform/pull/3) · [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47937401853) · [Gateway CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47937401567) |
| Sesión | Cloud Run | Consultar servicio, revisión y versiones de imagen con `gcloud` y ejecutar `smoke-remote.ps1` contra la URL del servicio. | `mobile-bff-00003-9zk` lista con 100 % del tráfico. Digest activo `sha256:0e759ff8dbfc5d34aa3d1c15b27b5331091fc61aee50a4221e2326814cc91e4b`, único en el registro y etiquetado `d511270`. El digest anterior `sha256:d01dc1cdd25b9e2a157fe6fb8474624bd24fb00b4cc31050a38a4de6c7f6e263` devolvió `Image not found`, salida 1. Humo 7/7, salida 0. |

Salida completa de `smoke-remote.ps1` contra la revisión activa de d511270.

```text
Humo remoto del BFF movil (UTC 2026-12-07 23:10:29)
PASS  health                                       HTTP 200    0.46 s  {"bff":"UP"}
PASS  health?deep=1 (Gateway real)                 HTTP 200    0.46 s  {"bff":"UP","gateway":"UP"}
PASS  airports                                     HTTP 200     0.1 s  19 aeropuertos
PASS  config                                       HTTP 200     0.1 s  envName=production testPaymentScenarios=False
PASS  /me sin token = 401                          HTTP 401    0.15 s  code=UNAUTHENTICATED
PASS  ruta de administracion = 404                 HTTP 404    0.09 s
PASS  busqueda UIO-GYE 2026-12-21                  HTTP 200    0.97 s  totalOffers=2
RESULTADO: OK (todas las comprobaciones pasaron)
```

## ADRs creados

Ninguno.

## Pendientes / bloqueos

H3 sigue abierto por los estados adicionales. Se requiere decisión humana por el tercer rechazo consecutivo.

## Cierre

- Commit final auditado: d511270 · Estado: auditoría emitida · Veredicto: RECHAZADO · Informe: `docs/audit/audits/MOVIL/audit-3.md`
