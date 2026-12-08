# ADR-M2-01 — La compra en el móvil: decisiones no cubiertas por el plan
- Estado: **Aceptado para auditoría** · Fecha: 2026-12-08 · Fase/Tarea: M2 (la compra) · Decisiones del humano de la entrega: ver `docs/dev/movil-diseno.md` §2.9

## Contexto
M2 añade al BFF móvil E04 (mapas de asientos), E08 (retener), E09 (estado de la retención), E10 (liberar) y E11 (comprar), y a la app el flujo oferta → asientos → pasajeros → pago
simulado → confirmación. El plan fija el flujo, la idempotencia y que no se toque el servidor, el contrato v2 ni a Booking (REGLA A). Estas son las decisiones de construcción que el plan
no cubría; ninguna cambia el servidor ni lo que Booking recibe.

## Decisiones
1. **Compra sin respuesta, sin E12.** La lista de reservas (E12) llega en M3. Mientras tanto, cuando el resultado de E11 es incierto (red, plazo, 5xx, «en curso» agotado) la app
   consulta **E09**: `HELD` = la compra no se aplicó (se ofrece «Reintentar» con la **misma** clave); `CONSUMED` = se aplicó y se repite E11 con la **misma** clave, que devuelve la reserva
   original sin duplicar (el Gateway deduplica por clave); `EXPIRED`/`RELEASED` = hay que elegir de nuevo; si E09 tampoco responde, la app dice que **no puede confirmar**, no ofrece pagar de
   nuevo y deja «Verificar mi compra» (que repite E11 con la misma clave). Un 409 `IDEMPOTENCY_KEY_REUSED` **con** `retryAfterSeconds` es «en curso»: espera (1–30 s) y repite E11 con la misma
   clave hasta 6 veces; **sin** `retryAfterSeconds` es «reusada con otros datos»: error de la app, se cierra la intención y **no** se reintenta. El BFF lo distingue por el `Retry-After` del
   Gateway (H-4 queda como está, sin tocar el servidor).
2. **E10 responde 200 `{ holdId, released: true }`**, no 204: todo éxito del BFF lleva un cuerpo validado contra el esquema (§4.1 del diseño), y así la matriz de estados no necesita una excepción.
3. **La referencia de pago la deriva el BFF** de la `Idempotency-Key`: `pay_<escenario>_<clave sin guiones>` (≤ 64), igual en cada reintento y nunca devuelta; la app **nunca envía importes ni
   referencias**. Los escenarios `denied`/`pending` solo existen con `TEST_PAYMENT_SCENARIOS=true` (producción lo rechaza al arrancar).
4. **La `Idempotency-Key` es UUID v4** y el BFF lo valida (400 en el campo `Idempotency-Key`) antes de salir; el Gateway exige v4 (H-4 de la bitácora de M1). Hallazgo de la autoauditoría de M2:
   la primera versión aceptaba cualquier versión de UUID.
5. **Equipaje adicional queda fuera de M2.** La web lo ofrece en el formulario de pasajeros; en la app llega con la postventa de M3. El BFF envía `extraBaggage: []`, que es lo que el Gateway ya
   admite (no se cambia lo que Booking recibe).
6. **Teléfono sin `libphonenumber`.** La app compone E.164 con el prefijo del país (lista única de `packages/shared`, generada a `Countries.g.cs` con prueba de sincronía) y el número nacional sin
   separadores ni 0 troncal. Las reglas por país las ejecutan E24 y el servidor, que ya exigen E.164. La web usa `libphonenumber-js` para dar el aviso antes; la app lo recibe de E24.
7. **E24 al continuar con el último pasajero** (no en cada pantalla): E24 valida el **conjunto** (cuentas, infantes y adultos, documentos repetidos); validar con pasajeros a medias daría
   `COUNT_MISMATCH` falsos. Cada pantalla valida antes la **forma** local (obligatorios y formatos; nunca más estricta que el servidor). Las incidencias de E24 o de la reserva vuelven al pasajero
   (`passengerId`) y al control (`uiField`) correctos.
8. **Mapa de asientos opcional como en la web:** si hay mapa para la cabina elegida, se exige un asiento por pasajero con asiento (todos los tramos con mapa); si el tramo o la cabina no tienen mapa
   (parte caída en `degraded` o cabina sin mapa), se continúa y el servidor asigna. Cambiar de cabina suelta los asientos de ese tramo.
9. **Efectos y arranque en frío.** Las operaciones con efectos nunca pasan por `ReadRunner`. Solo se repiten solas ante un 503 `warming` del BFF (que no envió nada al Gateway), con la misma clave.
10. **Iniciar sesión para comprar.** `PurchaseSession.AwaitingLogin` recuerda la oferta elegida; al iniciar sesión la app vuelve a ella. «Atrás» en Acceso lo cancela.
11. **Estado de la compra en memoria; lo persistente son las claves.** `PurchaseIntents` guarda `{firma, clave, correlationId}` por acción **antes** de enviar (`IPreferenceStore`; vaciar = cerrar la
    intención). La firma son los datos enviados: otros datos ⇒ otra clave.
12. **El 502 de reemplazo de `guardOutput`** (O8.2 de MOVIL #8) ahora se valida contra `ErrorEnvelope` y el esquema de su operación; si ni así cumple, sale **sin cuerpo**.

## Consecuencias
- Sin cambios en servicios, `contracts/openapi/` ni Booking (REGLA A, diff vacío; `movil-verify.ps1` paso 5).
- Si el Gateway deja de deduplicar por clave, las decisiones 1 y 2 de recuperación dejan de ser seguras: la prueba contra el Gateway real (`docs/dev/movil-pruebas-manuales.md`, punto 2) lo vigila.
- Un riesgo aceptado: el estado de la compra se pierde si Android mata la app; las claves de las operaciones **inciertas** persisten (solo se cierran con un resultado definitivo), así que repetir esa misma operación con los mismos datos reutiliza su clave y no duplica. Retomar una compra a medias tras cerrar la app no está soportado (se vuelve a elegir; la retención vieja vence sola).
