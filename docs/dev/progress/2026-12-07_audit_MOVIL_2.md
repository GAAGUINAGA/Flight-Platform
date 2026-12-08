# Sesión audit — MOVIL — 2026-12-07 #2
- Agente: auditor · Inicio: 17:29 -05:00 · Commit inicial: 5a0a733a80a9b3ce9bffd6ca6c44356ee95d2cf4

## Objetivo de la sesión

Reauditar el código M1 tras MOVIL #1 y cotejar la evidencia de cierre contra el diseño actualizado.

## Registro

| Hora (UTC−05:00) | Tarea | Acción | Resultado de la prueba |
|---|---|---|---|
| 17:29 | M1 | Comprobación del clon y lectura del informe anterior, la bitácora y el plan | Rama `feat/movil-m1` limpia al inicio. Base `origin/main` en `52af196`. |
| 17:31 | Reproducibilidad y CI | Instalación limpia, lint y herramientas. Build, pruebas y audit del BFF. Consulta de checks del PR #3 | Lint correcto, 9/9 pruebas de herramientas, 118/118 del BFF y audit sin vulnerabilidades altas. Cuatro checks verdes sobre `5a0a733`. |
| 17:32 | H7 y despliegue | Inspección de Cloud Run y Artifact Registry. Smoke remoto de lectura | Revisión con 100 % del tráfico asociada a `5a0a733`. Digest anterior ausente del registro. Smoke 7/7. |
| 17:33 | H1, H2, H4–H6 | Pruebas del núcleo y verificación focalizada de JWT, contrato, catálogo y recuperación | xUnit 176/176. El humano confirmó éxito de la recuperación en teléfono. Mutación H1 detectada (`Expected: 401`, `Received: 200`) y revertida. Servidores de build de .NET cerrados. |
| 17:34 | H3 | Control negativo con `429`, GET condicional, Gateway activo y límite JSON | La prueba detectó `429` ausente en memoria y luego `304`, `413`, `502` y `504` ausentes del contrato al ampliar la cobertura. Ediciones de diagnóstico revertidas con diff vacío. |
| Cierre | Auditoría #2 | Cotejo de REGLA A, APK, manifest, PKCE, recursos y decisiones del humano | H3 permanece abierto. Informe emitido en `docs/audit/audits/MOVIL/audit-2.md`. |

## ADRs creados

Ninguno.

## Pendientes / bloqueos

H3 bloquea el cierre de M1. El `503` transitorio del health v2 conserva la observación de renumeración en M2.

## Cierre

- Commit final: 5a0a733 · Estado: auditoría emitida · Veredicto: RECHAZADO
