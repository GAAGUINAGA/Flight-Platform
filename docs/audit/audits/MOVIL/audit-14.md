# Auditoría MOVIL — #14
- Fecha: 2026-12-08 · Commit auditado: 5a06740b93e7aa5934b25f33d2fc59b97257fd76 · Veredicto: APROBADO

## Verificaciones ejecutadas

| Verificación | Resultado |
|---|---|
| Pruebas de tareas | ✔ |
| Pruebas de seguridad | ✔ |
| Checklist de cierre | ✔ |
| Conformidad con el contrato | ✔ |

## Hallazgos (bloquean)

| # | Tarea | Dónde | Problema |
|---|---|---|---|

## Observaciones (no bloquean → BACKLOG)

- **H1 de MOVIL #13 → M3.** Tras el 503 de arranque y E09 en `EXPIRED`, el E11 adicional recibió 410 `HOLD_EXPIRED` en la prueba HTTP. La app terminó en vencimiento con el aviso, «Volver a buscar» operativo, el pago deshabilitado y cero reservas.
- **H2 de MOVIL #13 → M3.** Con la compra en curso, «Verificar mi compra» sigue mostrando «Tu compra no se realizó» y habilita Pagar. Al tocarlo, el E11 conservó exactamente la `Idempotency-Key` y el cuerpo originales. Con ambos órdenes de finalización, el Gateway simulado devolvió la reserva original o 409 con `Retry-After` y el modelo registró una sola reserva para la intención.
- **Decisión humana (PLAN §4.4 regla 4).** H1 y H2 se aceptan como riesgo. El servidor aplica el vencimiento de la retención y la idempotencia, que impiden una segunda reserva o un cobro indebido. Persisten una llamada adicional en H1 y el mensaje engañoso con pago habilitado en H2.
- **Alcance del cierre de código.** El diff de `11fd9ec..5a06740` para `apps`, `contracts` y `.github` salió vacío. El diff completo contiene evidencia y bitácoras de M2 y el informe de MOVIL #13. Las pruebas de seguridad del BFF aplicables a este cierre pasaron en la suite de compra y se conserva la verificación de MOVIL #13.
- **Riesgos previos ratificados.** H3 de MOVIL #11 (E09 falla al llegar a cero) y el 503 transitorio del health v2 pasan a M3. H4 de MOVIL #11 (protección de los comandos) y la descompresión pasan a M4.
