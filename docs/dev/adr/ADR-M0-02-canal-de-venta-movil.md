# ADR-M0-02 — Canal de venta de la app móvil: WEB
- Estado: **Aceptado** (decisión D1 del humano, 2026-11-24: opción A) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
`channelFor` (Gateway, ADR F12c-02) asigna `WEB` a todo usuario autenticado que no sea socio; el canal nunca viene del cuerpo ni de cabeceras. `WEB` implica pago simulado (`WEB_PAYMENT_MODE=simulated`), correo confirmado, topes por usuario (5 reservas activas, 10 pasajeros/24 h) y reservas marcadas `WEB_TEST`.
## Decisión
**A: la app usa el canal WEB para M1–M4. Sin cambios de servidor.** La app y el BFF nunca envían el canal, así que pasar a un canal MOBILE más adelante sería solo un cambio de servidor, invisible para la app.
## Opción descartada
**B: canal MOBILE.** Exigiría una entrega de servidor (Gateway: `SaleChannel`, `channelFor`, `MOBILE_*`; Reservation: enum, verificador y recuento de topes por canal; API interna de admin) y una credencial de servicio BFF↔Gateway (enmienda ADR-F12c-02 B-1.1), más la demostración de que Booking no recibe nada distinto (regla A).
## Consecuencias
Web y app comparten topes e interruptor de venta y las reservas son indistinguibles (`WEB_TEST`). Si estorba, reabrir con una entrega S1. Detalle: `docs/dev/movil-diseno.md` §2.2.
