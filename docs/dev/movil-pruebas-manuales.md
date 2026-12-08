# Comprobaciones en el teléfono — frente móvil

Las ejecuta el humano con el APK de la rama (o del release), el teléfono por USB y, según el caso, el BFF local o el desplegado. **No se cambian ajustes del
teléfono.** Cada entrega añade su lista aquí; cada punto dice qué dato usar y qué debe pasar.

## M2 — La compra (una sola lista)

**Antes de empezar**

- BFF: el de la rama. Para probar **antes** de desplegar, el BFF local contra el Gateway real (`adb reverse tcp:4100 tcp:4100`; `BffBaseUrl = http://localhost:4100`).
  El BFF desplegado no tiene las rutas de la compra hasta que la auditoría de código apruebe, se fusione y el humano lo despliegue (una sola vez).
- Cuenta: una cuenta **verificada** de pruebas (la misma que se usa en la web de pruebas). El Gateway real está en Render: la primera llamada puede tardar hasta un minuto
  («Estamos despertando el servicio»): es una espera, no un error.
- Búsqueda: **UIO → GYE**, ida, **1 adulto**, una fecha entre **7 y 20 días** adelante (hay vuelos de FP). Cabina «Cualquiera».
- Datos del pasajero (sirven en el entorno de pruebas; no son de una persona real): nombres **Ana María**, apellidos **Pérez Vera**, nacimiento **1990-03-14**
  (el campo pide **año, mes y día**: escribe `19900314` y los guiones se ponen solos), género **Femenino**, nacionalidad **Ecuador**, tipo **Cédula de identidad**,
  número **`1712345678`**, correo el de la cuenta, teléfono **Ecuador (+593)** `987654321`.
- Pago: es **simulado** (sin tarjeta). No hay escenarios de prueba en el APK de producción.

### 1. Compra completa contra el Gateway real

1. Con sesión iniciada, busca el viaje y toca **Elegir** en una oferta.
2. En «Elige tu tarifa y tus asientos» cambia de tarifa (la elegida se marca con borde azul), elige **un asiento libre** en el mapa (los apartados u ocupados no se eligen) y
   toca **Continuar a datos de pasajeros**. Debe aparecer el **cronómetro** con ~15 minutos.
3. Completa los datos del pasajero con los de arriba y toca **Continuar al pago**.
4. En **Pago** el total es el que fijó el servidor (el de la oferta con tus tarifas). Escribe el titular (por omisión: el nombre del pasajero) y toca **Pagar**.
5. **Debe pasar:** pantalla «¡Reserva confirmada!» con el **código de reserva (PNR)**, el vuelo con las horas **de cada aeropuerto** (no UTC), el pasajero con el documento
   **enmascarado** (`*******678`) y el total. El mismo PNR aparece en la web («Mis reservas»).
6. Anota el PNR y la hora aproximada.

### 2. Reintento con la misma clave: no duplica

1. Repite hasta el **Pago** (una compra nueva).
2. Con el BFF **local**: **detén el BFF por su puerto** (nunca todos los procesos de Node) justo antes de tocar **Pagar**; sin cambiar ningún ajuste del teléfono.
   Debe salir «No pudimos confirmar si tu compra se realizó. No vuelvas a pagar…» (no puede consultar el estado) y **no** ofrece pagar de nuevo.
3. Vuelve a iniciar el BFF y toca **Verificar mi compra**. (Si el corte ocurre **después** de que el servidor aplicó la compra, la verificación devuelve la reserva original; si
   ocurre **antes**, la app dice que no se realizó y ofrece **Reintentar** con la misma clave.)
4. **Debe pasar:** una **sola** reserva con un solo PNR (compruébalo en «Mis reservas» de la web: no hay dos para esa compra). En los registros del BFF el reintento lleva la
   **misma** `Idempotency-Key` (el valor no se imprime; se ve que `POST /mobile/v1/bookings` se repite con el mismo `correlationId`).

### 3. Vencimiento de la retención

1. Llega a **Datos de los pasajeros** y **espera** a que el cronómetro llegue a `00:00` (~15 min), sin tocar nada. (Con el BFF local puedes acortar el TTL del Gateway
   de pruebas si lo tienes configurado; si no, espera.)
2. **Debe pasar:** al llegar a cero la app **consulta al servidor** y, al confirmarlo, muestra «Tu selección venció.» con **Volver a buscar**. **No** reintenta sola y **no**
   deja pagar. Al tocar **Volver a buscar** vuelve al buscador con tus criterios.

### 4. Comprar sin sesión: pide iniciar sesión y vuelve a la oferta

1. **Cierra sesión** (o instala sin sesión). Busca UIO → GYE (la búsqueda sigue siendo pública) y toca **Elegir**.
2. **Debe pasar:** se abre **Acceso**. Inicia sesión.
3. **Debe pasar:** la app vuelve **a la oferta elegida** («Elige tu tarifa y tus asientos»), no al buscador vacío. Si en cambio tocas «atrás» en Acceso, vuelve al buscador y,
   al iniciar sesión más tarde desde la cabecera, **no** salta a una compra vieja.

**Pasa/No pasa:** anota el resultado de cada punto en la bitácora de la auditoría de despliegue. Un fallo en 1 o 2 bloquea el despliegue.

## M1 — Búsqueda y acceso

Se verificaron en la auditoría MOVIL #8 (PKCE, arranque en frío y búsqueda); no hay lista nueva.
