# Auditoría MOVIL — #15
- Fecha: 2026-12-08 · Commit auditado: `602dfb3293e206cdd6b406dc96ee195511910a7c` · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ |
| Pruebas de seguridad | ✔ |
| Checklist de cierre | ✘ |
| Conformidad con el contrato | ✔ |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H1 | M2 · Despliegue · Artifact Registry | `gcloud artifacts docker images list us-east1-docker.pkg.dev/project-a1d2e3ba-f6ff-469e-854/flight-platform/mobile-bff --include-tags` | El registro conserva dos imágenes del BFF, la activa `602dfb3` y la anterior `d011e6f`. El criterio de cierre exige una sola. |

## Observaciones (no bloquean → BACKLOG)

- `11fd9ec` es ancestro de `main`. El diff del BFF hasta el SHA desplegado y el diff de REGLA A desde el primer padre del merge salieron vacíos. La revisión `mobile-bff-00010-fjt` se creó tras la fusión, recibe el 100 % del tráfico y usa un mínimo efectivo de 0, un máximo de 2, la cuenta `mobile-bff-runtime`, configuración sin secretos y un plazo de escrituras de 30 s por omisión. [PR #4](https://github.com/GAAGUINAGA/Flight-Platform/pull/4) · [Cloud Build](https://console.cloud.google.com/cloud-build/builds/60ce1196-a912-4068-83a1-b24b5a41b4df?project=project-a1d2e3ba-f6ff-469e-854)
- Los humos UIO–GYE y LIM–MAD a 14 días pasaron 7/7 cada uno. Cloud Logging devolvió cero `contractViolation` en la revisión activa. El humano confirmó el PNR del Samsung en «Mis reservas» de la web. Los registros de aplicación muestran un E08, dos E09 y un único E11 exitoso, todos HTTP 200 y sin PII.
- El clon limpio pasó 896 pruebas del BFF. Los tres jobs de Mobile CI en `main` pasaron y `apksigner` devolvió `DOES NOT VERIFY` con código 1 para el APK descargado. [Mobile CI](https://github.com/GAAGUINAGA/Flight-Platform/actions/runs/48140485083)
- M3 conserva H1 y H2 de MOVIL #13, H3 de MOVIL #11 y el 503 transitorio del health v2. M4 conserva H4 de MOVIL #11 y la descompresión. [MOVIL #14](audit-14.md)
