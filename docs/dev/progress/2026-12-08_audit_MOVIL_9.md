# Sesión audit — MOVIL — 2026-12-08 #9
- Agente: auditor · Inicio: 01:52 (UTC−5) · Commit inicial: `8450051ba27dc1dde279264e29d0e1b97a3e7248`

## Objetivo de la sesión

Auditar el despliegue de M1 desde el clon indicado, con MOVIL #8 como aprobación de código. Consultar GCP y GitHub en modo de solo lectura y registrar el resultado en un commit local.

## Registro

Las horas de la tabla son de Bogotá (UTC−5).

| Hora | Tarea | Acción | Resultado de la prueba |
|---|---|---|---|
| 01:52 | Alcance y trazabilidad | Clon `C:\Proyectos\fp-audit-movil`, rama `main`. Consulté `git status`, `git rev-list --parents -n 1 HEAD`, `git merge-base --is-ancestor 0f0d3d4 main` y el PR #3. | El árbol versionado estaba limpio. Ya existía el archivo no rastreado `docs/dev/progress/2026-12-07_audit_F12_2.md`. El HEAD local y `main` de GitHub coincidían en `8450051`. Dos padres, `52af196` y `6f4d12c`. Ancestro confirmado con salida 0. |
| 01:52 | Diferencias y REGLA A | Comparé `0f0d3d4` con `8450051` para `apps/mobile-bff`, `apps/mobile`, `contracts/mobile` y `.github/workflows/mobile-ci.yml`. Comparé `8450051^1` con `8450051` para `packages/`, `platform/`, `contracts/openapi/`, `package.json` y `package-lock.json`. | Ambos diff restringidos salieron vacíos (salida 0). El diff completo desde `0f0d3d4` solo añadió `docs/audit/audits/MOVIL/audit-8.md` y `docs/dev/progress/2026-12-08_audit_MOVIL_8.md`. |
| 01:53 | Cloud Run | Consulté el servicio, su política IAM y la revisión que recibe tráfico en `us-east1`, proyecto `project-a1d2e3ba-f6ff-469e-854`. | `mobile-bff-00008-hwb` sirve el 100 %. Mínimo implícito 0 en servicio y revisión. Máximo de revisión 2 y de servicio 20, para un máximo efectivo de 2. `roles/run.invoker` está concedido a `allUsers`. Cuenta de ejecución `mobile-bff-runtime`. |
| 01:53 | Configuración y registro | Comprobé nombres de variables, tipo de configuración y digest. Consulté `gcloud artifacts docker images list …/flight-platform/mobile-bff --include-tags`. | `NODE_ENV` y `ENV_NAME` son `production`. `GATEWAY_BASE_URL` usa HTTPS y `JWT_ISSUERS` contiene `iss`, `aud` y `jwksUri` HTTPS. Cero referencias y volúmenes de secretos. El registro contiene un único digest para el BFF, `sha256:37e08c5cb65f8c76c537242b503840d5ceeb26e7be7b46f1773a321d3868c85c`, solo con el tag `0f0d3d4`, idéntico al de la revisión. |
| 01:53 | Humo remoto | Ejecuté `smoke-remote.ps1` de forma secuencial para UIO–GYE y LIM–MAD, ambos con `-DaysAhead 14`. | 7/7 en cada trayecto. La búsqueda real para `2026-12-22` dio HTTP 200 y devolvió 2 ofertas en UIO–GYE y 1 en LIM–MAD. |
| 01:53–01:54 | IAM | Consulté las políticas de proyecto, organización, servicio Cloud Run, bucket `gs://project-a1d2e3ba-f6ff-469e-854_cloudbuild` y repositorio `flight-platform`. | `mobile-bff-build` figura con `roles/logging.logWriter` en el proyecto, `roles/storage.objectViewer` en el bucket y `roles/artifactregistry.writer` en el repositorio. Cero asignaciones directas a `mobile-bff-runtime` y `58066093285-compute@developer.gserviceaccount.com` en las políticas examinadas. El inventario transversal de Cloud Asset no se pudo consultar porque la API estaba deshabilitada. |
| 01:53–01:54 | CI y GitHub | Consulté el flujo `mobile-ci.yml` para el push a `main` del merge y el inventario de variables y secretos por nombre. Descargué el artefacto `16143221527`. | Ejecución `48005051288` en verde, 3/3 jobs. Existen `MOBILE_BFF_URL`, `MOBILE_SUPABASE_URL` y `MOBILE_SUPABASE_ANON_KEY`, esta última una clave pública según la configuración de M1. El inventario de secretos del repositorio no muestra entradas del frente móvil. `apksigner` 36.0.0 dio `DOES NOT VERIFY`, `Missing META-INF/MANIFEST.MF` y código 1. [Ejecución del merge](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/48005051288) |
| 01:55 | Orden del despliegue | Contrasté el registro administrativo de Cloud Run, la creación de la revisión, los registros de peticiones y la fecha de fusión del PR. | `Services.ReplaceService` figura a las 06:04:09.753 UTC. La revisión se creó a las 06:04:10.061707 UTC y aparece sirviendo búsquedas desde las 06:04:35 UTC, según la evidencia de MOVIL #8. El merge ocurrió a las 06:46:50 UTC. |
| 01:55 | Cloud Logging | Ejecuté el filtro de 24 h para todo el servicio y para la revisión activa. Consulté también los POST de búsqueda recientes de la revisión activa. | Un registro en la revisión anterior, cero en la activa. Las búsquedas del humo aparecen con HTTP 200 en la activa a las 06:53:18.386648 UTC y 06:53:21.165171 UTC. |
| 01:55 | Supabase | Registré la evidencia aportada por el humano para el cierre. | `gabatair://auth/callback` en Redirect URLs y Site URL `https://flight-web-238b.onrender.com`. Verificación humana. |

### Evidencia reproducible

```powershell
$url = 'https://mobile-bff-gtl24uc77a-ue.a.run.app'
.\apps\mobile-bff\scripts\smoke-remote.ps1 -BffUrl $url -Origin UIO -Destination GYE -DaysAhead 14
.\apps\mobile-bff\scripts\smoke-remote.ps1 -BffUrl $url -Origin LIM -Destination MAD -DaysAhead 14

$project = 'project-a1d2e3ba-f6ff-469e-854'
$filter = 'resource.type=cloud_run_revision AND resource.labels.service_name=mobile-bff AND (jsonPayload.contractViolation:* OR textPayload:contractViolation OR jsonPayload.message:contractViolation)'
gcloud logging read $filter --freshness=24h --project $project --format="table(timestamp,resource.labels.revision_name,jsonPayload.contractViolation)"
gcloud logging read "$filter AND resource.labels.revision_name=mobile-bff-00008-hwb" --freshness=24h --project $project --format="table(timestamp,resource.labels.revision_name,jsonPayload.contractViolation)"
```

| Humo (inicio UTC) | Health | Health profundo | Aeropuertos | Config | `/me` sin JWT | Ruta admin | Búsqueda |
|---|---|---|---|---|---|---|---|
| UIO–GYE · 06:53:13 | 200 · 3,09 s | 200 · 1,33 s | 200 · 19 | 200 | 401 | 404 | 200 · 2 ofertas |
| LIM–MAD · 06:53:20 | 200 · 0,09 s | 200 · 0,14 s | 200 · 19 | 200 | 401 | 404 | 200 · 1 oferta |

La ventana móvil consultada a las 06:55:51 UTC abarcó las 24 h anteriores. El filtro del servicio recuperó `2026-12-08T03:25:39.075Z`, revisión `mobile-bff-00007-j8x`, `identity:departureDate`. Coincide con el POST LIM–MAD contra el Gateway real de [MOVIL #7](../../audit/audits/MOVIL/audit-7.md). Las dos consultas devolvieron código 0.

El APK descargado quedó en `C:\Proyectos\fp-audit-movil-apk-48005051288\GabatAIR-unsigned.apk`, con SHA-256 `256121ce8bf87a3b5073a0fcdf5c1842123b30fb5d0b75c813a5d33c5f9523fa`. Esa fue la única carpeta temporal creada. Usé el clon indicado y las pruebas de CI como evidencia de compilación. No ejecuté procesos locales de .NET.

## ADRs creados

Ninguno.

## Pendientes / bloqueos

H9.1 y H9.2 incumplen el checklist del despliegue. La validación de la revisión activa pasó ambos humos y la consulta acotada a esa revisión.

## Cierre

- Commit final auditado: `8450051ba27dc1dde279264e29d0e1b97a3e7248` · Estado: auditoría emitida · Veredicto: RECHAZADO (despliegue) · Informe: `docs/audit/audits/MOVIL/audit-9.md`
