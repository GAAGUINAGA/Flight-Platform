# Sesión audit — MOVIL — 2026-12-07 #7
- Agente: auditor · Inicio: 22:20 · Commit inicial: b297c286bea7fefe9ae6c01daa0ba5c032e79fa3

## Objetivo de la sesión

Auditar M1 en el alcance fijado por el humano, verificar H6.1 a H6.5 y comprobar el BFF desplegado mediante lecturas.

## Registro

| Hora | Tarea | Acción | Resultado de la prueba |
|---|---|---|---|
| 22:20 | Alcance y SHA | Revisé la decimotercera parte de la bitácora de M1 y los informes de MOVIL. | Estado listo para auditoría de código en el SHA indicado. Sigue el informe #7. Los dos informes anteriores fueron RECHAZADO. |
| 22:21 | Clon y REGLA A | `git clone --no-local --no-checkout` y `git checkout --detach b297c286bea7fefe9ae6c01daa0ba5c032e79fa3` en `C:\Proyectos\fp-audit-movil-clean-b297c28`. Ejecuté `git diff --exit-code origin/main...b297c28 -- packages platform contracts/openapi package.json package-lock.json` en el checkout principal. | Salida 0 y diff vacío. La integración usa el Gateway real según M1 §6, decisión H7 de MOVIL #1. |
| Sesión | Regresiones raíz | `npm ci --ignore-scripts`, `npm run lint` y `npx --no-install jest -c apps/mobile/tools/jest.config.cjs --runInBand`. | Salidas 0, Jest 9/9 y comprobaciones del layout, SQL y entorno de despliegue aprobadas. |
| Sesión | BFF y seguridad | En `apps/mobile-bff`, `npm ci`, `npm run build`, `npm test` y `npm audit --audit-level=high`. | Salidas 0, 521/521 en 16 suites y 18 alertas moderadas. JWT/JWKS, entrada inválida, rutas administrativas ausentes, errores genéricos y logs redactados. Llave RPC y consulta de recursos de otro usuario no aplican al BFF de M1. |
| Sesión | App | Desde `apps/mobile`, `dotnet test tests/FlightPlatform.Mobile.Core.Tests -c Release -m:1`. | 216/216, incluidos los siete archivos del corpus, `INVALID_RESPONSE` para un 200 ilegible, ocultación de importes ilegibles y mensaje sin reintento automático para esperas superiores a 90 s. |
| Sesión | H6.1 a H6.5 | Repetí los casos de MOVIL #6 contra `node:http` con el adaptador real. Instrumenté el validador de errores y la guardia. Ejecuté `npm test -- --runTestsByPath test/audit-independent-check.test.ts`. | 8/8. Se omitió el campo ajeno en equipaje. Tipo de equipaje, separador `t`, importe y respuestas de otra identidad dieron 502. `Mon, 42` dio 429 con espera nula y sin cabecera. El 400 y el 502 de `send` pasaron por el validador. El reemplazo directo de la guardia hizo cero llamadas al validador. Retiré la prueba temporal. |
| Sesión | Mutaciones | Eliminé por separado el cierre de `baggageAllowance`, el patrón de `Timestamp` y el patrón de `Amount`. Regeneré los esquemas y, para los dos patrones, el corpus tras comprobar la discrepancia con los archivos versionados. | La meta-prueba falló en las tres mutaciones. Jest detectó el corpus desactualizado en ambas mutaciones de patrón. Con el corpus regenerado, xUnit falló por `JsonException` en `updatedAt` y `departure.at`, y por importe ilegible `abc`. |
| Sesión | Restauración | Restauré YAML, esquemas y corpus tras cada mutación. Repetí las pruebas de meta-esquema y corpus, ejecuté `dotnet build-server shutdown` y comprobé el estado del clon. | Jest 19/19 y xUnit 8/8. `git status --short` vacío y `git diff --exit-code` con salida 0. |
| Sesión | CI y Cloud Run | `gh pr view 3`, `gh pr checks 3` y logs de Mobile CI. Consulté tráfico, revisión y digests con `gcloud`. | PR en borrador contra main con el SHA auditado, cuatro checks verdes, `DOES NOT VERIFY` de `apksigner` y humo de imagen en 8080 como `flight`. La revisión `mobile-bff-00007-j8x` recibe 100 % y su digest `sha256:25670ba88bc21c57ea0c8c7a560716a993773f4ed33a373ebb1cce0e8e10f7dd` tiene el tag `b297c28`. El digest anterior devolvió `Image not found`. [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47976150586) |
| 22:22 | Gateway real | Ejecuté `smoke-remote.ps1` contra `https://mobile-bff-gtl24uc77a-ue.a.run.app`, primero con valores por defecto y luego con `-Origin GYE -Destination UIO -DaysAhead 16`. | Ambos 7/7. Se registran las salidas abajo. |
| 22:25 | H7.1 | Envié el mismo POST de búsqueda de un adulto a `https://flight-gateway-o37n.onrender.com/api/v2/vuelos/search` y a `https://mobile-bff-gtl24uc77a-ue.a.run.app/mobile/v1/flights/search`, con origen LIM, destino MAD y fecha `2026-12-22`. | Gateway real HTTP 200, `totalOffers=1`, FP500 con salida `2026-12-23T01:30:00.000Z`, que es el 22 a las 20:30 en Lima. BFF HTTP 502 `BAD_GATEWAY`. Correlación de la comprobación `audit-movil7-timezone-e03`. |
| 22:29 | Cloud Logging | `gcloud logging read` para la revisión `mobile-bff-00007-j8x`, con el campo `jsonPayload.contractViolation` o texto `contractViolation`, desde `2026-12-08T03:22:24Z` hasta `2026-12-08T03:52:27Z`. | La consulta se ejecutó a las 03:29:20 UTC, dentro de los 30 minutos posteriores a los humos. Ya contenía H7.1. |

Salida de los humos en UTC.

```text
Humo remoto del BFF movil (UTC 2026-12-08 03:22:24)
PASS  health                       HTTP 200  0.76 s  {"bff":"UP"}
PASS  health?deep=1 (Gateway real)  HTTP 200  0.45 s  {"bff":"UP","gateway":"UP"}
PASS  airports                     HTTP 200  0.41 s  19 aeropuertos
PASS  config                       HTTP 200  0.11 s  envName=production testPaymentScenarios=False
PASS  /me sin token = 401           HTTP 401  0.11 s  code=UNAUTHENTICATED
PASS  ruta de administracion = 404  HTTP 404  0.09 s
PASS  busqueda UIO-GYE 2026-12-22   HTTP 200  0.62 s  totalOffers=2
RESULTADO: OK (todas las comprobaciones pasaron)

Humo remoto del BFF movil (UTC 2026-12-08 03:22:27)
PASS  health                       HTTP 200  0.21 s  {"bff":"UP"}
PASS  health?deep=1 (Gateway real)  HTTP 200  0.13 s  {"bff":"UP","gateway":"UP"}
PASS  airports                     HTTP 200  0.09 s  19 aeropuertos
PASS  config                       HTTP 200   0.1 s  envName=production testPaymentScenarios=False
PASS  /me sin token = 401           HTTP 401  0.09 s  code=UNAUTHENTICATED
PASS  ruta de administracion = 404  HTTP 404  0.09 s
PASS  busqueda GYE-UIO 2026-12-24   HTTP 200  0.64 s  totalOffers=2
RESULTADO: OK (todas las comprobaciones pasaron)
```

Salida de Cloud Logging.

```text
2026-12-08T03:25:39.075Z  POST /mobile/v1/flights/search  502  identity:departureDate
```

## ADRs creados

Ninguno.

## Pendientes / bloqueos

Un hallazgo bloqueante de funcionamiento con el Gateway real. Aplica PLAN §4.4 regla 4.

## Cierre

- Commit final auditado: b297c286bea7fefe9ae6c01daa0ba5c032e79fa3 · Estado: auditoría emitida · Veredicto: RECHAZADO · Informe: `docs/audit/audits/MOVIL/audit-7.md`
