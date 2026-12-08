# Sesión audit — MOVIL — 2026-12-07 #6
- Agente: auditor · Inicio: 21:06 · Commit inicial: 67169a7cc1f86aa497598f8149b25aa42041aeae

## Objetivo de la sesión

Verificar el código de M1 tras MOVIL #5, aplicar los criterios de bloqueo fijados por el humano y comprobar la revisión desplegada con el Gateway real.

## Registro

| Hora (COT) | Tarea | Acción | Resultado de la prueba |
|---|---|---|---|
| Inicio | Alcance y SHA | Confirmé el estado listo para auditoría de la bitácora M1, su duodécima parte, los informes previos y el SHA indicado. Ejecuté `git clone --no-local --no-checkout` y `git checkout --detach 67169a7cc1f86aa497598f8149b25aa42041aeae`. | MOVIL #6 en `C:\Proyectos\fp-audit-movil-clean-67169a7`. Prevalece el alcance específico de M1 en las notas. Se aplicó la integración con el Gateway real por el BFF desplegado según M1 §6 (decisión H7). |
| Sesión | REGLA A | `git diff --exit-code origin/main...67169a7 -- packages platform contracts/openapi package.json package-lock.json`. | Salida 0 y diff vacío. V2 consultado en solo lectura. |
| Sesión | Regresiones raíz | `npm ci --ignore-scripts`, `npm run lint`, `npx --no-install jest -c apps/mobile/tools/jest.config.cjs --runInBand`. | Salidas 0 con Node 20.20.2. Jest 9/9. Pasaron las verificaciones de layout, SQL y entorno de despliegue. |
| Sesión | Regresiones BFF y seguridad | En `apps/mobile-bff`, `npm ci`, `npm run build`, `npm test`, `npm audit --audit-level=high` y `npm ls ajv ajv-formats --omit=dev --depth=0`. | Salidas 0, Jest 407/407 en 13 suites y 18 alertas moderadas de desarrollo. Ajv 8.20.0 y ajv-formats 3.0.1 figuran como dependencias de producción. JWT/JWKS, entrada inválida, rutas administrativas ausentes, errores genéricos y logs redactados según las pruebas existentes. Llave RPC y recursos ajenos no aplican a M1. La prueba independiente de lista blanca falló (H6.1). |
| Sesión | H4.1 a H4.4 | Repetí la reproducción con `node:http` efímero y `HttpGateway` real en ambas rutas y ambos modos. | 44/44. HTTP 101 con cierre, cierre sin respuesta, 302 sin seguir Location, 201/204 y cuerpo de más de 5 MiB dieron 502. El 103 seguido de 200 conservó el 200. JSON retenido o a goteo dio 503 con warming en frío y 504 en activo. Itinerario vacío y retraso de tipo cadena dieron 502. 429 con 2147483648 devolvió 3600. |
| Sesión | Mutaciones controladas | Omití la comprobación en `reply()` y ejecuté `npm test -- --runTestsByPath test/contract-validation.test.ts -t 'mutaciones sistem'`. Luego añadí `UND_ERR_SOCKET` a la lista de conexión y ejecuté `npm test -- --runTestsByPath test/http-gateway-real.test.ts -t '101'`. | Fallaron 2/2 por 200 con cuerpo inválido y 4/4 porque el 101 pasó a 503. Los dos archivos se restauraron byte a byte. La repetición pasó 6/6 y `git diff --exit-code` devolvió 0. |
| Sesión | Contrato de salida | Revisé el generador, los validadores, la matriz 100–599, los 600 cuerpos con semilla por ruta y los ejemplos. Instrumenté el validador para observar un POST de búsqueda con JSON truncado. | El módulo generado coincidió con el YAML. La propiedad comprueba la forma de la salida y el código del 502. El POST temprano dio 400 `MALFORMED_REQUEST` con cero llamadas al validador. |
| Sesión | Reproducciones adicionales | Usé los mismos servidores efímeros. Simulé campos internos y valores de tipo incorrecto en equipaje, fecha con separador `t`, estado para otro vuelo y fecha, importe no decimal y un 429 con `Retry-After: Mon, 42`. | E03 expuso `paymentReference`, aceptó `carryOnIncluded: "abc"` y `grandTotal.total: "abc"`. E05 dio 200 con la fecha con `t` y con los datos de otro vuelo. El 429 inválido se emitió con 3600 tanto en el cuerpo como en la cabecera. |
| Sesión | App | Desde `apps/mobile`, `dotnet test tests/FlightPlatform.Mobile.Core.Tests -c Release -m:1`. Comprobaciones temporales con `BffClient.Json` sobre ambos cuerpos HTTP 200 reproducidos y los ejemplos publicados. | 192/192 en la suite oficial, incluidos 16 casos de 429 estructurado. Los siete ejemplos pasaron. Las reproducciones confirmaron `JsonException` en `carryOnIncluded` y `$.departure.scheduledAt`. Se retiraron las pruebas y sus fixtures temporales y se ejecutó `dotnet build-server shutdown`. |
| Sesión | CI | `gh pr view 3`, `gh pr checks 3` y logs de los jobs del APK y del BFF. | 4/4 checks verdes para `67169a7`, PR en borrador con base main. El APK devolvió `DOES NOT VERIFY` en `apksigner`. La imagen de CI respondió en 8080 y corrió como `flight`. [Ejecución de Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47965083468) |
| Sesión | Cloud Run | `gcloud run services describe`, `gcloud run revisions describe`, `gcloud artifacts docker images list --include-tags` y consulta del digest anterior. | La revisión `mobile-bff-00006-nl6` recibió el 100 % del tráfico. El digest `sha256:586950695970ae4ec015989ee60f95af5d57e63bce6dd17c79b91544eb000560` tiene el tag `67169a7`. El digest de `e3d9316` devolvió `Image not found`. |
| 21:10 | Gateway real | `smoke-remote.ps1 -BffUrl https://mobile-bff-gtl24uc77a-ue.a.run.app`. | 7/7. Búsqueda HTTP 200 con `totalOffers=2`. |
| 21:34 | Cloud Logging | En `mobile-bff-00006-nl6`, consulté el campo estructurado `jsonPayload.contractViolation` y el texto `textPayload:contractViolation` entre `2026-12-08T02:03:54.492Z` y `2026-12-08T02:33:54.492Z` (UTC), a partir de la primera búsqueda 200 del humo registrado en la revisión. | Salida 0, `[]` (cero registros en los 30 minutos). |

Salida del humo remoto.

```text
Humo remoto del BFF movil (UTC 2026-12-08 02:10:37)
PASS  health                                       HTTP 200    0.41 s  {"bff":"UP"}
PASS  health?deep=1 (Gateway real)                 HTTP 200    0.45 s  {"bff":"UP","gateway":"UP"}
PASS  airports                                     HTTP 200     0.1 s  19 aeropuertos
PASS  config                                       HTTP 200     0.1 s  envName=production testPaymentScenarios=False
PASS  /me sin token = 401                          HTTP 401    0.11 s  code=UNAUTHENTICATED
PASS  ruta de administracion = 404                 HTTP 404    0.09 s
PASS  busqueda UIO-GYE 2026-12-22                  HTTP 200    0.92 s  totalOffers=2
RESULTADO: OK (todas las comprobaciones pasaron)
```

Salida de Cloud Logging a las 21:34 COT. El filtro abarcó las entradas estructuradas y de texto de la revisión `mobile-bff-00006-nl6`.

```text
[]
```

## ADRs creados

Ninguno.

## Pendientes / bloqueos

Cinco hallazgos bloqueantes. Aplica PLAN §4.4 regla 4. Las mutaciones se revirtieron y `git status --short` quedó vacío en el clon limpio.

## Cierre

- Commit final: 67169a7cc1f86aa497598f8149b25aa42041aeae · Estado: auditoría emitida · Veredicto: RECHAZADO · Informe: `docs/audit/audits/MOVIL/audit-6.md`.
