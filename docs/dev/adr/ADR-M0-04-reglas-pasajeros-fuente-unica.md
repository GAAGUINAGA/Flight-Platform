# ADR-M0-04 — Reglas de pasajeros en la app: una sola fuente
- Estado: **Propuesto** (a la espera de D3 y D11) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
Las reglas viven en `packages/shared/src/passenger-rules.ts` (TypeScript, usada por Reservation) más `libphonenumber-js`, `countries.ts` y reglas solo de interfaz de la web (B-007, B-009). La app es C#. El servidor es la autoridad (ADR-F12b1fix-05).
## Decisión (propuesta)
Opción A: portar a C# y obligar su cumplimiento con **vectores de conformidad** generados desde TS (`packages/shared/test-vectors/passenger-rules.v1.json`, con `rulesVersion`); una prueba Jest falla si el archivo no está al día y una prueba xUnit exige el mismo resultado en C#. Los **datos** (países, zonas de aeropuertos, constantes) se generan desde TS a JSON. `GET /mobile/v1/config` expone `rulesVersion` y `minAppVersion`. La compra es la red de seguridad: lo que la app no prevea lo rechaza Reservation con `fields` por campo y pasajero. Las reglas solo de interfaz van marcadas `scope: "ui"` (D11).
## Alternativas
B (reglas como datos del BFF, parcial) y C (endpoint de validación, sin duplicar lógica pero con red por validación).
## Consecuencias
Un port en C# que mantener; diferencias de teléfono entre bibliotecas se anotan en los vectores y gana el servidor. No se modifica `passenger-rules.ts` en M0. Detalle: `docs/dev/movil-diseno.md` §3.4.
