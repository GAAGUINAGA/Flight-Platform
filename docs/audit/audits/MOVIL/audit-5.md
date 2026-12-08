# Auditoría MOVIL — #5

- Fecha: 2026-12-07 · Commit auditado: e3d93165f4f7f272f10d109e90177f690b4d6ccb · Veredicto: RECHAZADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✘ · Lint, Jest de herramientas 9/9, build del BFF, Jest del BFF 297/297 y .NET 176/176. En la reproducción independiente, 28/35 casos pasaron. La mutación de redirección hizo fallar 8/8 casos y, tras revertirla, pasaron 8/8. |
| Pruebas de seguridad | ✔ · JWT/JWKS, entrada inválida, rutas administrativas ausentes, errores sin detalle interno y logs redactados. `npm audit --audit-level=high` salió con 0. |
| Checklist de cierre | ✔ · REGLA A con diff vacío, cuatro checks verdes en PR #3, APK sin firma y humo del contenedor en 8080. Cloud Run sirve `e3d9316` con 100 % del tráfico, el digest de `f3fefa3` está ausente y el humo remoto dio 7/7, incluida búsqueda HTTP 200 con `totalOffers=2`. Se conserva la evidencia previa de PKCE y arranque en frío. |
| Conformidad con el contrato | ✘ · Pasan los casos originales de MOVIL #4: 302 sin seguir `Location`, plazo agotado con JSON a medias y 201/204 inesperados. La reproducción adicional encontró los incumplimientos de la tabla. |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|
| H4.1 | M1 · H3.1 · Adaptador HTTP y traducción de estados (§2.4) | `apps/mobile-bff/src/infrastructure/http-gateway.ts:32` | Un Gateway real que termina con HTTP 101 y cierra sin cambiar de protocolo hace que Node 20 emita `UND_ERR_SOCKET`; ambas rutas devuelven 503 en frío y activo, pese a que el protocolo inválido exige 502 `BAD_GATEWAY`. |
| H4.2 | M1 · H3.2 · Contrato e integridad de búsqueda | `apps/mobile-bff/src/application/mobile-service.ts:13` y `contracts/mobile/mobile-bff-openapi.yaml:240` | Con una oferta cuyo `itineraries` contiene un objeto vacío, E03 devuelve 200 con un itinerario sin `itineraryId`, `totalDurationMinutes` ni `stopsCount`, obligatorios en el contrato móvil. |
| H4.3 | M1 · H3.2 · Contrato e integridad de estado de vuelo | `apps/mobile-bff/src/application/mobile-service.ts:29` y `contracts/mobile/mobile-bff-openapi.yaml:293` | Un 200 del Gateway con `delayMinutes` como cadena llega a E05 como 200 con esa cadena, aunque el contrato exige entero o nulo. |
| H4.4 | M1 · E03 · Integridad del error que recibe la app | `apps/mobile-bff/src/domain/errors.ts:125` y `apps/mobile/src/FlightPlatform.Mobile.Core/Bff/BffModels.cs:44` | Ante 429 con `Retry-After: 2147483648`, el BFF copia ese valor en el JSON. Desborda el `int?` de la app y el lector descarta el error 429 estructurado. |

## Observaciones (no bloquean → BACKLOG)

- M2 · Renumeración del 503 transitorio del health v2.
- Logo en trazos aproximadamente un 13 % más ancho, aceptado por el humano.
- Alineación de Telemetry pospuesta a F12d.
- DNS, red inalcanzable y TLS se revisaron por código. En HTTP real, un 103 seguido de 200 conservó el 200 y el cuerpo que gotea más allá del plazo dio 503 con `warming` o 504 según el modo.
- Compresión · El tope de 5 MiB se aplica a los bytes leídos después de descomprimir. El consumo previo a la cancelación quedó sin medir.
- Clon de verificación en `C:\Proyectos\fp-audit-movil-clean-e3d9316`. La mutación se revirtió y la prueba temporal se retiró.

Requiere decisión humana (PLAN §4.4 regla 4)
