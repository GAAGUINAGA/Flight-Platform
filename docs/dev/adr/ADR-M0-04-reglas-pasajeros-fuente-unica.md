# ADR-M0-04 — Reglas de pasajeros: se ejecutan en el BFF, no se portan a C#
- Estado: **Aceptado** (decisiones D3 y D11 del humano, 2026-11-24) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
Las reglas viven en `packages/shared/src/passenger-rules.ts` (TypeScript; la usa Reservation) más `libphonenumber-js` y `countries.ts`. La app es C#. El servidor es la autoridad (ADR-F12b1fix-05).
## Decisión
**No se portan.** El BFF expone `POST /mobile/v1/passengers/validate` (E24), que ejecuta `checkPassengerFields` y `checkPassengerSet` del paquete compartido (**copia generada al compilar —Dockerfile y CI, desde `packages/shared`—, en `.gitignore`, con una prueba que falla si difiere del original**; sin dependencia de `@flight-platform/shared`) y devuelve `fields` con la forma común de errores. El servidor valida **siempre al final**. En C# solo validaciones de **forma** (obligatorios, formatos, longitudes; teléfono solo E.164) y el principio «la forma local nunca es más estricta que el servidor», con **una excepción declarada: las reglas `scope: ui` (D11), que la app aplica igual que la web**. Si E24 no responde, la app no bloquea. Las reglas solo de interfaz de la web (cédula ecuatoriana de 10 dígitos, rangos de fecha) se incluyen en la app como `scope: ui` (D11).
## Opción descartada: port a C# + vectores de conformidad
Se descartó porque duplica la lógica (edad, conjunto, Unicode, formato de dinero) y exige una segunda biblioteca de teléfonos con metadatos distintos; los vectores prueban lo previsto, no lo olvidado; y el beneficio (validar sin red algo que luego exige red para comprar) es pequeño. Costo de la elegida: una consulta de red al continuar y no validar sin conexión.
## Consecuencias
- **Hallazgo aparte (sin acción aquí):** las reglas `scope: ui` no las valida el servidor (mismo hueco que la web; B-007, B-009). Moverlas exigiría revisarlo antes contra la REGLA A: Reservation podría rechazar peticiones de Booking.
- El teléfono es menos estricto que en la web (H-3). No se modifica `passenger-rules.ts`. Detalle: `docs/dev/movil-diseno.md` §3.4 y §7.
