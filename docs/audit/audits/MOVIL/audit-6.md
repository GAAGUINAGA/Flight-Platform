# Auditoría MOVIL — #6

- Fecha: 2026-12-07 · Commit auditado: 67169a7cc1f86aa497598f8149b25aa42041aeae · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ · Lint raíz, Jest de herramientas 9/9, build BFF, Jest BFF 407/407 y xUnit 192/192. Reproducciones independientes de MOVIL #5: 44/44. |
| Pruebas de seguridad | ✘ · Pasaron JWT/JWKS, entrada inválida, ausencia de rutas administrativas, errores sin detalles internos, redacción de logs y auditoría de dependencias. Falló la lista blanca de E03 (H6.1). |
| Checklist de cierre | ✔ · REGLA A con diff vacío, CI 4/4 para el SHA auditado, APK sin firma y humo del contenedor en 8080. Cloud Run sirve `67169a7` con el 100 % del tráfico, el digest de `e3d9316` está ausente y el humo remoto pasó 7/7 con `totalOffers=2`. Cloud Logging devolvió cero `contractViolation` en los 30 minutos posteriores al primer humo registrado en la revisión. Se conserva la evidencia previa de PKCE y arranque en frío. |
| Conformidad con el contrato | ✘ · Esquemas generados, OpenAPI y ejemplos verificados. Los casos originales de H4.1 a H4.4 pasan. Los casos adicionales de la tabla afectan la integridad o el funcionamiento de la app. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H6.1 | M1 · E03 · H4.2 · Lista blanca y tipos | `apps/mobile-bff/src/application/mobile-service.ts:29`, `contracts/mobile/mobile-bff-openapi.yaml:285` | **(a) Seguridad y (d) funcionamiento.** E03 devuelve 200 con un `paymentReference` sintético dentro de `baggageAllowance`; con `carryOnIncluded: "abc"`, también devuelve 200 y el DTO de C# lanza `JsonException`. |
| H6.2 | M1 · E05 · H4.3 · Compatibilidad de fechas | `contracts/mobile/mobile-bff-openapi.yaml:314`, `apps/mobile/src/FlightPlatform.Mobile.Core/Bff/BffModels.cs:38` | **(d) Funcionamiento.** E05 devuelve 200 con `scheduledAt: "2027-01-10t10:00:00-05:00"`; Ajv lo acepta y el lector de la app lanza `JsonException` en `$.departure.scheduledAt`. |
| H6.3 | M1 · E05 · Identidad del vuelo | `apps/mobile-bff/src/application/mobile-service.ts:67` | **(b) Integridad.** Al pedir `GA101` para el `2027-01-10`, una respuesta del Gateway para `GA999` el `2027-01-11` llega al cliente como 200 válido para el esquema. |
| H6.4 | M1 · E03 · H4.2 · Integridad del importe | `contracts/mobile/mobile-bff-openapi.yaml:226`, `apps/mobile/src/FlightPlatform.Mobile.Core/ViewModels/SearchViewModel.cs:435` | **(b) Integridad.** E03 acepta `grandTotal: {"currency":"USD","total":"abc"}` con 200 y la app arma el precio visible `USD abc`, pese al importe decimal exigido por el contrato v2 del Gateway. |
| H6.5 | M1 · E03 · H4.4 · `Retry-After` | `apps/mobile-bff/src/domain/errors.ts:121`, `apps/mobile/src/FlightPlatform.Mobile.Core/Bff/ReadRunner.cs:76` | **(d) Funcionamiento.** Un 429 del Gateway con `Retry-After: Mon, 42` produce `retryAfterSeconds: 3600`; la app usa esa hora de espera en un reintento de lectura normal. |

## Observaciones (no bloquean → BACKLOG)

- Validación de salida · Un JSON mal formado en E03 devolvió el 400 declarado con cero llamadas al validador. `app.ts:159–172,193–198` también permite que el 502 de reemplazo salga sin pasar por el validador. En las respuestas comprobadas, ambos cuerpos cumplen el contrato.
- La prueba de propiedades recorre los campos de un cuerpo base y genera 600 variantes por ruta con semilla. Detectó la omisión del validador de éxitos en E03 y E05. Su oráculo comprueba el esquema, por lo que acepta incoherencias entre petición y respuesta y valores que el esquema deja abiertos.
- M2 · Renumeración del 503 transitorio del health v2.
- Logo en trazos aproximadamente un 13 % más ancho, aceptado por el humano.
- Alineación de Telemetry pospuesta a F12d.
- Compresión · Queda sin medir el consumo previo a la cancelación.
- Clon de verificación en `C:\Proyectos\fp-audit-movil-clean-67169a7`. Las mutaciones se revirtieron y las pruebas temporales se retiraron.

Requiere decisión humana (PLAN §4.4 regla 4)
