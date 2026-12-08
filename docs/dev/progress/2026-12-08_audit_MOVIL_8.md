# Sesión audit — MOVIL — 2026-12-08 #8
- Agente: auditor · Inicio: 01:19 (UTC−5) · Commit inicial: `0f0d3d40034fefab4d84de232206a54fd9a69cbf`

## Objetivo de la sesión

Auditar el código de M1 tras el rechazo de MOVIL #7 y verificar H7.1, las regresiones y la evidencia de despliegue de `0f0d3d4`.

## Registro

| Hora | Tarea | Acción | Resultado de la prueba |
|---|---|---|---|
| 01:19 | Alcance y SHA | Revisé los informes MOVIL y la decimocuarta parte de `2026-11-28_dev_M1_1.md` en el commit de entrega. | M1 listo para auditoría de código. H7.1 es el único hallazgo previo que bloqueaba. Aplica el alcance fijado por el humano para MOVIL #8. |
| 01:20 | Clon limpio y REGLA A | `git clone --no-local --no-checkout` y `git checkout --detach 0f0d3d40034fefab4d84de232206a54fd9a69cbf` en `C:\Proyectos\fp-audit-movil-clean-0f0d3d4`. `git diff --exit-code origin/main...0f0d3d4 -- packages platform contracts/openapi package.json package-lock.json` en el checkout principal. | Diff vacío y salida 0. La integración de M1 se comprueba contra el Gateway real a través del BFF desplegado según el diseño §6 y la decisión H7 de MOVIL #1. |
| 01:21 | Cloud Run y Artifact Registry | `gcloud run services describe mobile-bff`, `gcloud run revisions describe mobile-bff-00008-hwb`, `gcloud artifacts docker images list … --include-tags` y `gcloud artifacts docker images describe …@sha256:25670ba88bc21c57ea0c8c7a560716a993773f4ed33a373ebb1cce0e8e10f7dd`. | `mobile-bff-00008-hwb` recibe el 100 % del tráfico. Su digest `sha256:37e08c5cb65f8c76c537242b503840d5ceeb26e7be7b46f1773a321d3868c85c` tiene el tag `0f0d3d4`. El digest de `b297c28` devolvió `Image not found`. |
| 01:21 | H7.1 con el Gateway real | `smoke-remote.ps1` en UIO–GYE y LIM–MAD, y POST del 22 de diciembre para LIM–MAD contra `/api/v2/vuelos/search` del Gateway y `/mobile/v1/flights/search` del BFF. Correlación del POST directo `audit-movil8-timezone-e03`. | Ambos humos 7/7. El Gateway y el BFF devolvieron HTTP 200, una oferta FP500, salida `2026-12-23T01:30:00.000Z` (22 a las 20:30 en Lima). |
| 01:22 | Barrido remoto | Consulté un adulto UIO–GYE de 1 a 10 días por `/mobile/v1/flights/search`, con correlaciones `audit-movil8-sweep-1` a `audit-movil8-sweep-10`. | Diez HTTP 200, dos ofertas por día. Ninguna hora de salida del barrido cruzó de fecha en UTC. El caso real de Lima sí cruza. |
| 01:22 | Revisión H7.1 | Leí el diseño §§2.4 y 3.7, el contrato y el corpus móvil, `mobile-service.ts`, `audit7.test.ts` y el cambio de `audit6.test.ts`. | E03 usa el origen pedido y E05 el de la respuesta. `zoneOf` consulta únicamente claves propias de la tabla. Los cuatro instantes válidos de `audit6.test.ts` corresponden al 10 de enero en UIO y exigen HTTP 200. |
| 01:23 | Regresiones raíz y BFF | `npm ci --ignore-scripts`, `npm run lint`, `npx --no-install jest -c apps/mobile/tools/jest.config.cjs --runInBand`, `npm ci --prefix apps/mobile-bff`, `npm run build --prefix apps/mobile-bff`, `npm test --prefix apps/mobile-bff` y `npm audit --audit-level=high --prefix apps/mobile-bff`. | Salidas 0. Herramientas 9/9, compilación TypeScript sin errores, BFF 545/545 en 17 suites y 18 alertas moderadas en el audit del BFF. |
| 01:23 | Seguridad de M1 | Revisé las suites `jwt-verifier`, `app`, `gateway-client`, `contract` y `openapi-contract` ejecutadas en el BFF. | JWT/JWKS, entrada inválida, lista blanca y ausencia de rutas administrativas, errores sin detalles internos y logs redactados. M1 carece de RPC entrantes y de consultas a recursos de otro usuario. |
| 01:24 | Mutación H7.1 | En el clon limpio, sustituí temporalmente la conversión de fecha por el prefijo del instante y ejecuté `npm test -- --runTestsByPath test/audit7.test.ts test/audit6.test.ts`. Restauré el archivo byte a byte y repetí el comando. | Con mutación fallaron 17 pruebas, entre ellas LIM 20:30 (esperado 200, recibido 502), E05, el barrido y el instante `+14:00` de audit6. Restaurado, 97/97. `git diff --exit-code` salió 0 y `git status --short` quedó vacío. |
| 01:24 | Núcleo .NET y corpus | `dotnet test tests/FlightPlatform.Mobile.Core.Tests -c Release -m:1` desde `apps/mobile`, seguido de `dotnet build-server shutdown`. | 216/216, incluido el corpus móvil. MSBuild y el servidor del compilador se apagaron correctamente. |
| 01:25 | CI en `0f0d3d4` | `gh pr view 3`, `gh pr checks 3` y logs de los jobs `147247059293` y `147246773662`. | PR en borrador contra `main` con el SHA auditado, 4/4 checks aprobados. `apksigner` devolvió `DOES NOT VERIFY` para el APK publicado. El contenedor del BFF respondió en 8080 como `flight`. [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47998242541) |
| 01:26 | Imagen local | Cloné y fijé el SHA en `C:\Proyectos\fp-audit-movil-clean-image-0f0d3d4`. Ejecuté `sh apps/mobile-bff/scripts/image-smoke.sh mobile-bff-audit8-0f0d3d4` desde ese clon. | Salida 0. `/mobile/v1/health` HTTP 200 con `bff=UP` en `PORT=8080`, copia de las reglas, ruta admin ausente y proceso como `flight`. Se retiraron el contenedor y el tag locales del ensayo. |
| 01:26 | H7.1 · E05 con el Gateway real | Consulté `GET …/flights/FP500/status?date=2026-12-22` en el Gateway y en el BFF. Correlación `audit-movil8-timezone-e05`. | Ambos HTTP 200, con `date=2026-12-22`, `departure.iataCode=LIM`, `scheduledAt=2026-12-23T01:30:00.000Z` y `status=SCHEDULED`. |
| 01:36 | Cloud Logging | Consulté `gcloud logging read` para `mobile-bff-00008-hwb`, con `jsonPayload.contractViolation:* OR textPayload:contractViolation`. | Cero coincidencias desde el inicio de la primera secuencia de humos hasta 30 minutos después de la última búsqueda de esa serie. La ventana incluye mis propias comprobaciones. |

La evidencia esperada del humano llegó como marcador vacío en la solicitud. Repetí los humos y el barrido, y comprobé los registros de la revisión desplegada. Para los criterios de PKCE en teléfono y arranque en frío se conserva la evidencia humana registrada en la bitácora de M1. El arranque en frío de Render quedó declarado no aplicable en la decisión H8 recogida en el diseño §6.

Salida propia de los humos, en UTC.

```text
2026-12-08 06:21:43 UTC · UIO–GYE
PASS health                       HTTP 200  2.47 s  {"bff":"UP"}
PASS health?deep=1 (Gateway real)  HTTP 200  1.18 s  {"bff":"UP","gateway":"UP"}
PASS airports                     HTTP 200  0.12 s  19 aeropuertos
PASS config                       HTTP 200  0.11 s  envName=production testPaymentScenarios=False
PASS /me sin token                HTTP 401  0.12 s  code=UNAUTHENTICATED
PASS ruta de administración       HTTP 404  0.11 s
PASS búsqueda 2026-12-22           HTTP 200  2.48 s  totalOffers=2

2026-12-08 06:21:49 UTC · LIM–MAD
PASS health                       HTTP 200  0.12 s  {"bff":"UP"}
PASS health?deep=1 (Gateway real)  HTTP 200  0.16 s  {"bff":"UP","gateway":"UP"}
PASS airports                     HTTP 200  0.13 s  19 aeropuertos
PASS config                       HTTP 200  0.11 s  envName=production testPaymentScenarios=False
PASS /me sin token                HTTP 401  0.10 s  code=UNAUTHENTICATED
PASS ruta de administración       HTTP 404  0.09 s
PASS búsqueda 2026-12-22           HTTP 200  0.60 s  totalOffers=1
```

| Días de antelación UIO–GYE | Fecha solicitada | HTTP | Ofertas | Salidas con fecha UTC distinta |
|---|---|---|---|---|
| 1 | 2026-12-09 | 200 | 2 | 0 |
| 2 | 2026-12-10 | 200 | 2 | 0 |
| 3 | 2026-12-11 | 200 | 2 | 0 |
| 4 | 2026-12-12 | 200 | 2 | 0 |
| 5 | 2026-12-13 | 200 | 2 | 0 |
| 6 | 2026-12-14 | 200 | 2 | 0 |
| 7 | 2026-12-15 | 200 | 2 | 0 |
| 8 | 2026-12-16 | 200 | 2 | 0 |
| 9 | 2026-12-17 | 200 | 2 | 0 |
| 10 | 2026-12-18 | 200 | 2 | 0 |

Cloud Logging, datos del 2026-12-08 en UTC. Proyecto `project-a1d2e3ba-f6ff-469e-854`, recurso `cloud_run_revision`.

| Revisión | Ventana UTC | Resultado |
|---|---|---|
| `mobile-bff-00008-hwb` | `06:04:35.139` a `06:06:07.078` | Primera serie observada en la revisión, 12 búsquedas HTTP 200. |
| `mobile-bff-00008-hwb` | `06:04:35.139` a `06:36:07.078` | Cero coincidencias del filtro `contractViolation`. Consulta a las `06:36:46`. |
| `mobile-bff-00008-hwb` | `06:21:52.641` a `06:26:48.124` | El filtro por correlación de esta auditoría encontró 12 peticiones HTTP 200, incluidas E03, E05 y las diez del barrido. |
| `mobile-bff-00007-j8x` | `03:25:30` a `03:25:50` | Control del filtro `contractViolation`. Recuperó el HTTP 502 `identity:departureDate` de H7.1 a las `03:25:39.075`. |

## ADRs creados

Ninguno.

## Pendientes / bloqueos

Ningún hallazgo bloqueante. Las observaciones para M2 y F12d constan en el informe.

## Cierre

- Commit final auditado: `0f0d3d40034fefab4d84de232206a54fd9a69cbf` · Estado: auditoría emitida · Veredicto: APROBADO · Informe: `docs/audit/audits/MOVIL/audit-8.md`
