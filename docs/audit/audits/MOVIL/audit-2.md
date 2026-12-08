# Auditoría MOVIL — #2

- Fecha: 2026-12-07 · Commit auditado: `5a0a733a80a9b3ce9bffd6ca6c44356ee95d2cf4` · Veredicto: **RECHAZADO**
- Alcance: auditoría de código de M1 en `C:\Proyectos\fp-audit-movil`, rama `feat/movil-m1`, base `origin/main` en `52af196`. PR #3 en borrador.

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Raíz, Node `20.20.2` | `npm ci --ignore-scripts` → salida `0`, 802 paquetes instalados, 33 vulnerabilidades moderadas. `npm run lint` → salida `0`, `workspace dist layout verified`, `raw SQL y migraciones nuevas: todos los objetos llevan esquema` y `check-deploy-env: OK (5 servicios)`. |
| Herramientas móviles | `npx --no-install jest -c apps/mobile/tools/jest.config.cjs --runInBand` → 2 suites, 9/9 pruebas. |
| BFF | `npm ci --prefix apps/mobile-bff` → salida `0`, 436 paquetes instalados. `npm run build --prefix apps/mobile-bff` → `tsc -p tsconfig.json`, salida `0`. `npm test --prefix apps/mobile-bff -- --verbose` → 11 suites, 118/118 pruebas. `npm audit --audit-level=high --prefix apps/mobile-bff` → salida `0`, 18 vulnerabilidades moderadas. |
| App, .NET `10.0.203` | Desde `apps/mobile`, `dotnet test tests/FlightPlatform.Mobile.Core.Tests -c Release -m:1` → 176 superadas, 0 errores, 0 omitidas. `dotnet build-server shutdown` confirmó el cierre de MSBuild y del compilador. |
| Pruebas de seguridad de M1 | JWT/JWKS 13/13 más el control negativo de H1. Las suites publicadas del BFF, incluido el control de rutas administrativas y logs, pasaron. |
| Checklist de cierre | CI verde sobre el SHA auditado, APK sin firma, imagen BFF funcional en CI, PKCE verificado, smoke remoto 7/7 y mediciones acreditadas según §6. |
| Conformidad OpenAPI | El documento completo pasa el validador. El BFF entrega estados ausentes de la declaración de varias operaciones. Véase H3. |

### Seguimiento de MOVIL #1

| Hallazgo | Estado | Evidencia |
|---|---|---|
| H1 · JWT/JWKS | Cerrado | `apps/mobile-bff/src/infrastructure/jose-verifier.ts:12`, `:14`, `:27` exige `exp` y `sub`, restringe a `RS256` y `ES256` y tolera 30 s. `apps/mobile-bff/test/jwt-verifier.test.ts:27`, `:44`, `:48–69` levanta un servidor JWKS HTTP local con claves de prueba y usa `JoseTokenVerifier`. Suite 13/13. Tokens válidos RS256 y ES256, y expirado hace 10 s → `200`. Vencido hace 120 s, ausencia de `exp` o `sub`, `none`, HS256, firma o cuerpo alterados, clave distinta, otro `iss`, otra `aud`, token ausente o inválido → `401`. Al quitar localmente `requiredClaims`, la prueba `sin exp` salió `1` con `Expected: 401` y `Received: 200`. Restaurado el archivo byte a byte, la suite volvió a 13/13 y `git diff --exit-code` salió `0`. |
| H2 · OpenAPI 3.0 | Cerrado | `apps/mobile-bff/test/openapi-contract.test.ts:19`, `:37–43` lee el YAML completo, ejecuta `openapi-schema-validator` configurado para OpenAPI 3 y comprueba `errors=[]` y siete operaciones. `contracts/mobile/mobile-bff-openapi.yaml:1` declara `3.0.3`. Suite de contrato 17/17 en su versión publicada. |
| H3 · Estados HTTP | **Abierto, bloquea** | `apps/mobile-bff/test/openapi-contract.test.ts:112–123` detecta estados sin declarar. Al quitar solo `429` de `getConfig` del objeto OpenAPI en memoria, la prueba falló con `Expected: []`, `Received: [429]`, salida `1`. La cobertura ampliada sobre el código original encontró estados omitidos. Véase Hallazgos. |
| H4 · Ejemplos y C# | Cerrado para el alcance declarado | `contracts/mobile/examples/` contiene `health`, `getConfig`, `listAirports`, `searchFlights`, `getFlightStatus`, `getMe` y `validatePassengers`, todos `.json`. `apps/mobile-bff/test/openapi-contract.test.ts:23–27`, `:112–123`, `:132–152` usa Ajv y `ajv-formats` sobre las respuestas HTTP de la matriz de prueba y los ejemplos de petición y respuesta, con igualdad entre archivos y operaciones y entre estados de ejemplo y estados declarados. `apps/mobile/tests/FlightPlatform.Mobile.Core.Tests/ContractExamplesTests.cs:14–18`, `:54–83` usa los DTO con `UnmappedMemberHandling.Disallow`, `RespectRequiredConstructorParameters` y `RespectNullableAnnotations`. xUnit → 9/9, incluidos los controles de campo ausente, extra y nulo indebido. La decisión del humano de mantener el cliente manual está registrada y motivada en `docs/dev/movil-diseno.md:470` (§4). Evita incorporar un generador para el tamaño de la app y sustituye la regeneración por deserialización estricta de los ejemplos. Las omisiones de estados se registran en H3. |
| H5 · Paridad de errores | Cerrado | `apps/mobile-bff/test/error-catalog-parity.test.ts:18`, `:42–83` lee `platform/graphql/src/domain/errors.ts` y coteja códigos, textos, categorías y traducción de respuestas, incluido `Retry-After`. Las 7 pruebas pasaron. El diff de GraphQL contra la base está vacío. `docs/dev/movil-diseno.md:246` (§2.4) recoge las diferencias intencionales de capa HTTP/GraphQL y los códigos de flujos posteriores o de administración. |
| H6 · Recuperación | Cerrado | `apps/mobile/src/FlightPlatform.Mobile.Core/Auth/SessionManager.cs:74–104` retiene la sesión de recuperación en memoria, espera que se acepte la contraseña antes de adoptarla y solo notifica la entrada al confirmar «Entrar». `apps/mobile/src/FlightPlatform.Mobile.Core/Auth/SupabaseAuthClient.cs:70–73` envía `PUT /auth/v1/user` con el token de recuperación. `apps/mobile/tests/FlightPlatform.Mobile.Core.Tests/RecoveryTests.cs:44–99` comprueba que el enlace y los rechazos de Supabase dejan la sesión cerrada, y que solo se guarda tras la aceptación. xUnit → 15/15. Evidencia del humano en el teléfono con el enlace real de Supabase: «todo el flujo fue exitoso». |
| H7 · Integración con Gateway | Cerrado | `docs/dev/movil-diseno.md:550` (§6) registra la decisión del humano de usar el Gateway de Render a través del BFF desplegado. Registra como motivos los secretos y la memoria del stack local y la validación previa de la app en el entorno real. `apps/mobile-bff/scripts/smoke-remote.ps1:11`, `:45–56` parametriza la URL y ejerce operaciones de lectura, incluida la búsqueda mediante POST. `apps/mobile-bff/test/smoke-remote.test.ts:9–18` → 2/2 dentro de las 26 pruebas de las suites de contrato, paridad y smoke. La ejecución contra `5a0a733` pasó las siete comprobaciones. |
| H8 · Arranque en frío | Cerrado por decisión del humano | `docs/dev/movil-diseno.md:350`, `:550` (§2.8 y §6) registra que el frío de Render se declara no aplicable. El Gateway tenía `uptime_seconds=410749` (≈4,75 días) y suspenderlo para medirlo afectaría a la web y a Booking, contrario a REGLA A. `docs/dev/progress/2026-11-28_dev_M1_1.md:393–404` registra HTTP `200` y `2,641 s` para Cloud Run en frío y HTTP `200` y `3,931 s` para la cadena, con una medición por caso. Se conservan los plazos de 45 s y 90 s. |

### CI, despliegue y regresiones

- **CI y APK.** `gh pr view 3 --json headRefName,headRefOid,isDraft,url` confirmó la rama, el SHA y el borrador. `gh pr checks 3` devolvió `pass` en BFF, App, APK y `verify`. Mobile CI declaró `headSha=5a0a733a80a9b3ce9bffd6ca6c44356ee95d2cf4` y `conclusion=success`. El job del APK registró `DOES NOT VERIFY` y `ERROR: Missing META-INF/MANIFEST.MF`, y subió `GabatAIR-unsigned-apk`. El humo del contenedor registró `OK: mobile-bff-smoke responde en /mobile/v1/health con PORT=8080, la copia de reglas se generó en la imagen, sin rutas de administración y corre como 'flight'`. [PR #3](https://github.com/GAAGUINAGA/Flight-Platform/pull/3) · [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47929871160) · [Verify](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/47929870954)
- **Cloud Run y Artifact Registry.** `gcloud run services describe mobile-bff` en `us-east1` mostró `mobile-bff-00002-8dc` lista y con 100 % de tráfico. `gcloud run revisions describe mobile-bff-00002-8dc` devolvió `sha256:d01dc1cdd25b9e2a157fe6fb8474624bd24fb00b4cc31050a38a4de6c7f6e263`, la única versión de `flight-platform/mobile-bff` en `gcloud artifacts docker images list --include-tags`, etiquetada `5a0a733`. `gcloud artifacts docker images describe` para el digest de la revisión anterior `mobile-bff-00001-9dl` (`sha256:7261e1d03cf62651d153d32cfc8399a35ca3f5d6156163de1eaffb0b228ec0ac`, asociada al tag `0cd0bae` de la bitácora) devolvió `Image not found`, salida `1`. Las operaciones de auditoría fueron lecturas.
- **Alcance y REGLA A.** `git diff --stat origin/main...HEAD` → `181 files changed, 17427 insertions(+)`. Los cambios de M1 se limitan a las apps móviles, su contrato y CI, y documentación. El rango incluye documentación de auditoría ajena a M1. El diff de `contracts/openapi/`, `platform/`, `packages/`, `infra/`, `microservices/` y los dos manifests npm de raíz está vacío. Los eventos, webhooks y comportamiento de Booking quedan fuera del diff. El historial de `docs/dev/f12d-diseno-telemetria.md` entre base y SHA auditado está vacío.
- **PKCE, manifiesto y recursos.** Las pruebas de `AuthTests.cs:82` y `RepoRulesTests.cs:145–173` pasaron dentro de 176/176. Se cotejaron S256, `code_verifier`, `gabatair://auth/callback`, `allowBackup=false`, API mínima 26 y objetivo 36, y configuración de HTTP en claro solo para `localhost` en Debug. `RepoRulesTests.cs:26`, `:55–76` y las pruebas de herramientas verificaron tokens, estilos y SVG. La búsqueda de `<text` en los SVG de recursos dio cero coincidencias. Desde `58ea44b` son idénticos el workflow móvil, el manifiesto fuente, los estilos y los SVG. El resultado de teléfono sobre `email_verified` se mantiene sustentado por la evidencia del humano en MOVIL #1 y la bitácora.

### Salida completa de smoke-remote.ps1 contra `5a0a733`

```text
Humo remoto del BFF movil (UTC 2026-12-07 22:32:21)
PASS  health                                       HTTP 200    0.45 s  {"bff":"UP"}
PASS  health?deep=1 (Gateway real)                 HTTP 200    1.03 s  {"bff":"UP","gateway":"UP"}
PASS  airports                                     HTTP 200    0.12 s  19 aeropuertos
PASS  config                                       HTTP 200    0.09 s  envName=production testPaymentScenarios=False
PASS  /me sin token = 401                          HTTP 401     0.1 s  code=UNAUTHENTICATED
PASS  ruta de administracion = 404                 HTTP 404    0.09 s
PASS  busqueda UIO-GYE 2026-12-21                  HTTP 200       1 s  totalOffers=2
RESULTADO: OK (todas las comprobaciones pasaron)
```

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H3 · Media | M1 · Conformidad de estados HTTP | `contracts/mobile/mobile-bff-openapi.yaml:27`, `:37`, `:49`, `:68`, `:90`, `:108`. `apps/mobile-bff/test/openapi-contract.test.ts:87–109`, `:116–117`. | Faltan `304` en los cinco GET, `413` en health, config, airports y me, y `502`/`504` en búsqueda y estado de vuelo. El BFF los emitió en pruebas HTTP locales sobre el código auditado. |

Reproducción con el `harness` y Supertest de `openapi-contract.test.ts`, añadiendo casos temporalmente a `provoke` y ejecutando `npm test --prefix apps/mobile-bff -- test/openapi-contract.test.ts -t "todo estado emitido"`. En las tres ejecuciones la aserción de estados no declarados esperaba `[]` y salió con código `1`.

| Caso | Entrada | Salida observada |
|---|---|---|
| GET condicional | Repetir cada GET exitoso con su `ETag` como `If-None-Match`, con el token de prueba original para `/me`. `apps/mobile-bff/src/infrastructure/app.ts:64–96`. | `Received: [304]` en health, config, airports, estado y me. 5 casos fallidos. |
| Gateway activo | En la misma instancia de prueba devolver `200` en una búsqueda o consulta de estado y luego devolver `502` o `504` desde el doble del Gateway. `apps/mobile-bff/src/application/gateway-client.ts:59`, `:67–82` convierte esos errores a `503` solo si considera frío al Gateway. La prueba publicada crea una instancia nueva para cada error. | `Received: [502, 504]` en búsqueda y `Received: [304, 502, 504]` en estado, donde la misma ejecución también probó el GET condicional. |
| Límite JSON en GET | Configurar `maxBodyBytes=64` en el `harness` y enviar un cuerpo JSON superior a ese límite con el GET. El parser se aplica antes del enrutamiento sin restringir el método. `apps/mobile-bff/src/infrastructure/app.ts:148–154`. | `Received: [413]` en health, config, airports y me. 4 casos fallidos. Estado ya declara `413`. |

Los cambios de prueba y la mutación de H1 se restauraron byte a byte y quedaron con diff vacío. El contrato auditado se leyó del disco sin editarlo.

## Observaciones (no bloquean → BACKLOG)

- El `503` transitorio de `/api/v2/vuelos/health` que figura como «H8 (provisional)» en `docs/dev/progress/2026-11-28_dev_M1_1.md:407–408` coincide en número con el H8 de MOVIL #1, dedicado al arranque en frío. Renumerar el incidente al registrarlo en M2. La observación queda sujeta a REGLA A.
