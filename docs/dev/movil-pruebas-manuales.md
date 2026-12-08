# Comprobaciones en el teléfono — frente móvil

Las ejecuta el humano con el APK de la rama (o del release), el teléfono por USB y, según el caso, el BFF local o el desplegado. **No se cambian ajustes del
teléfono.** Cada entrega añade su lista aquí; cada punto dice qué dato usar y qué debe pasar.

## M3 — Mis viajes, postventa, estado de vuelo, check-in y pases (una sola lista)

**Quién la corre.** ✅ = ya la corrí yo (Claude) en el Samsung A042M con el BFF local por el puerto 4100 contra el Gateway real (resultado en `docs/dev/progress/2026-12-08_dev_M3_1.md`; capturas
sin datos reales en `docs/dev/evidencia/M3-visual/`). 👤 = la corres tú: necesita una **segunda cuenta**, tu **contraseña** o **tiempo** (una salida a menos de 48 h, 1 h tras llegar, etc.).
Antes de empezar, lo mismo que en M2 (BFF local de la rama, cuenta verificada, `adb reverse`). Compra una reserva de prueba UIO → GYE si la cuenta no tiene (pasajero ficticio de M2).

| # | Qué hacer | Qué debe pasar | Quién |
|---|---|---|---|
| 1 | Menú → **Mis viajes** | Lista paginada con código, ruta, fecha, estado y total. Pestaña **Próximas** resaltada. «Ver más» solo si hay más páginas. | ✅ |
| 2 | Tocar **Pasadas** y **Canceladas** | Cada una pide al servidor su filtro; vacío → «Aún no tienes viajes pasados» / «No tienes reservas canceladas». | 👤 (la cuenta no tiene pasadas) |
| 3 | Buscar por código: `ab` · `PPE2DM` | `ab` → «El código debe tener entre 4 y 12 letras o números» sin llamar al servidor; el código real → esa reserva; uno que no existe → «No encontramos reservas con ese código». | 👤 en el teléfono (cubierto por pruebas automáticas) |
| 4 | Abrir una reserva | Detalle: estado, total, itinerario con estado de cada vuelo, pasajeros con documento enmascarado y asiento, **solo** los botones que el servidor ofrece. | ✅ |
| 5 | Detalle → **Ver estado del vuelo** / Menú → **Estado de vuelo** | Estado y horas del vuelo (E05) con el vuelo y la fecha ya escritos; número inválido → mensaje sin llamar. | ✅ la consulta · 👤 la validación en el teléfono (cubierta por pruebas) |
| 6 | **Gestionar** → equipaje: **Agregar** 1 maleta | «Equipaje agregado.» y «Ya tienes 1 de N» sube en uno. Una sola vez (no duplica). | ✅ |
| 7 | Gestionar → asientos: escribir `1x` y confirmar | «Escribe el asiento como fila y letra» sin llamar. Con un asiento libre (p. ej. `12B`) → «Asientos cambiados.»; ocupado → mensaje del servidor. | 👤 (la validación está cubierta por pruebas; el cambio real consume un asiento) |
| 8 | Gestionar → fecha: escribir una fecha, **Cotizar cambio**, esperar a que venza, **Confirmar** | Con la cotización vencida: «La cotización venció. Cotiza de nuevo» y la oferta desaparece; **no** se confirma. Vigente → «Fecha cambiada.» | 👤 (hay que esperar el vencimiento) |
| 9 | Gestionar → **Ver cotización de cancelación** | Reembolso o «no es reembolsable» + penalidad y la hora de vencimiento **en hora del teléfono**. | ✅ |
| 10 | **Confirmar cancelación** | «Tu reserva fue cancelada.»; la reserva pasa a Canceladas y deja de ofrecer acciones. | 👤 (cancela una reserva de prueba; también libera el tope de reservas activas) |
| 11 | **Check-in** fuera de ventana | «El check-in no está disponible todavía.» (mensaje del servidor), sin botón de reintento ciego. | ✅ |
| 12 | **Check-in** dentro de ventana (salida a menos de 48 h) | «Hacer check-in» → pases con asiento, grupo, puerta y **QR**; el lector del teléfono lee EXACTAMENTE el código del pase. | 👤 (necesita una salida cercana) |
| 13 | Con pases ya vistos: **modo avión** → **abrir la app** → Inicio, Mis viajes o el Detalle | Sin red, en cada una de las tres aparece **«Pase guardado en este teléfono»** con la reserva; al tocarlo, «Sin conexión: se muestran los pases guardados en este teléfono» con el QR (H6 de MOVIL #17). La app abierta sin red no se puede simular sin modo avión: **solo tú** (no puedo activarlo sin cambiar ajustes). | 👤 |
| 14 | **Cerrar sesión** y entrar con **otra cuenta** | Los pases guardados desaparecen; Mis viajes no muestra nada de la primera cuenta; abrir el id de una reserva de otra cuenta da «No encontramos esta reserva». | 👤 (segunda cuenta) |
| 15 | Cortar el BFF justo al agregar equipaje o cancelar | «No pudimos confirmar si se realizó… toca Verificar»; **Verificar** consulta el estado y dice «Sí se realizó» o «No se realizó» (con «Descartar»); nunca pide pagar de nuevo. | 👤 (como la prueba 2 de M2) |
| 16 | Dos cuentas con una operación sin confirmar | Al volver a la primera cuenta la operación sigue sin confirmar y bloquea las demás de esa reserva hasta verificar o descartar. | 👤 |
| 17 | Compra aplicada con el servidor cortado, reiniciar la app | Al abrir la app (o al intentar otra compra) se abre **el detalle de la reserva encontrada** (no una «Confirmación» vacía), y también aparece en **Mis viajes** (se busca por la retención, sin datos guardados). Necesita una cuenta por debajo del tope de reservas activas; no pude provocarlo desde `adb` sin una compra real con corte justo en `POST /bookings`. | 👤 (H9 de MOVIL #17) |
| 18 | Con un pase guardado, **cancelar** la reserva (o que el servidor la cancele) y abrir **Check-in** con red; después **modo avión** y abrirlo otra vez | Con red la pantalla no muestra pases y el guardado se borró en ese momento; sin red **no** vuelve a mostrar el QR (H7). | 👤 |
| 19 | Perder la respuesta de **equipaje** (BFF cortado) y, antes de verificar, intentar **cancelar** o **cambiar asientos** de la MISMA reserva | La app no envía nada: «Tienes una operación sin confirmar en esta reserva. Verifícala antes de hacer otra» (H1). Otra reserva sí puede operar. | 👤 |
| 20 | Dejar pasar el vencimiento de la cotización de cancelación o de fecha mientras el BFF «despierta» (primera llamada tras un rato) y confirmar | No se envía la cotización vencida: «La cotización venció. Pídela de nuevo.» (H3); tras cotizar de nuevo y confirmar, se aplica una sola vez. | 👤 |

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

### 2. Corte del BFF ANTES y DESPUÉS de que el servidor aplique la compra; «Verificar mi compra»

Se hace **dos veces** (2a y 2b) con una compra nueva cada vez, BFF local. **Detén el BFF por su puerto** (nunca todos los procesos de Node); no cambies ajustes del teléfono.

**2a — corte ANTES de aplicarse.** 1. Llega al **Pago**. 2. Detén el BFF por su puerto y toca **Pagar**. 3. **Debe pasar:** «No pudimos confirmar si tu compra se realizó. No vuelvas a pagar…», **Pagar deshabilitado** y **Verificar mi compra** visible. 4. Vuelve a iniciar el BFF y toca **Verificar mi compra**. 5. **Debe pasar:** la app consulta el estado y dice que la compra **no se realizó**, con **Reintentar** habilitado (misma clave). Toca **Reintentar**: sale la confirmación con **un solo PNR**.

**2b — corte DESPUÉS de aplicarse.** 1. Nueva compra hasta el **Pago**. 2. Toca **Pagar** y, **en cuanto el BFF registre `POST /bookings` en curso**, detenlo por su puerto (o usa un Gateway lento) para que la respuesta no llegue. 3. **Debe pasar:** «no confirmada», sin poder pagar de nuevo. 4. Reinicia el BFF y toca **Verificar mi compra**. 5. **Debe pasar:** la app muestra la **reserva original** (mismo PNR que en la web «Mis reservas») y **no** crea otra.

En ambos: en los registros del BFF, los reintentos llevan el **mismo** `correlationId`; el valor de la clave no se imprime. **Falla** si aparecen dos reservas, si Pagar queda habilitado en «no confirmada», o si «Verificar mi compra» no hace nada.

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

### 5. Dos cuentas: otra cuenta no ve la compra de la primera (H5)

1. Con la **cuenta A**, llega a **Datos de los pasajeros** y rellena nombre, documento y fecha. 2. Provoca la pérdida de sesión (cierra sesión desde otro dispositivo o espera a que la renovación sea rechazada) y toca **Continuar al pago**: la app abre **Acceso**. 3. Inicia sesión con la **cuenta B** (distinta). 4. **Debe pasar:** la app vuelve al **buscador**, **sin mostrar** nada de la cuenta A (ni el borrador ni la selección). 5. Repite 1–3 pero inicia sesión con la **misma cuenta A**: **debe pasar** que vuelva a **Datos de los pasajeros** con los datos que ya había.

### 6. Matar la app con el pago sin respuesta y volver a elegir LA MISMA oferta (H1 de MOVIL #12)

Necesita una cuenta **por debajo del tope de reservas activas** (el Gateway responde 429 `WEB_ACTIVE_BOOKINGS_LIMIT` al llegar al límite; cancela reservas de prueba en la web antes). BFF local; detén el BFF **por su puerto**.

1. Llega al **Pago** de una oferta. Toca **Pagar** y, **en cuanto el BFF reciba `POST /bookings`**, detén el BFF por su puerto (o usa un Gateway lento) para que la respuesta no llegue. 2. **Debe pasar:** «no confirmada» y sin poder pagar de nuevo. 3. **Mata la app** (cerrarla desde recientes o `adb shell am force-stop app.gabatair.mobile`), reinicia el BFF y **ábrela**. 4. **Debe pasar (en los registros del BFF):** lo **primero** que hace la app es `GET /holds/{holdId}` con el hold **original**; si la compra se aplicó, aparece el aviso «Tu compra anterior sí se realizó…» y **no** hay `POST /holds` ni `POST /bookings`; si no se aplicó, `DELETE /holds/{holdId}` (se libera) y la app queda libre. 5. Busca y **elige la misma oferta**: ahora sí se retiene una nueva. **Falla** si hay una segunda reserva, un `POST /holds` antes del `GET` del hold original, o un `POST /bookings` con clave nueva.

### 7. Dos cuentas con el pago en curso (H3 de MOVIL #12)

Necesita **dos cuentas** verificadas (A y B) y un Gateway lento (o detener y reanudar el BFF para retrasar la respuesta).

1. Con **A**, llega al **Pago** y toca **Pagar**; mientras `POST /bookings` sigue en curso, **cierra sesión** y entra con **B**. 2. Deja que llegue la respuesta tardía de A. 3. **Debe pasar:** B **no** ve la pantalla de confirmación ni el código de reserva ni los nombres de A; B queda en el buscador. 4. Vuelve a entrar con **A**: la app **consulta el estado** de esa compra (la intención de A sigue guardada, sin datos personales) y, si se aplicó, avisa que sí se realizó. **Falla** si B ve algo de A.

**Pasa/No pasa:** anota el resultado de cada punto en la bitácora de la auditoría de despliegue. Un fallo en 1, 2, 5, 6 o 7 bloquea el despliegue.

## M1 — Búsqueda y acceso

Se verificaron en la auditoría MOVIL #8 (PKCE, arranque en frío y búsqueda); no hay lista nueva.
