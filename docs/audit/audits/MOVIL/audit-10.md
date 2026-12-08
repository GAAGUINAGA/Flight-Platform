# Auditoría MOVIL — #10

- Fecha: 2026-12-08 · Commit auditado: `d011e6f3490ce18d004fac361fb4436c33ee06b8` · Veredicto: **APROBADO** (despliegue de M1)

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Trazabilidad y REGLA A | ✔ · `main` local y de GitHub coincidían en `d011e6f`. El commit aprobado en MOVIL #8, `0f0d3d4`, es ancestro de `main`. El diff de `apps/mobile-bff` entre ambos SHA está vacío. El diff desde el primer padre del merge hasta `d011e6f` está vacío para `contracts/openapi/`, `packages/`, `platform/` y los archivos npm de la raíz. Las respuestas v2, los eventos y los webhooks de Booking conservan su forma. [PR #3](https://github.com/GAAGUINAGA/Flight-Platform/pull/3) |
| H9.1 · Orden del despliegue e imagen | ✔ · El PR se fusionó a las **06:46:50 UTC** y Cloud Run creó `mobile-bff-00009-d58` a las **07:01:16.695874 UTC** del 8 de diciembre. La revisión recibe el **100 %** del tráfico. Su digest coincide con el de Cloud Build y Artifact Registry bajo el tag `d011e6f`. El contexto subido lleva la marca de `build-context.ps1` y sus 34 archivos coinciden con el commit. El build usa el paso de Docker de `cloudbuild.yaml`. El tag `0f0d3d4` y el digest de su imagen ya no figuran en Artifact Registry. |
| Cloud Run y seguridad | ✔ · En `us-east1`, mínimo efectivo 0 y máximo efectivo 2 (máximo de revisión 2 y de servicio 20). La cuenta de ejecución es `mobile-bff-runtime`. La revisión tiene cuatro variables de configuración, con Gateway y JWKS por HTTPS y sin referencias a secretos ni volúmenes. La invocación es pública y los humos verificaron 401 para `/me` sin JWT y 404 para la ruta administrativa. |
| IAM | ✔ · Las políticas de organización, proyecto, servicio, bucket de Cloud Build y repositorio de Artifact Registry muestran los tres permisos esperados de `mobile-bff-build`. En esos ámbitos hay cero asignaciones directas al runtime y a la cuenta predeterminada de Compute. Cloud Asset sigue deshabilitado, por lo que la comprobación abarca las políticas enumeradas. |
| Funcionamiento remoto | ✔ · Los dos humos del auditor con `-DaysAhead 14` pasaron **7/7**. Para el 22 de diciembre, UIO–GYE devolvió HTTP 200 con 2 ofertas y LIM–MAD devolvió HTTP 200 con 1 oferta. Cloud Logging confirma ambas búsquedas en `mobile-bff-00009-d58`. |
| H9.2 · Violaciones de contrato | ✔ · El barrido de 48 h del servicio recuperó una sola coincidencia. A las **03:25:39.075 UTC** del 8 de diciembre, `mobile-bff-00007-j8x` (`b297c28`) registró `identity:departureDate` para `POST /mobile/v1/flights/search` con HTTP 502. El registro corresponde a la reproducción de H7.1 en MOVIL #7 y queda como evidencia del defecto corregido. La revisión activa y la de `0f0d3d4` devolvieron cero coincidencias. [MOVIL #7](audit-7.md) |
| Mobile CI y APK | ✔ · El `push` del merge a `main` tiene **3/3 jobs** en verde. El commit `d011e6f` solo añadió el informe y la bitácora de MOVIL #9, fuera del filtro del workflow. `apksigner verify --verbose` devolvió `DOES NOT VERIFY`, código 1, sobre el APK descargado. Existen las tres variables `MOBILE_*` esperadas y el inventario de secretos del repositorio no contiene entradas del frente móvil. [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/48005051288) |
| Supabase | ✔ · Evidencia humana registrada en MOVIL #9. Las Redirect URLs incluyen `gabatair://auth/callback` y la Site URL es `https://flight-web-238b.onrender.com`. [MOVIL #9](audit-9.md) |

## Hallazgos (bloquean)

Ninguno.

## Observaciones (no bloquean → BACKLOG)

- O10.1 · M2 · El health v2 puede devolver un HTTP 503 transitorio.
- O10.2 · M2 · El reemplazo HTTP 502 de `guardOutput` sale sin pasar por el validador (`apps/mobile-bff/src/infrastructure/app.ts:38–44`).
- O10.3 · M2 · Queda sin medir el consumo de recursos de la descompresión previo a la cancelación.
