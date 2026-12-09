# Auditoría MOVIL — #21

- Fecha: 2026-12-08 · Commit auditado: `996e97a26eb64edbf2c108179b6e857df1ad3449` · Veredicto: APROBADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ Despliegue M3. Humos UIO–GYE y LIM–MAD, 7/7 cada uno con `-DaysAhead 14`. El humano confirmó Inicio, Mis viajes, detalle, estado de vuelo y pase guardado. Cloud Logging corroboró E07, E12, E13 y E05 con HTTP 200. |
| Pruebas de seguridad | ✔ Los dos humos devolvieron HTTP 401 con `UNAUTHENTICATED` sin token y HTTP 404 en la ruta administrativa. Registros de aplicación de las lecturas sin PII directa, sin 5xx en la revisión activa y configuración del BFF sin secretos. Las suites de seguridad corresponden a la aprobación de código MOVIL #20. |
| Checklist de cierre | ✔ `d0ccd45` es ancestro de main. Diffs del BFF y de la Regla A vacíos. Una sola actualización de Cloud Run tras la fusión del PR #5. `mobile-bff-00011-l7q` recibe 100 % del tráfico, mínimo efectivo 0, máximo efectivo 2 y cuenta `mobile-bff-runtime`. Artifact Registry conserva una única imagen del BFF, con tag `996e97a` y digest de la revisión activa. Mobile CI del merge 3/3 en verde y su APK dio `DOES NOT VERIFY`. |
| Conformidad con el contrato | ✔ BFF idéntico al aprobado en MOVIL #20. OpenAPI público intacto en la fusión y cero `contractViolation` en la revisión activa. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|

## Observaciones (no bloquean → BACKLOG)

- Riesgos aceptados para M4. H1 y H2 de MOVIL #19 conservan sus marcadores `Skip`. De MOVIL #20, «Ver pases» puede ocultar «Verificar» y E21 con una lista vacía puede dejar visible un QR anterior.
- También quedan para M4 H4 de MOVIL #18, H4, H5 y H11 de MOVIL #17, H4 de MOVIL #11 y la medición del consumo de la descompresión.
