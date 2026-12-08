# Auditoría MOVIL — #9
- Fecha: 2026-12-08 · Commit auditado: `8450051ba27dc1dde279264e29d0e1b97a3e7248` · Veredicto: RECHAZADO (despliegue de M1)

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Trazabilidad y REGLA A | ✔ · El PR #3 se fusionó mediante un commit de dos padres y el SHA aprobado `0f0d3d4` es ancestro de `main`. El diff completo desde ese SHA solo añade el informe y la bitácora de MOVIL #8. El diff del merge contra su primer padre está vacío para `packages/`, `platform/`, `contracts/openapi/` y los dos archivos npm de la raíz. [PR #3](https://github.com/GAAGUINAGA/Flight-Platform/pull/3) |
| Cloud Run y Artifact Registry | ✔ · En `us-east1`, `mobile-bff-00008-hwb` recibe el 100 % del tráfico y su digest corresponde a la única imagen de `mobile-bff` en `flight-platform`, etiquetada `0f0d3d4`. El mínimo efectivo es 0 y el máximo efectivo es 2 (máximo del servicio 20 y de la revisión 2). [Escalado de Cloud Run](https://docs.cloud.google.com/run/docs/configuring/max-instances) |
| Seguridad, configuración e IAM | ✔ · Cloud Run permite la invocación pública por `allUsers`. El BFF devuelve 401 en `/me` sin JWT y 404 para la ruta administrativa. La revisión usa `mobile-bff-runtime`, un Gateway HTTPS y las cuatro variables esperadas, sin referencias a secretos ni volúmenes de secretos. `JWT_ISSUERS` usa `jwksUri` HTTPS con `iss` y `aud`. Las políticas leídas de organización, proyecto, servicio, bucket y repositorio confirman los tres permisos esperados del build y cero asignaciones directas al runtime o a la cuenta predeterminada de Compute en esos ámbitos. La búsqueda transversal de Cloud Asset no estaba disponible. |
| Pruebas de funcionamiento remoto | ✔ · `smoke-remote.ps1` con `-DaysAhead 14` dio **7/7** en cada trayecto. El 22 de diciembre UIO–GYE devolvió 2 ofertas y LIM–MAD devolvió 1. Health superficial y profundo dieron HTTP 200 en ambos humos. |
| Checklist de cierre del despliegue | ✘ · La revisión activa se desplegó antes del merge. En las últimas 24 h, el filtro del servicio completo encontró una violación con datos reales en la revisión anterior. El mismo filtro para la revisión activa devolvió cero. |
| Mobile CI y APK de `main` | ✔ · La ejecución `48005051288` del evento `push` del merge terminó en verde (3/3 jobs). Se descargó el artefacto `GabatAIR-unsigned-apk` y `apksigner verify --verbose` devolvió `DOES NOT VERIFY` (salida 1). Existen las tres variables de repositorio `MOBILE_*` esperadas. El inventario de GitHub Secrets del repositorio no contiene secretos del frente móvil. [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/48005051288) |
| Supabase | ✔ · Evidencia del humano. Las Redirect URLs incluyen `gabatair://auth/callback` y la Site URL sigue en `https://flight-web-238b.onrender.com`. Sin acceso directo del auditor. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H9.1 | M1 · Orden de cierre | `docs/audit/context/flujo-cierre.md:3` · Cloud Run Admin Activity, `Services.ReplaceService` · `gh pr view 3 --json mergedAt,mergeCommit` | Cloud Run creó la revisión que hoy sirve todo el tráfico a las 06:04:10 UTC del 8 de diciembre. Cloud Logging registra búsquedas atendidas por ella desde las 06:04:35 UTC. El PR se fusionó a las 06:46:50 UTC. El despliegue activo precede a la fusión requerida. |
| H9.2 | M1 · Ventana de 24 h sin violaciones | `gcloud logging read` con `--freshness=24h`, `resource.labels.service_name=mobile-bff` y el filtro `contractViolation` reproducido en la bitácora | La consulta del servicio a las 06:55:51 UTC recuperó el registro `identity:departureDate` de las 03:25:39.075 UTC en `mobile-bff-00007-j8x`. Corresponde al HTTP 502 en la búsqueda real LIM–MAD de MOVIL #7. La revisión activa devolvió HTTP 200 para esa ruta y registró cero coincidencias. [MOVIL #7](audit-7.md) |

## Observaciones (no bloquean → BACKLOG)

- O9.1 · M2 · El health v2 puede devolver un HTTP 503 transitorio.
- O9.2 · M2 · El reemplazo HTTP 502 de `guardOutput` sale sin pasar por el validador (`apps/mobile-bff/src/infrastructure/app.ts:38`).
- O9.3 · M2 · Queda sin medir el consumo de recursos de la descompresión previo a la cancelación.
