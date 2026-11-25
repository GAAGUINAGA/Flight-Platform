# ADR-M0-02 — Canal de venta de la app móvil (WEB o MOBILE)
- Estado: **Propuesto — decisión del humano (D1), sin decidir** · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
`channelFor` (Gateway, ADR F12c-02) asigna `WEB` a todo usuario autenticado que no sea socio; el canal nunca viene del cuerpo ni de cabeceras. `WEB` implica pago simulado (`WEB_PAYMENT_MODE=simulated`), correo confirmado, topes por usuario (5 reservas activas, 10 pasajeros/24 h) y reservas marcadas `WEB_TEST`.
## Opciones
- **A. Usar WEB.** Sin cambios de servidor. Topes e interruptor compartidos con la web; sin distinguir origen. Sin riesgo con la regla A.
- **B. Canal MOBILE.** Requiere una entrega de servidor (Gateway: `SaleChannel`, `channelFor`, configuración `MOBILE_*`; Reservation: enum de `paymentChannel`, verificador y recuento de topes por canal; API interna de admin; GraphQL si se distinguen los errores). La señal de canal no puede ser una cabecera pública: exige una credencial de servicio BFF↔Gateway, lo que enmienda ADR-F12c-02 B-1.1. Hay que demostrar que nada nuevo llega a Booking (respuestas v2, eventos, webhooks, `stock-sync`).
## Decisión
Pendiente. Recomendación del developer: A para M1–M4. La app y el BFF **nunca envían el canal**, por lo que cambiar de A a B después es un cambio solo de servidor.
## Consecuencias
Si B: entrega S1 antes de M2, con su ADR, auditoría y despliegue. Si A: documentar que web y app comparten cupo. Detalle: `docs/dev/movil-diseno.md` §2.2.
