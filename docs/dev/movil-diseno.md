# M0 — Diseño de la app Android (.NET MAUI) y de su BFF móvil

- Estado: **propuesta de diseño, a la espera de decisiones del humano** (§8). No hay código ni proyectos en esta entrega.
- Fecha: 2026-11-24 · Rama: `feat/movil-diseno` (desde `main`, `449e117`) · Bitácora: `docs/dev/progress/2026-11-24_dev_M0_1.md`
- ADR propuestos (estado «Propuesto»): `ADR-M0-01` … `ADR-M0-06` en `docs/dev/adr/`.
- Fuentes leídas: `contracts/openapi/vuelos-openapi-v2.yaml` (solo como contexto; no se toca), `docs/audit/context/PLAN.md` (§1.5, §4), `AGENTS.md`, `platform/web`, `platform/graphql`, `platform/api-gateway`, `packages/{graphql-schema,design-tokens,brand,format,shared,session}`, ADR F12c-02, F12c-03 y F12b1fix-05, `docs/dev/f12c0-diseno-front.md`, `docs/dev/f12c1-graphql-despliegue.md`, `BACKLOG.md`.

**Arquitectura objetivo:** `App MAUI (Android)` → `BFF móvil` (REST `/mobile/v1`) → `API Gateway` (`/api/v2/vuelos`) → `ESB` → microservicios. Supabase (Auth) se habla directamente desde la app para las credenciales; el BFF nunca ve una contraseña.

## 0. Resumen ejecutivo

1. **El BFF no inventa servidor nuevo.** Hace para la app lo que hoy hace `platform/graphql` para la web: valida el JWT de Supabase con su JWKS, reenvía el mismo token al Gateway con las mismas cabeceras y traduce errores. Cambia la forma (REST pequeño, por pantalla) y añade tres agregadores.
2. **Cero cambios de servidor en M1–M4 si se usa el canal WEB** (opción A de D1). El canal `MOBILE` es posible pero exige una entrega de servidor propia, con su auditoría y su verificación de la regla A.
3. **Una sola fuente por tema, con prueba que obliga a cumplirla:** tokens de diseño (`design-tokens/tokens.ts` → archivo XAML generado y comprobado), reglas de pasajeros (`shared/passenger-rules.ts` → vectores de conformidad JSON que la versión C# debe pasar) y contrato BFF↔app (un OpenAPI propio, con ejemplos que usan ambos lados).
4. **La lógica de la app vive en una biblioteca .NET sin MAUI** (`FlightPlatform.Mobile.Core`), probada con xUnit en el escritorio, sin emulador. La interfaz es una capa fina.
5. **Pensado para poca memoria:** el APK se compila en GitHub Actions (el repositorio es público), la app se prueba en un teléfono por USB con `adb reverse`, y el emulador no se usa.
6. **Entregas M1–M5** (§6), cada una auditable con las pruebas de su criterio de aceptación.

---

## 1. Inventario de funciones de CLIENTE de la web

Convenciones: `GW` = `/api/v2/vuelos` en el API Gateway (Render). Las operaciones GraphQL salen de `packages/graphql-schema/operations/operations.graphql` y las rutas de `platform/graphql/src/application/resolvers.ts`. Rutas web de `platform/web/src/app/App.tsx`. **Excluido por completo: todo lo de `admin/*`** (`/admin`, `adminFlights`, `adminFares`, `adminBookingByPnr`, `adminCheckIn`, `createFlight`, `flightOperations`, `promotion*`, `adminWebBookings`, `adminBoardingPasses`, `adminAircraftCatalog`, `updateFlightStatus`, `upsertFare`, `openFlightForSale`, y todo `/api/admin/v1`).

### 1.1 Búsqueda de vuelos, ofertas y tarifas

| Aspecto | Detalle |
|---|---|
| Pantallas web | `/` (inicio con buscador, rutas destacadas por origen con fotos), `/resultados` (lista de ofertas), `/oferta/:offerId` (tarifas por cabina y mapa de asientos) |
| GraphQL | `searchFlights(input)`; `seatMap(offerId, segmentId)` |
| Gateway | `POST GW/search` (obligatoria `X-Device-Fingerprint`; sin token); `GET GW/offers/{offerId}/seatmap?segmentId=` (pública, incluye asientos `HELD`) |
| Datos | Una oferta trae `itineraries[].segments[]` y `pricingOptions[]` por cabina (`fareBrand`, `availableSeats`, `fareRules`, `baggageAllowance`, `extraCheckedBaggagePrice`, `pricePerPassengerType`). **No existe un endpoint «oferta por id»**: la oferta solo vive en la respuesta de la búsqueda. |
| En móvil | Se conserva el flujo. La oferta seleccionada la guarda la app (en memoria y en el estado de navegación) y la manda al BFF solo por `offerId` + `segmentIds`. Las fotos de rutas destacadas se reducen a una fila corta (no un «hero» a pantalla completa). |

### 1.2 Mapa de asientos
Un mapa por segmento (`SeatMap { segmentId, cabins[{ cabinClass, rows[] }] }`); estados libre, apartado (`HELD`), ocupado, elegido; la web nunca comunica el estado solo por color (tokens `seat*`). La selección viaja en `holdOffer.seats` (`assignedSeats`), a lo sumo un asiento por pasajero que ocupa asiento (los infantes no). En móvil: cuadrícula virtualizada (`CollectionView` con `GridItemsLayout`), leyenda con icono + texto, descripción TalkBack por asiento (§3.6). **Conviene distinto:** gesto de zoom no necesario (un avión de ~150 asientos cabe en 6 columnas); selección con un toque y confirmación en una hoja inferior.

### 1.3 Formulario de pasajeros
| Aspecto | Detalle |
|---|---|
| Pantalla web | `/compra/pasajeros` (`PassengersPage`), `FilteredField`, `CountryCombobox`, `PhoneField`, `DateField` |
| Reglas | `packages/shared/src/passenger-rules.ts` (nombres 1–50, patrón Unicode, documento alfanumérico 5–20, email, teléfono E.164, edad por tipo INFANT 0–1, CHILD 2–11, YOUTH 12–17, ADULT ≥ 18, conjunto: ids únicos, infante con adulto distinto y sin asiento, conteos). Teléfono con `libphonenumber-js/min` (ADR F12b1fix-05 pt. 13). Reglas **solo de interfaz** (B-007, B-009): cédula ecuatoriana = 10 dígitos; nacimiento de hoy−125 años a hoy; vencimiento de hoy a hoy+15 años. Reglas del Gateway que la web adelanta: pasaporte en vuelos internacionales; vigencia del documento al último vuelo. |
| Filtrado | Al teclear y al pegar (teléfono y cédula solo dígitos, nombres solo caracteres válidos, pasaporte mayúsculas sin tildes); lo bloqueado se avisa con ayuda breve en región `status`. |
| Selectores | País/nacionalidad: lista única `packages/shared/src/countries.ts` (≈230 países, ISO-2, nombre en español, código de marcación). Banderas: SVG de `flag-icons` (MIT). |
| Fechas con rango | Nacimiento y vencimiento con rango bloqueado. |
| Errores del servidor | `VALIDATION_FAILED` con `invalidParams` `passengers.<i>.<campo>` + `reason` ∈ {`REQUIRED`, `INVALID_FORMAT`, `OUT_OF_RANGE`, `AGE_NOT_ALLOWED_FOR_TYPE`, `DUPLICATED`, `INCONSISTENT`}; se muestran en su campo (`purchase/server-errors.ts`). |
| En móvil | Una pantalla por pasajero con indicador «Pasajero 2 de 3» (un formulario largo en móvil abruma). Banderas: **emoji de bandera** derivado del ISO-2 (Android 8+ lo dibuja de serie; la web no podía por Windows), así no se empaquetan 270 SVG. `DatePicker` nativo con `MinimumDate/MaximumDate`. Selector de país: página modal con búsqueda sin tildes. Validación al salir del campo y al continuar; resumen y foco al primer error. |

### 1.4 Pago simulado y confirmación
| Aspecto | Detalle |
|---|---|
| Pantallas web | `/compra/pago` (`PaymentPage`, con temporizador del hold `HoldTimer`), `/reservas/:id/confirmacion` |
| GraphQL | `holdOffer(input, idempotencyKey)`, `hold(holdId)`, `releaseHold(holdId)`, `createBooking(input, idempotencyKey)`, `issueTickets(bookingId)` |
| Gateway | `POST GW/offers/hold`, `GET GW/offers/hold/{id}`, `DELETE GW/offers/hold/{id}`, `POST GW/bookings` (201 = completada, 202 = pendiente), `POST GW/bookings/{id}/tickets` |
| Reglas | El pago es **simulado**: la web muestra tarjeta/transferencia/billetera pero **no pide datos de tarjeta**; manda `paymentReference` `pay_ok_*` (o escenarios de rechazo/pendiente solo si `VITE_TEST_PAYMENT_SCENARIOS` y no es producción). El canal lo decide el Gateway por el token (nunca `paymentChannel`, `provider` ni `salesChannel` desde el cliente). Topes del canal WEB: 5 reservas activas y 10 pasajeros por 24 h; correo confirmado obligatorio; `WEB_PAYMENT_MODE=simulated` obligatorio. |
| En móvil | Igual. **Conviene distinto:** la referencia de pago simulada la arma el **BFF**, no la app (así el APK no contiene las cadenas «mágicas» `pay_ok_*` ni escenarios). El hold se muestra como una barra fija con cuenta regresiva; al vencer, vuelve a la oferta. La clave de idempotencia de la compra se guarda para sobrevivir a que Android mate el proceso. |

### 1.5 Mis reservas, detalle y confirmación
| Aspecto | Detalle |
|---|---|
| Pantallas web | `/reservas` (lista con filtros PNR/estado/fechas, paginación por cursor), `/reservas/:bookingId` (detalle) |
| GraphQL | `myBookings(filter, first≤50, after)`, `booking(bookingId)` |
| Gateway | `GET GW/bookings?limit&cursor&pnr&status&createdFrom&createdTo`, `GET GW/bookings/{id}` |
| Datos | Estados: `PENDING`, `PENDING_PAYMENT`, `TICKET_ISSUING`, `CONFIRMED`, `FAILED`, `CHANGE_PENDING`, `CANCELLATION_PENDING`, `CANCELLED`. Las acciones disponibles salen de las claves de `_links` (`cancel`, `check-in`, `seats`, `baggage-options`, `date-change-search`, `issue-tickets`…): **reflejan el estado, no la ventana de check-in**. Documento enmascarado (`documentNumberMasked`). Cursor opaco: se devuelve sin tocar. |
| En móvil | Lista con paginación infinita (`RemainingItemsThreshold`), tamaño de página 10 (máx. 20). El filtro por rango de fechas se simplifica a «Próximas / Pasadas / Canceladas» + búsqueda por PNR; los filtros finos quedan para la web. |

### 1.6 Postventa
| Función | Pantalla web (`AfterSalesPage`, pestañas) | GraphQL | Gateway |
|---|---|---|---|
| Equipaje extra | `BaggageTab` | `baggageOptions`, `addBaggage` | `GET GW/bookings/{id}/baggage-options`, `POST GW/bookings/{id}/baggage` (pago simulado, tope 0..3, `BAGGAGE_LIMIT_EXCEEDED`) |
| Cambio de asiento | `SeatsTab` | `seatMap`, `changeSeats` | `PUT GW/bookings/{id}/seats` (sin costo en v2) |
| Cambio de fecha con cotización | `DateTab` | `searchDateChange`, `confirmDateChange` | `POST GW/bookings/{id}/date-change/search`, `POST GW/bookings/{id}/date-change` (la oferta de cambio vence: `CHANGE_OFFER_EXPIRED`; fecha local del origen del tramo) |
| Cancelación con cotización | `CancelTab` | `cancellationQuote`, `cancelBooking(bookingId, quoteId, reasonCode, reason)` | `GET GW/bookings/{id}/cancellation-quote`, `POST GW/bookings/{id}/cancel` (la cotización vence: `QUOTE_EXPIRED`; motivo `CUSTOMER_REQUEST`/`OTHER`) |
| En móvil | Una pantalla «Gestionar reserva» con cuatro entradas (lista de acciones, no pestañas horizontales). Solo se muestran las acciones presentes en `availableActions`. Cada operación con efectos usa su `Idempotency-Key`. |

### 1.7 Check-in y pases de abordar con QR
| Aspecto | Detalle |
|---|---|
| Pantalla web | `/reservas/:bookingId/checkin` (`CheckInPage`, `QrCode`, `checkin-rules.ts`) |
| GraphQL | `checkIn(bookingId)`, `boardingPasses(bookingId)` |
| Gateway | `POST GW/bookings/{id}/check-in`, `GET GW/bookings/{id}/boarding-passes` |
| Reglas | Ventana mostrada como ayuda (abre 48 h antes, cierra 60 min antes; configurable en la web con `VITE_CHECKIN_*`); **la autoridad es el servidor** (Operations; error `CHECK_IN_NOT_AVAILABLE`). El pase trae `passengerId, segmentId, seat, boardingGroup, boardingPosition, gate (hoy vacío), barcode, barcodeType`. Hoy el servidor emite siempre `QR` (el SDL admite también `AZTEC` y `PDF417`). La web dibuja el QR en el dispositivo con `qrcode-generator` (nivel M, UTF-8, ≤ 1000 caracteres) y muestra «Código {tipo}»; el valor del pase no sale a ningún servicio externo. |
| En móvil | Es **la pantalla donde más gana el móvil**: pase a pantalla completa, brillo alto, pase disponible sin conexión (§3.6), carrusel por pasajero. Un `barcodeType` distinto de `QR` se muestra como texto con el aviso «Presenta este código en el mostrador» (no se inventa un renderizador). La impresión de la web se reemplaza por «Compartir/guardar». |

### 1.8 Estado de vuelo
`/estado` (`FlightStatusPage`) · `flightStatus(flightNumber, date)` · `GET GW/flights/{n}/status?date=` (pública). En móvil se enlaza desde el detalle de la reserva y desde Inicio (es lo que más consulta un viajero).

### 1.9 Cuenta (Supabase)
| Función | Pantalla web | Mecanismo actual (`packages/session`) |
|---|---|---|
| Registro | `/registro` | `signUp({ email, password, name, redirectTo })`, flujo **PKCE**, correo de confirmación |
| Inicio de sesión | `/acceso` | `signInWithPassword` |
| Verificación de correo | `/auth/callback` (`AuthCallbackPage`) | `exchangeCodeForSession(code)`; el claim `email_verified` de nivel superior lo agrega el hook de Supabase (ADR F12c-02 B-1.4); sin él el Gateway responde 403 `email-not-verified` |
| Recuperar / nueva contraseña | `/recuperar`, `/nueva-contrasena` | `resetPasswordForEmail`, `updatePassword` |
| Cierre de sesión | menú | `signOut({ scope: 'local' })` |
| Sesión expirada | `/sesion-expirada` | evento cuando el servidor rechaza un token que se creía vigente |
| Rol | n/a | del claim firmado `app_role` (`admin`/`customer`); `user_metadata` no cuenta |
| En móvil | Mismos casos, sin las pantallas de admin. Detalles en §3.3. |

### 1.10 Lo que NO tiene sentido en móvil o conviene distinto
| Función web | Decisión para móvil |
|---|---|
| Todo `admin/*` | **Fuera.** La app no incluye código ni rutas de administrador; el BFF no las expone (§2.6). |
| Pie de página, columnas legales, «hero» a pantalla completa | Pantalla «Acerca de» (créditos de fotos, versión, aviso de entorno de pruebas). |
| `returnTo` por URL, rutas hash | Navegación de Shell con pila; «volver a donde estaba» lo da la pila. |
| Impresión del pase | Compartir/guardar imagen del pase. |
| Banderas SVG | Emoji de bandera (sin activos). |
| Registro de `WarmUp` al cargar | Llamada ligera `GET /mobile/v1/health` al abrir la app (despierta BFF y, en `deep`, Gateway). |
| Pestañas de postventa | Lista de acciones. |
| Filtros de reservas por rango | «Próximas / Pasadas / Canceladas» + PNR. |
| Escenarios de pago de prueba | Solo en compilaciones de depuración/pruebas (§2.5). |

---

## 2. El BFF móvil

### 2.1 Qué API del Gateway consume y cómo se autentica

El BFF consume **las mismas rutas de cliente que usa GraphQL hoy** (`/api/v2/vuelos/...` de la tabla §1) y **nada más**: ni `/api/admin/v1/*`, ni `/operaciones/*`, ni `/promociones/*`, ni webhooks, ni `/events`, ni el contrato v1.

**Cabeceras hacia el Gateway** (misma política que `call()` en `platform/graphql/src/application/resolvers.ts`):

| Cabecera | Valor | Origen |
|---|---|---|
| `Authorization: Bearer <jwt>` | el token **ya validado** de la app, solo en rutas autenticadas | app → BFF → Gateway |
| `X-Correlation-Id` | el de la app si cumple `^[A-Za-z0-9._-]{1,100}$`; si falta o es raro, uno nuevo | app (UUID por intención de negocio: una búsqueda, una compra completa, una consulta) |
| `X-Request-Id` | UUID nuevo en cada salto | BFF |
| `X-Device-Fingerprint` | UUID aleatorio guardado en el dispositivo (`^[A-Za-z0-9._:-]{8,128}$`); **no es una huella real** ni lleva datos personales. Obligatoria en la búsqueda | app (creada en el primer arranque) |
| `Idempotency-Key` | UUID por intención, solo en operaciones con efectos | app (el BFF valida el formato y lo reenvía sin cambiarlo) |
| `Accept: application/json` | fijo | BFF |

**Nunca se reenvían:** `X-User-Id`, `paymentChannel`, `provider`, `salesChannel`, ni ninguna cabecera entrante fuera de la lista anterior (lista blanca, no reenvío total).

**Autenticación.** Igual que `JoseTokenVerifier` de GraphQL: el BFF valida el JWT de Supabase con **JWKS** (`jose`), solo `RS256`/`ES256`, comprobando `iss`, `aud`, `exp` (tolerancia 30 s) y `sub`, con los **mismos emisores** (`JWT_ISSUERS`) que el Gateway. Reenvía el token tal cual; el Gateway lo vuelve a validar (defensa en profundidad). El BFF **no guarda sesión ni emite tokens**. El rol se lee de `app_role` y se ignora para decidir nada de administración: ninguna ruta del BFF depende de ser admin (un administrador que usa la app opera como cliente).

**Plazos** (mismos que hoy): BFF→Gateway 8 s por llamada (`GATEWAY_TIMEOUT_MS`, como GraphQL); operación completa del BFF 10 s; cliente de la app 25 s (como `loading.timeoutMs` de la web, para absorber el arranque en frío del Gateway en Render y del BFF en Cloud Run). Mensajes de carga amable a 1,5 s y 8 s (valores de la web).

### 2.2 El CANAL: ¿WEB actual o un canal nuevo MOBILE? (decisión del humano — D1)

**Cómo funciona hoy** (ADR F12c-02, `platform/api-gateway/src/v2/web-sales.ts`): `channelFor(auth)` devuelve `BOOKING` si el token es de un socio (`clientId`) y `WEB` para **cualquier otro usuario autenticado**. El canal no se lee del cuerpo ni de cabeceras. Con `WEB`: pago simulado (`WEB_PAYMENT_MODE=simulated`, sin valor por omisión que venda), correo confirmado obligatorio (`email_verified`), topes por usuario aplicados por Reservation en la transacción de la reserva (`WEB_MAX_ACTIVE_BOOKINGS`=5 reservas no canceladas ni fallidas; `WEB_MAX_PASSENGERS_PER_DAY`=10 pasajeros en 24 h; un reintento con la misma `Idempotency-Key` no recuenta), reservas marcadas `payment_channel = WEB` y `salesChannel.partnerId = WEB_TEST` (de prueba, visibles en `GET /api/admin/v1/web-bookings`).

**Un detalle que hace la decisión menos arriesgada:** la app y el BFF **nunca envían el canal**. El diseño (endpoints, DTO, pruebas) es idéntico en ambas opciones; cambiar de A a B más adelante es un cambio solo de servidor, invisible para la app.

| | **Opción A — la app usa el canal WEB actual** | **Opción B — canal nuevo MOBILE** |
|---|---|---|
| Cambios en el Gateway | **Ninguno.** Un usuario móvil ya cae en `WEB`. | `SaleChannel` y `channelFor` aprenden `MOBILE`. **La señal no puede venir de una cabecera pública** (cualquiera podría falsearla para usar el cupo ajeno): el BFF tendría que identificarse ante el Gateway con una credencial de servicio (un secreto compartido BFF↔Gateway, en Cloud Run y Render, nunca en la app) o con un claim. Esto **enmienda el ADR F12c-02 B-1.1** («el canal lo asigna el Gateway solo por el rol del token») y exige su propio ADR. |
| Configuración | Ninguna nueva. | `MOBILE_PAYMENT_MODE`, `MOBILE_MAX_ACTIVE_BOOKINGS`, `MOBILE_MAX_PASSENGERS_PER_DAY` en `config.ts`, con validación de arranque y `scripts/ci/check-deploy-env.cjs`. |
| Reservation | Ninguno. | Enum Zod de `paymentChannel` (`BOOKING` \| `WEB` \| `MOBILE`; la columna `payment_channel` es `VarChar(16)`, «MOBILE» cabe: **verificar** que no hace falta migración), un verificador de pago `MOBILE` (como `WebPaymentVerifier`), el recuento de topes por canal (hoy cuenta `WEB`), `admin-view`, `create-reservation`, `post-sale-baggage`, `confirm-date-change`, `resume-pending`, `allocation`, el almacén Prisma. |
| API interna de admin | Ninguno. | `GET /api/admin/v1/web-bookings` y `contracts/openapi/interno/admin-v1.yaml` para mostrar/filtrar el origen (contrato interno, no el de Booking). |
| GraphQL / web | Ninguno. | La lista cerrada de `type` de error de canal (4 valores) crece si los tipos nuevos se distinguen. |
| Topes | **Compartidos** con la web: 5 reservas activas y 10 pasajeros/24 h por usuario entre web y app juntas. | Independientes (o el valor que se elija). |
| Interruptor de venta | Uno solo: apagar la venta móvil apaga la web. | Se apaga cada canal por separado. |
| Distinguir origen | No: móvil y web son «WEB_TEST». | Sí: `MOBILE_TEST`. |
| Regla A (Booking) | **Sin riesgo:** nada cambia. | **Hay que demostrar** que ningún valor nuevo llega a lo que Booking recibe: respuestas v2, eventos, webhooks y la sincronización de stock (`stock-sync`). `salesChannel` se emite como propiedad adicional del `BookingDetail`; Booking solo ve sus propias reservas, pero la prueba debe fijarlo (diff de formas v2) y la auditoría lo verifica (PLAN §1.5). |
| Esfuerzo | 0 | Una entrega de servidor «S1» (Gateway + Reservation + admin + pruebas + auditoría de código + despliegue), **antes de M2** (la compra). |
| Riesgo operativo | Un usuario que prueba mucho en la app puede agotar su cupo y quedar bloqueado también en la web. | Más superficie de cambio en servicios que hoy funcionan. |

**Recomendación (no vinculante; decide el humano): A para M1–M4**, y reabrir la decisión solo si los topes compartidos o la falta de métricas por origen molestan. Es lo más barato, no toca servicios en producción y no tiene riesgo con la regla A.

### 2.3 Catálogo de endpoints (REST, `/mobile/v1`)

Reglas comunes: JSON; cuerpos con esquema Zod estricto (se rechazan claves desconocidas); errores en el formato único de §2.4; `Cache-Control: no-store` salvo lo indicado; `X-Correlation-Id` de respuesta siempre; autenticados = `Authorization: Bearer`. **Tipo:** `PROXY` (reenvío casi directo: valida, limita y traduce errores), `BFF` (respuesta adaptada a la pantalla), `AGGREGATOR` (combina varias llamadas). **No hay reenvío comodín**: cada ruta es una entrada fija de la tabla (esto es el patrón Proxy sin riesgo de SSRF ni de exponer rutas no previstas).

| # | Ruta | Tipo | Auth | Llama a (Gateway, `GW`) | Notas |
|---|---|---|---|---|---|
| E01 | `GET /mobile/v1/health` | BFF | no | (con `?deep=1`: `GET GW/health`) | Vivo y calentamiento. `deep` tiene límite de ritmo propio. |
| E02 | `GET /mobile/v1/config` | BFF | no | ninguna | `minAppVersion`, `rulesVersion` (§3.4), `checkIn{openHours,closeMinutes}` como ayuda, `envName`, `testPaymentScenarios` (solo no producción). `Cache-Control: public, max-age=300`. |
| E03 | `POST /mobile/v1/flights/search` | BFF | no (con o sin token) | `POST GW/search` | Exige `X-Device-Fingerprint`. Respuesta adaptada: por oferta, tramos con hora local del aeropuerto y zona, precio «desde» por cabina, equipaje incluido y reglas de tarifa ya resumidos; `totalOffers`. Conserva `offerId`, `itineraryId`, `segmentId`, `fareBrand` necesarios para reservar. |
| E04 | `GET /mobile/v1/offers/{offerId}/seatmaps?segmentIds=a,b` | **AGGREGATOR** | no | `GET GW/offers/{id}/seatmap` × N (N ≤ 6, en paralelo) | Ver §2.3.1. |
| E05 | `GET /mobile/v1/flights/{flightNumber}/status?date=` | PROXY | no | `GET GW/flights/{n}/status` | `Cache-Control: public, max-age=30`. |
| E06 | `GET /mobile/v1/me` | BFF | sí | ninguna (del JWT) | `userId`, `emailVerified`, nombre. Nunca el rol de administración. |
| E07 | `GET /mobile/v1/home` | **AGGREGATOR** | sí | `GET GW/bookings`, `GET GW/bookings/{id}` × ≤ 3, `GET GW/flights/{n}/status` × ≤ 3 | Ver §2.3.1. |
| E08 | `POST /mobile/v1/holds` | PROXY | sí | `POST GW/offers/hold` | `Idempotency-Key` obligatoria. |
| E09 | `GET /mobile/v1/holds/{holdId}` | PROXY | sí | `GET GW/offers/hold/{id}` | Para reanudar tras matar el proceso. |
| E10 | `DELETE /mobile/v1/holds/{holdId}` | PROXY | sí | `DELETE GW/offers/hold/{id}` | Liberar. |
| E11 | `POST /mobile/v1/bookings` | BFF | sí | `POST GW/bookings` | `Idempotency-Key` obligatoria. La app manda `holdId` + `passengers` (+ opcional `paymentScenario` solo si `testPaymentScenarios`). **El BFF arma `payment.paymentReference`** derivándolo de la `Idempotency-Key` (mismo valor en reintentos). Respuesta `{ outcome: COMPLETED\|PENDING, booking }` según 201/202. No acepta `amount`, `paymentChannel`, `provider` ni `salesChannel`. |
| E12 | `GET /mobile/v1/bookings?cursor&limit&scope&pnr` | BFF | sí | `GET GW/bookings` | `scope` = `upcoming`\|`past`\|`cancelled` (el BFF lo traduce a `status`/fechas de contrato); `limit` ≤ 20; `nextCursor` opaco sin tocar. |
| E13 | `GET /mobile/v1/bookings/{bookingId}` | **AGGREGATOR** | sí | `GET GW/bookings/{id}`, `GET GW/bookings/{id}/boarding-passes`, `GET GW/flights/{n}/status` × ≤ 4 | Ver §2.3.1. |
| E14 | `GET /mobile/v1/bookings/{id}/baggage-options` | PROXY | sí | `GET GW/bookings/{id}/baggage-options` | |
| E15 | `POST /mobile/v1/bookings/{id}/baggage` | BFF | sí | `POST GW/bookings/{id}/baggage` | `Idempotency-Key`. El BFF arma la referencia de pago simulada (como E11). |
| E16 | `PUT /mobile/v1/bookings/{id}/seats` | PROXY | sí | `PUT GW/bookings/{id}/seats` | `Idempotency-Key`. |
| E17 | `POST /mobile/v1/bookings/{id}/date-change/quotes` | PROXY | sí | `POST GW/bookings/{id}/date-change/search` | Solo lectura, aunque sea POST: no exige clave. |
| E18 | `POST /mobile/v1/bookings/{id}/date-change` | BFF | sí | `POST GW/bookings/{id}/date-change` | `Idempotency-Key`. Referencia de pago armada por el BFF si hay diferencia a pagar. |
| E19 | `GET /mobile/v1/bookings/{id}/cancellation-quote` | PROXY | sí | `GET GW/bookings/{id}/cancellation-quote` | |
| E20 | `POST /mobile/v1/bookings/{id}/cancel` | PROXY | sí | `POST GW/bookings/{id}/cancel` | `Idempotency-Key`; `quoteId`, `reasonCode` (`CUSTOMER_REQUEST`\|`OTHER`), `reason` ≤ el límite de GraphQL. |
| E21 | `POST /mobile/v1/bookings/{id}/check-in` | **AGGREGATOR** | sí | `POST GW/bookings/{id}/check-in`, luego `GET GW/bookings/{id}/boarding-passes` | Ver §2.3.1. Sin clave (el check-in es idempotente por estado en el servidor, como hoy). |
| E22 | `GET /mobile/v1/bookings/{id}/boarding-passes` | BFF | sí | `GET GW/bookings/{id}/boarding-passes` | Pases listos para dibujar: por pasajero y tramo (`seat`, `group`, `position`, `gate`, `barcode`, `barcodeType`, nombre enmascarado). |
| E23 | `POST /mobile/v1/bookings/{id}/tickets` | PROXY | sí | `POST GW/bookings/{id}/tickets` + `GET GW/bookings/{id}` | Reintento de emisión tras un 202 (como `issueTickets`). |

**Nunca existirán en el BFF:** rutas de administrador, `/api/admin/v1/*`, `/operaciones/*`, `/promociones/*`, webhooks, `/events`, rutas v1, `X-User-Id`. Una prueba de contrato lo comprueba (§2.6).

#### 2.3.1 Agregadores: qué combinan y qué pasa cuando una parte falla

Principios: (1) **una parte es obligatoria o es opcional**; si falla la obligatoria, la respuesta es el error de siempre (§2.4); si falla una opcional, la respuesta es `200` con esa parte en `null` y una entrada en `degraded`; (2) tope de **llamadas al Gateway por llamada de la app** (≤ 8) porque el límite de ritmo del Gateway es **por `sub`** y se comparte con la web; (3) las partes opcionales tienen plazo propio (4 s, `AGGREGATE_OPTIONAL_TIMEOUT_MS`) y el total 10 s; (4) las llamadas independientes van en paralelo (`allSettled`); (5) **nunca se agrega una parte con efectos a ciegas**: solo E21 combina un efecto con una lectura, y el efecto va primero.

Forma común de la respuesta: `{ "data": { … }, "degraded": [ { "part": "flightStatus", "code": "GATEWAY_UNAVAILABLE", "retryable": true } ] }`. `degraded` es `[]` si todo salió bien. La app no interpreta HTTP para esto; lee `degraded`.

| Endpoint | Partes | Obligatoria | Opcionales | Si falla una opcional, la app muestra… | Si falla la obligatoria |
|---|---|---|---|---|---|
| **E07 `/home`** | (1) lista de reservas (`GET /bookings`, 20 más recientes por fecha de salida); (2) detalle de hasta 3 candidatas a «próximo viaje» (CONFIRMED con salida futura; se necesita la hora exacta que la lista no trae); (3) estado del vuelo del próximo tramo | (1) | (2), (3) | Sin (3): la tarjeta del próximo viaje sin estado en vivo y con «No pudimos actualizar el estado. Reintentar». Sin (2): lista de reservas activas sin cuenta regresiva ni hora. | Pantalla de error con «Reintentar»; si hay datos guardados de la última vez, no se muestran como vigentes (solo se indica «sin conexión»). |
| **E13 `/bookings/{id}`** | (1) detalle de la reserva; (2) pases (solo si CONFIRMED y la salida está dentro de la ventana de check-in mostrada; un «aún no hay pases» **no es fallo**: `passes: []`); (3) estado de cada vuelo del itinerario (≤ 4, en paralelo) | (1) | (2), (3) | Sin (2): se muestra la reserva y, en el lugar de los pases, «No pudimos cargar tus pases. Reintentar» (el botón llama a E22). Sin (3): se muestra cada vuelo con su horario programado y «Estado no disponible». | Error estándar (404 si no es del usuario, indistinguible de inexistente). |
| **E04 `/offers/{id}/seatmaps`** | un mapa por `segmentId` (la app manda los ids que ya tiene de la búsqueda; el BFF no tiene almacén ni puede reconstruir una oferta) | ninguna estricta: la compra **no exige asiento** | todos | Por segmento fallido: `seatMaps[segmentId] = null` y se ofrece «Elegir asiento después / continuar sin asiento» (la web permite continuar sin asientos). Si fallan todos, mensaje único y la compra sigue. | n/a |
| **E21 `/check-in`** | (1) `POST /check-in`; (2) `GET /boarding-passes` | (1) | (2) | Check-in hecho pero sin pases: «Listo, hiciste el check-in. Estamos cargando tus pases» con botón que llama a E22. **No se repite el check-in.** | Error estándar (`CHECK_IN_NOT_AVAILABLE`, `CUTOFF_PASSED`…); no se llama a (2). |

Cuando el límite de llamadas o de plazo impida completar una parte opcional, entra en `degraded` con `code: "SKIPPED_BUDGET"`.

### 2.4 Errores: una sola forma para la app

El BFF aplica la política de GraphQL (`platform/graphql/src/domain/errors.ts`): **nunca reenvía el cuerpo del Gateway**. Construye un error con catálogo propio de mensajes en español; el `detail` del Gateway y los `type` URL internos no salen. Solo cuatro `type` de canal WEB (lista cerrada, coincidencia exacta de la URL completa) se traducen a `WEB_ACTIVE_BOOKINGS_LIMIT`, `WEB_PASSENGERS_PER_DAY_LIMIT`, `EMAIL_NOT_VERIFIED`, `WEB_PAYMENTS_DISABLED`.

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "category": "VALIDATION",
    "message": "Revisa los datos ingresados.",
    "retryable": false,
    "retryAfterSeconds": null,
    "correlationId": "7c1f…",
    "fields": [
      { "path": "passengers.1.documentNumber", "passengerIndex": 1, "passengerId": "p2",
        "field": "documentNumber", "uiField": "documentNumber", "itemIndex": null, "reason": "INVALID_FORMAT" }
    ]
  }
}
```

- **Categorías** (como `categoryFor`): `VALIDATION` (400), `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `GONE` (410), `UNPROCESSABLE` (422), `RATE_LIMITED` (429), `UNAVAILABLE` (502/503/504 y fallos de red/plazo del propio BFF → `GATEWAY_UNAVAILABLE`), `INTERNAL`. **La categoría se decide primero por el estado HTTP y luego por el código** (un guardia heredado responde `VALIDATION_FAILED` con 401/403). El BFF conserva el estado HTTP del Gateway; la app decide por `category` y `code`, no por el estado.
- **`fields` (campo y pasajero sin pérdida).** Se parsea cada `invalidParams[].name` del Gateway (`[input.]passengers.<i>.<campo>`): `passengerIndex` = `<i>`; **`passengerId` se resuelve con el cuerpo de la propia petición** (el BFF tiene la lista de pasajeros enviada por la app; `fields` queda en el orden del formulario); `field` = el nombre del contrato (`firstName`, `lastName`, `documentNumber`, `nationality`, `documentExpiryDate`, `birthDate`, `gender`, `contact.email`, `contact.phone`, `extraBaggage.<n>.quantity`, `passengerId`, `associatedAdultId`, `assignedSeats`); `uiField` = la clave del control (`contact.email`→`email`, `contact.phone`→`phone`, la misma tabla de `purchase/server-errors.ts`); `itemIndex` = `<n>` en `extraBaggage.<n>.quantity`; `path` conserva el nombre original. Un nombre `passengers` solo (incumplimiento del conjunto) da `passengerIndex: null`. `reason` ∈ lista cerrada (`REQUIRED`, `INVALID_FORMAT`, `OUT_OF_RANGE`, `AGE_NOT_ALLOWED_FOR_TYPE`, `DUPLICATED`, `INCONSISTENT`); cualquier otro valor se descarta, como hace `safeInvalidParams` (nombres de caracteres seguros, máx. 20 entradas). El motivo **no se muestra tal cual**: la app lo traduce a su texto (igual que la web).
- **Códigos de negocio que la app lleva a un campo** (`BAGGAGE_LIMIT_EXCEEDED`, `INFANT_WITHOUT_ADULT`, `PASSPORT_REQUIRED_INTERNATIONAL`, `DOCUMENT_EXPIRED`) llegan como `code`, sin `fields`; la app los asocia a su campo con la misma tabla que la web.
- **`retryable`:** `true` solo para `UNAVAILABLE` y `RATE_LIMITED` (con `retryAfterSeconds` del `Retry-After`), y para `GATEWAY_UNAVAILABLE`; el reintento de una operación con efectos exige reutilizar la misma `Idempotency-Key` (§2.5).
- **Deriva del catálogo:** los mensajes viven hoy en `platform/graphql/src/domain/errors.ts`. El BFF empieza con su propia copia; una **prueba de deriva** (importa ambos catálogos) falla si difieren los códigos o los textos. Extraerlos a un paquete común queda en BACKLOG (no se toca `platform/graphql` en M1).

### 2.5 Ritmo, plazos, reintentos, idempotencia y caché

- **Límite de ritmo del BFF:** en memoria por instancia, como `RateLimiter` de GraphQL: públicas 60/min por `X-Device-Fingerprint` + IP real (`trust proxy` = 1); autenticadas 90/min por `sub`. Superarlo → 429 `RATE_LIMIT_EXCEEDED` con `Retry-After`. **Riesgo asumido y conocido** (igual que GraphQL §7): la huella la genera el cliente y puede cambiarse; con varias instancias el límite no es global. Es contención de abuso; la barrera real es el Gateway (por `sub`) y los topes por usuario. Se queda **por debajo** del Gateway a propósito, porque un agregador gasta varias llamadas del cupo del Gateway del mismo `sub`.
- **Reintentos:**
  - **BFF:** no reintenta nada (evita la amplificación app × BFF × Gateway).
  - **App:** reintenta **solo lecturas** (GET y el POST de búsqueda, que es de solo lectura) ante `UNAVAILABLE`/red/plazo, máximo 3, retroceso exponencial desde 500 ms con *jitter* (valores de la web: `retry { max: 3, baseDelayMs: 500 }`).
  - **Operaciones con efectos** (E08, E11, E15, E16, E18, E20, E23): **jamás se reintentan solas** (la web tampoco: `maxRetries = 0` para mutaciones). El botón «Reintentar» del usuario reutiliza **la misma `Idempotency-Key`**; el Gateway deduplica.
- **Idempotencia desde la app:** un UUID por *intención* (una compra completa, un cambio de asiento, una cancelación…), generado al abrir la intención y **guardado** (almacenamiento de la app) hasta conocer el resultado, para sobrevivir a que Android mate el proceso. Se envía en `Idempotency-Key`. Misma clave + mismo cuerpo = misma respuesta; misma clave + otro cuerpo = `IDEMPOTENCY_KEY_REUSED` (la app abre una intención nueva solo si el usuario cambió los datos). El BFF valida que sea UUID y la reenvía sin tocarla.
- **Correlación:** un UUID por intención en `X-Correlation-Id`, el mismo para todas las llamadas de esa compra.
- **Caché:** el BFF no tiene almacén compartido (sin Redis; sin costo). `no-store` en todo lo autenticado y en búsqueda y mapas de asientos (cambian con `HELD`). Públicos: E02 5 min; E05 30 s. Opcional, dentro de una instancia y solo para lecturas públicas idénticas: **coalescencia de peticiones** (una sola llamada al Gateway para N peticiones iguales simultáneas del mismo estado de vuelo). En la app: lo que se cachea sin riesgo es la configuración (E02) y el pase para uso sin conexión (§3.6); las listas con datos personales no se guardan en disco en M1–M3.

### 2.6 Seguridad

**Lo que la app nunca recibe:**

| Dato | Cómo se garantiza |
|---|---|
| Documentos completos | Se entrega `documentNumberMasked` (misma función `maskDocument` que GraphQL: solo los últimos caracteres). El número completo solo viaja de la app al BFF al comprar, nunca de vuelta. |
| Datos de otros clientes | El BFF no acepta `userId`, `owner` ni filtros por dueño: el Gateway filtra siempre por `sub` (404, nunca 403, para no revelar existencia; PLAN §2). |
| Referencias de pago | Los DTO de respuesta se construyen **con lista blanca por endpoint** (como el SDL de GraphQL filtra campos); el `paymentReference` armado por el BFF no se devuelve. |
| Campos internos del Gateway | Sin pasar el cuerpo: cada respuesta se mapea a un DTO; lo no declarado no sale. |
| Rutas y datos de administrador | Ver abajo. |

**Que el BFF no exponga rutas de administrador:** (1) la tabla de rutas es fija (no hay reenvío comodín); (2) el cliente del Gateway del BFF tiene una lista cerrada de rutas permitidas (las de §2.3) y una prueba falla si aparece `/api/admin`, `operaciones` o `promociones` en su código o en su tabla; (3) una prueba de contrato recorre las rutas registradas y comprueba que cada una está en el OpenAPI del BFF y que ninguna coincide con rutas de administración; (4) un token de administrador no desbloquea nada extra.

**Cabeceras y transporte:** solo HTTPS en producción (Cloud Run; la configuración falla al arrancar si `GATEWAY_BASE_URL` no es `https` en producción, como GraphQL); HSTS; `helmet` con `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Cache-Control: no-store`; sin `X-Powered-By`; **sin CORS** (la app nativa no lo necesita; un navegador no debe poder llamar al BFF desde otra página); cuerpo máximo 64 KB (`MAX_BODY_BYTES`); `Content-Type: application/json` obligatorio en los POST/PUT; `redirect: 'error'` en las llamadas salientes (como `HttpGateway`). En la app: `usesCleartextTraffic=false` (HTTP en claro permitido solo para `localhost` en depuración), `android:allowBackup=false` (el almacenamiento seguro cifrado con Keystore no se restaura en otro teléfono), sin registros con tokens ni datos personales.

**Logs sin PII:** misma lista de campos prohibidos que `SENSITIVE_FIELDS` de GraphQL (`documentNumber`, `email`, `phone`, `firstName`, `lastName`, `authorization`, `secret`, `paymentReference`, `variables`, `query`); se registran solo ruta (plantilla), estado, duración, `correlationId`, número de llamadas al Gateway y `sub` con hash.

**Secretos:** el BFF **no tiene secretos propios** (como GraphQL: `JWT_ISSUERS` solo contiene URLs públicas). Solo en la opción B de D1 habría un secreto de servicio BFF↔Gateway, que viviría en las variables de Cloud Run y Render y nunca en la app ni el repositorio.

### 2.7 Tecnología, pruebas y despliegue

**Recomendación: NestJS + TypeScript (adaptador Express) en `platform/mobile-bff`** (D2). Razones: coincide con el Gateway y con la arquitectura hexagonal del repositorio (D-12: `domain/` sin Nest; casos de uso y puertos en `application/`; adaptadores en `infrastructure/`); guards, pipes e interceptores encajan con límite de ritmo, validación Zod e idempotencia; se aprovechan `jose`, Zod y el estilo de pruebas Jest que ya existen. Como `platform/*` ya es *workspace* de npm, el servicio entra solo en `npm ci`, `npm run build` y el lint raíz.

| Alternativa | Ventaja | Por qué no es mi primera opción |
|---|---|---|
| **Express + Zod sin Nest** (como `platform/graphql`) | Arranque en frío más corto; menos dependencias; reutiliza casi tal cual los módulos de GraphQL | Sin DI ni guards propios: hay que armarlos a mano; el repositorio ya usa Nest para su servicio «gateway-like». Es la **segunda mejor** y razonable si el arranque en frío preocupa (se puede medir en M1). |
| **.NET minimal API** (mismo lenguaje que la app) | DTO y reglas en C# en ambos lados | La fuente de las reglas de pasajeros es TypeScript y la usa Reservation: pasarla a C# **no elimina** la duplicación, solo la mueve; añade otro runtime al CI y al despliegue. |
| **Ampliar `platform/graphql` con rutas REST** | Sin servicio nuevo | Mezcla contratos; GraphQL ejecuta **solo operaciones conocidas** y su CORS/límites son de la web; y no demuestra los patrones Proxy + BFF + Aggregator que pide la entrega. |
| **App hablando GraphQL directo** (cliente C#) | Cero servidor nuevo | No hay punto de entrada propio de la app, ni agregación, ni errores adaptados: no cumple el objetivo. |

**Estructura propuesta (sin crear aún):**
```
platform/mobile-bff/
  src/
    domain/            errores y categorías, política de agregación (obligatoria/opcional), mapeo de campos; sin Nest
    application/       un caso de uso por endpoint (E01…E23); puertos: GatewayPort, TokenVerifier, Clock, Telemetry
    infrastructure/    controladores Nest, HttpGateway (fetch), JoseTokenVerifier, RateLimiter, config, seguridad
  test/                unitarias (puerto falso del Gateway), integración (Gateway local real), contrato
  Dockerfile  package.json  tsconfig.json  .env.example
```
Variables (todas con valor por omisión seguro; nada fijo en el código): `PORT` (8080), `NODE_ENV`, `GATEWAY_BASE_URL` (obligatoria), `JWT_ISSUERS` (obligatoria, **solo `jwksUri` en producción**), `GATEWAY_TIMEOUT_MS` (8000), `OPERATION_TIMEOUT_MS` (10000), `AGGREGATE_OPTIONAL_TIMEOUT_MS` (4000), `RATE_LIMIT_PUBLIC_PER_MIN` (60), `RATE_LIMIT_AUTH_PER_MIN` (90), `MAX_BODY_BYTES` (65536), `MIN_APP_VERSION`, `CHECKIN_OPEN_HOURS` (48), `CHECKIN_CLOSE_MINUTES` (60), `TEST_PAYMENT_SCENARIOS` (`false`; no puede ser `true` con `NODE_ENV=production`, el servicio no arranca). Se declaran en `.env.example` y en `scripts/ci/check-deploy-env.cjs`, como el resto.

**Lint, pruebas y Dockerfile:** `npm run lint` (raíz, ESLint con `--max-warnings=0`); `npm run build -w @flight-platform/mobile-bff` (tsc; Jest no verifica tipos); `npx jest platform/mobile-bff --runInBand`. Dockerfile en dos etapas calcado de `platform/graphql/Dockerfile` (`node:20-slim`, usuario no root, `PORT=8080`, `CMD node platform/mobile-bff/dist/main.js`), con script de humo `scripts/ci/mobile-bff-image-smoke.sh` (arranca con `NODE_ENV=production` y comprueba `GET /mobile/v1/health`).

**Despliegue (D7):** Cloud Run, proyecto actual, `us-east1`, servicio `mobile-bff`, **mínimo 0 instancias**, máximo 2–3 (acota el gasto y la capa gratuita), 1 vCPU / 256–512 MiB, `--allow-unauthenticated` (la autenticación es de aplicación: el JWT), cuenta de servicio de ejecución propia sin roles adicionales. Workflow `.github/workflows/deploy-mobile-bff.yml` calcado de `deploy-graphql.yml`: en PR y en `main`, lint, build, `jest platform/mobile-bff --runInBand`, `npm audit --audit-level=high`, `npm run audit:policy`, humo del contenedor; **despliegue solo desde `main`** con WIF y `--update-env-vars` (no borra las variables que el humano configura una vez). Coherente con AGENTS: solo lint, build, audit y pruebas unitarias en CI; integración en local y en la auditoría. Alternativa: Render gratuito junto al Gateway, descartada como primera opción porque se duerme tras inactividad y su arranque en frío (decenas de segundos) **se sumaría al del propio Gateway**, que ya está en Render. El primer despliegue y las variables los hace el humano (`docs/dev/f12c1-graphql-despliegue.md` §2 es el modelo).

**Pruebas del BFF:**
1. *Unitarias* (CI): cada caso de uso con un `GatewayPort` falso: mapeo de cabeceras, lista blanca de respuesta, **tabla de errores** (cada código y categoría, `invalidParams` de ejemplo reales con y sin `input.`), política de cada agregador (cada parte opcional caída, plazo, tope de llamadas), idempotencia (reenvío de la clave, referencia de pago derivada y estable), límite de ritmo, configuración insegura que impide arrancar.
2. *Integración con el Gateway real local* (`npm run local:up`; **en el checkout principal y en la auditoría, no en CI**, regla de AGENTS): búsqueda → hold → compra → detalle → check-in → pases con un usuario de pruebas local (`docs/dev/f12c-pruebas-reales.md`, `scripts/local-platform/local-auth.cjs`); incluye aislamiento cliente/cliente, topes WEB, correo no verificado y que un token de administrador no abre nada.
3. *Contrato BFF↔app:* ver §4.

**Telemetría (otra fase la implementa):** `X-Correlation-Id` de punta a punta (app → BFF → Gateway → ESB, y de vuelta en la cabecera y en el cuerpo de error). Se acepta y reenvía también `traceparent` (W3C) sin interpretarlo. En el BFF queda **un puerto `Telemetry`** (`startSpan(name, attrs)`, `recordError`) con implementación vacía registrada en `infrastructure/telemetry/`, y el interceptor global de peticiones ya lo llama; cuando exista la fase de OpenTelemetry basta con proveer el adaptador (Node SDK + exportador) sin tocar casos de uso. En la app queda `ActivitySource` con el mismo nombre de operaciones y el `X-Correlation-Id` en cada llamada. Los registros del BFF son JSON de una línea con `correlationId`.

---

## 3. La app MAUI

### 3.1 Versiones, API mínima y estructura (D8, D5)

- **.NET 10 (LTS) y .NET MAUI 10**, solo `net10.0-android`. Razón: .NET 8 sale de soporte a fin de 2026 y .NET 9 es de soporte corto; .NET 10 es LTS. **Verificar al empezar M1** la versión exacta de SDK y las notas de la versión (mi información sobre el contenido preciso de .NET 10/MAUI 10 puede estar desfasada); la decisión de fondo es «la última LTS».
- **API mínima propuesta: 26 (Android 8.0 Oreo)**, `targetSdk` el que traiga la plantilla de MAUI 10 (a verificar; el que exija el destino de distribución). Razones: ≥ 97 % de los teléfonos activos aún en uso la cumplen (cifra aproximada, a verificar); canales de notificación, iconos adaptativos y *autofill* de serie; TLS y certificados de raíz actuales sin trabajo extra; emoji de bandera disponibles (Noto Color Emoji). Bajarla a 24 amplía el alcance a costa de pruebas en teléfonos viejos que no tenemos. **Lo que decide de verdad:** la versión de Android del teléfono de pruebas del humano — si es menor a 8, se baja el mínimo.
- **Solo Android.** Sin proyectos iOS, Windows ni Mac Catalyst en el `.csproj` (menos código, menos memoria al compilar).
- **Estructura** (carpeta nueva `apps/mobile`, **fuera de los workspaces de npm**; se agregará a `eslint` ignore y a `.dockerignore`/`.gitignore` los `bin/` y `obj/`):
```
apps/mobile/
  global.json  Directory.Build.props  Directory.Packages.props  nuget.config  .editorconfig
  src/
    FlightPlatform.Mobile.Core/      net10.0  — SIN MAUI: modelos, reglas de pasajeros, formato, cliente BFF,
                                      servicios (auth, sesión, intención/idempotencia), ViewModels, abstracciones
                                      (INavigation, IDialog, ISecureStore, IClock, IClipboard)
    FlightPlatform.Mobile/           net10.0-android — MAUI: App, Shell, Views XAML, Resources (estilos, fuentes,
                                      imágenes), implementaciones de las abstracciones, MauiProgram (DI)
  tests/
    FlightPlatform.Mobile.Core.Tests/  xUnit — ViewModels, reglas, formato, cliente, conformidad
  contracts/ (ver §4)  generated/ (tokens XAML, JSON de datos; ver §3.4–3.5)
```
- **MVVM con `CommunityToolkit.Mvvm`** (MIT; `[ObservableProperty]`, `[RelayCommand]`, `WeakReferenceMessenger`). Los ViewModels viven en `Core` y no conocen MAUI.
- **Navegación con Shell:** `TabBar` con **Inicio · Buscar · Mis viajes · Cuenta**; rutas registradas para las pantallas internas (`//buscar/resultados`, `…/oferta`, `…/pasajeros/{n}`, `…/pago`, `viajes/{id}`, `viajes/{id}/gestionar`, `viajes/{id}/checkin`). Una `INavigationService` en `Core` envuelve a `Shell` para probar los ViewModels sin MAUI.
- **Inyección de dependencias:** el contenedor de `MauiProgram`/`Microsoft.Extensions.DependencyInjection`; servicios en `Core` registrados por una extensión `AddMobileCore()`; vistas y ViewModels transitorios, servicios de sesión y configuración *singleton*.
- **Cliente HTTP tipado hacia el BFF:** `HttpClient` con `AddHttpClient<IBffClient, BffClient>()`; `DelegatingHandler`s: (1) `AuthHandler` (agrega el token y renueva — §3.3), (2) `CorrelationHandler` (`X-Correlation-Id`, `X-Device-Fingerprint`, `X-App-Version`), (3) `RetryHandler` solo para lecturas (§2.5), (4) `ErrorHandler` que convierte el cuerpo de §2.4 en `BffException` con `fields`. DTOs y cliente **generados** desde el OpenAPI del BFF (§4).
- **Configuración de entorno:** URL del BFF, URL de Supabase y llave pública en un `appsettings.{entorno}.json` incrustado, escrito al compilar a partir de propiedades de MSBuild. **Todo valor del APK es público.**

### 3.2 Pantallas (resumen)
Inicio (próximo viaje + reservas activas, E07) · Buscar (formulario; rutas destacadas) · Resultados · Oferta (tarifas por cabina + asientos, E04) · Pasajeros (una pantalla por pasajero) · Pago simulado · Confirmación · Mis viajes (E12) · Detalle (E13) · Gestionar (equipaje, asientos, cambio de fecha, cancelación) · Check-in y pases (E21/E22) · Estado de vuelo (E05) · Cuenta (acceso, registro, verificar correo, recuperar, cerrar sesión) · Acerca de (créditos de fotos y licencias, versión).

### 3.3 Inicio de sesión con Supabase desde Android (ADR-M0-06, D15)

**Corrección importante al planteamiento:** el *inicio de sesión con correo y contraseña* **no necesita navegador ni `WebAuthenticator`**: es una llamada directa `POST {SUPABASE}/auth/v1/token?grant_type=password` (igual que `signInWithPassword` en la web). PKCE y el esquema de redirección propio **sí** hacen falta para los **enlaces que llegan por correo** (confirmar registro, recuperar contraseña), que se abren desde el cliente de correo o el navegador y regresan a la app.

| Flujo | Mecanismo |
|---|---|
| Inicio de sesión | `grant_type=password` con cabecera `apikey: <llave publicable>`. |
| Registro | `POST /auth/v1/signup` con `code_challenge` (S256) y `redirect_to=<esquema propio>`; el *verifier* se guarda en `SecureStorage` (no basta la memoria: el usuario cambia a la app de correo y Android puede matar el proceso). |
| Confirmar correo / recuperar | El enlace del correo termina en `gabatair://auth/callback?code=…` (esquema propio). Un `IntentFilter` `BROWSABLE` en `MainActivity` lo recibe; la app llama a `POST /auth/v1/token?grant_type=pkce` con `auth_code` y `code_verifier`. Si el enlace se inició **dentro** de la app (p. ej. recuperar contraseña con navegador intermedio), `WebAuthenticator` puede usarse; el `IntentFilter` cubre el caso general (correo → app). |
| Renovación | `grant_type=refresh_token`. **Con un solo vuelo (`SemaphoreSlim`)**: Supabase rota el *refresh token* y detecta reutilización; dos renovaciones simultáneas con el mismo token pueden invalidar la sesión. Se renueva de forma proactiva cuando faltan ≤ 60 s para `exp` y una vez tras un 401 (después de eso: sesión expirada). |
| Cierre de sesión | `POST /auth/v1/logout?scope=local` con el token y se borran los datos locales (tokens, *verifier*, caché del pase). |
| Correo no verificado | El claim `email_verified` lo agrega el hook de Supabase; tras confirmar el correo hay que **renovar** el token para que lo traiga. El Gateway responde 403 `email-not-verified` → la app muestra «Confirma tu correo» con reenvío (`POST /auth/v1/resend`). |

- **Dónde se guardan los tokens:** `SecureStorage` (en Android, preferencias cifradas con clave en el Android Keystore). Solo `access_token`, `refresh_token`, `expires_at` y el *verifier* en tránsito. `android:allowBackup="false"` (si no, la copia de seguridad restauraría datos cifrados con una clave que no existe en el teléfono nuevo y rompe el acceso). Si el Keystore falla (cambió el bloqueo de pantalla), se trata como sesión cerrada, no como error fatal.
- **Qué hay que configurar en Supabase (lo hace el humano):** en *Authentication → URL Configuration → Redirect URLs*, agregar `gabatair://auth/callback` (y el de desarrollo si es distinto). En *Auth → Providers* sigue habilitado correo/contraseña; el hook de claims (`docs/dev/f11a-supabase-auth-hook.sql`) ya existe. **Verificar al empezar M1** que el GoTrue del proyecto acepta `code_challenge` en `signup`/`recover` y el canje `grant_type=pkce` con el esquema personalizado.
- **Llave pública:** solo la **publicable** (la `anon` heredada también es pública); **jamás** la `service_role` ni una secreta. Cualquier valor dentro del APK se puede extraer.
- **Esquema propio vs. App Links:** un esquema propio puede ser reclamado por otra app instalada; PKCE lo neutraliza (quien intercepte el `code` no tiene el *verifier*). Los App Links verificados (`https://…` + `assetlinks.json`) son más fuertes pero exigen un dominio propio y un alojamiento del archivo: **fuera de alcance** (sin costo); queda como mejora.
- **Cliente de Supabase (D15):** recomiendo un **cliente fino propio** sobre `HttpClient` (6 llamadas REST) en vez de `supabase-csharp` (MIT, pero arrastra Realtime, Storage y Postgrest que no se usan, con APK más grande, más superficie y más actualizaciones). Se prueba con un manejador HTTP falso en xUnit. El costo: mantener 6 llamadas.
- **Modo local:** en local hay un acceso de pruebas (`scripts/local-platform/local-auth.cjs`, ADR F12c2a-02) que firma tokens con llaves de desarrollo; el BFF local acepta ese emisor con `publicKeyFile` (solo fuera de producción). El teléfono llega al PC con `adb reverse tcp:<puerto> tcp:<puerto>` por el cable USB.

### 3.4 LAS REGLAS DE PASAJEROS: una sola fuente (ADR-M0-04, D3)

**Situación:** las reglas viven en `packages/shared/src/passenger-rules.ts` (sin importaciones ni DOM; la usa Reservation) más `libphonenumber-js` (teléfono), `countries.ts`, y las reglas **solo de interfaz** de `platform/web/src/purchase/passenger-rules.ts` (cédula de 10 dígitos, rangos de fecha). El servidor es la **autoridad** (ADR F12b1fix-05): la app adelanta, no inventa.

| Opción | Cómo funciona | A favor | En contra |
|---|---|---|---|
| **A. Portar a C# + vectores de conformidad generados desde TS** | Un script (`tsx`) ejecuta `passenger-rules.ts` sobre un conjunto de casos (válidos, inválidos, bordes de fecha, Unicode, teléfonos de varios países) y escribe `packages/shared/test-vectors/passenger-rules.v1.json` (entrada → incidencias esperadas). Una prueba Jest comprueba que el archivo está al día (falla si alguien cambia las reglas sin regenerar). Una prueba xUnit carga el mismo JSON y exige que `Core` dé idéntico resultado. | Una sola fuente real (TS); la validación al teclear no necesita red; el drift **se detecta en CI** de ambos lados | Hay un port en C# que mantener; las expresiones regulares con `\p{L}` se comportan igual en .NET pero hay que probar bordes; el teléfono necesita una biblioteca C# equivalente |
| **B. Reglas como datos desde el BFF** | `GET /mobile/v1/config` entrega constantes (largos, patrones como cadenas, rangos de edad, mensajes) y la lista de países; la app ejecuta un intérprete genérico | Cambiar una constante no exige publicar la app | La lógica (`ageAt`, infante-con-adulto, conteos) **sigue siendo código**; un intérprete de reglas es más complejo que el port; parcial |
| **C. Validación en el servidor** (`POST /mobile/v1/passengers/check`, ejecuta la función TS real) | Cero duplicación de lógica | Un viaje de red por validación (mala latencia y arranque en frío), no sirve para el filtrado al teclear, sin conexión no valida | Necesita endpoint extra; la compra ya valida en el servidor de todos modos |

**Recomendación: A, más datos generados.** (1) Vectores de conformidad como arriba, con `rulesVersion` dentro del archivo. (2) Datos **generados desde TS** a JSON incrustado en la app: lista de países (`countries.ts`), zonas de aeropuertos (`airport-zones.ts`/`airports.ts`), constantes. (3) `GET /mobile/v1/config` devuelve `rulesVersion` y `minAppVersion`: si la app es más vieja que las reglas del servidor, muestra «Actualiza la app» en vez de validar con reglas viejas. (4) La **red de seguridad** es la propia compra: lo que la app no prevea lo rechaza Reservation con `fields` (§2.4) y se muestra en el campo. (5) Teléfono: biblioteca C# de libphonenumber (`libphonenumber-csharp`, Apache-2.0, **verificar** licencia y tamaño) con vectores del TS para ~40 países; si difiere en algún borde, se anota en el vector como «aceptado» y gana el servidor. (6) Formato de dinero: se porta `formatAmount` (cadena decimal → `1.254,70`, **sin `double`**) y se prueba con los mismos vectores.

**Reglas solo de interfaz (D11):** la cédula de 10 dígitos de Ecuador y los rangos de fecha son de la web, **no del servidor** (B-007, B-009). Recomiendo incluirlos en la app por coherencia de experiencia, **marcados `scope: "ui"` en los vectores** para que nunca se confundan con reglas de negocio; si el humano prefiere que la app acepte exactamente lo que acepta el servidor, se omiten. Edad por tipo: la actual (`YOUTH 12–17`, `ADULT ≥ 18` al día de hoy en UTC); la diferencia con PLAN Q-010 sigue registrada en BACKLOG (B-002) y la app **no** la resuelve.

### 3.5 LA ESTÉTICA: la de la web, desde una sola fuente (ADR-M0-05, D4)

- **Dónde están hoy los tokens:** `packages/design-tokens/src/tokens.ts` (**única fuente**, sin APIs de plataforma): colores (marca `primary #0B2A5B`, `accent #C2410C`, superficies, texto, estados, asientos), tipografía (*Inter*, escala 12/14/16/20/24/28/32, pesos 400–700, interlineado 1,25/1,5), espaciado (4/8/12/16/24/32/48), radios (4/8/12/pill), sombras, tamaños (`control` 48, `controlSmall` 40). Un script (`scripts/generate-css.ts`) genera `tokens.css` y hay prueba de contraste (`contrast.ts`, AA). La marca provisional GabatAIR, sus textos y las fotos con crédito están en `packages/brand` (`brand.config.ts`).
- **Cómo llevarlos a MAUI: generar, no copiar.** Se agrega una **segunda salida** al mismo script generador: `apps/mobile/src/FlightPlatform.Mobile/Resources/Styles/Tokens.xaml` (un `ResourceDictionary` con `Color`, `x:Double` para espaciado, radios y tamaños, `Thickness`, nombres de fuente) y un `Tokens.cs` opcional. Los **estilos** (botón primario, secundario, campo, tarjeta, aviso, chip de estado, fila de asiento) viven en `Styles.xaml`, escrito a mano, **solo con `{StaticResource …}` a los tokens** (sin hex ni números sueltos). Dos pruebas: (1) Jest: la salida generada coincide con el archivo versionado (como ya se hace con `tokens.css`); (2) xUnit/MSBuild: un *linter* de XAML falla si encuentra `#RRGGBB` o `FontSize="…"` literal en vistas/estilos (excepto el diccionario generado). Así no pueden divergir.
- **Unidades:** 1 px de la web = 1 dp en MAUI (independientes de densidad); el texto en MAUI escala con la preferencia de tamaño de fuente del sistema (equivale a `sp`).
- **Material:** la app usa los controles nativos de Android (que en MAUI se apoyan en Material Components) con los tokens aplicados: botones de 48 dp de alto con radio 8, campos con borde `line`/`lineStrong`, tarjetas con radio 12 y sombra `card`, barra inferior en lugar de cabecera horizontal, hojas inferiores para selectores. No se pretende copiar píxel a píxel la web: **mismos colores, tipografía, espaciado, radios, iconos y tono de los textos**, forma de interacción de Android.
- **Fuentes y licencia:** *Inter* (SIL OFL 1.1; `packages/brand/assets/fonts/OFL.txt`). La web usa un único archivo variable `.woff2`; Android/MAUI necesita **TTF/OTF** y las instancias estáticas de los pesos usados (Regular, Medium, SemiBold, Bold) porque MAUI no expone los ejes de una fuente variable. Se añaden a `packages/brand/assets/fonts/` (con su OFL.txt) y se copian al proyecto en la compilación; respaldo: la fuente del sistema. Verificar que incluyen á é í ó ú ñ ¿ ¡.
- **Iconos:** la web usa **Lucide** (`lucide-react`, licencia ISC). En la app, el mismo conjunto: los SVG del subconjunto usado, como `MauiImage` con color por `IconTintColorBehavior` (CommunityToolkit.Maui, MIT) tomando el token de texto/primario. Lista de iconos única en `brand.config.ts` (`experience` ya nombra `luggage`, `map-pin`, `plane`).
- **Modo oscuro:** **la web no lo tiene** (los tokens son un solo juego claro; `logo-dark.svg` es para fondos oscuros como la cabecera). Recomiendo **solo claro** en M1–M5 (`UserAppTheme=Light`), por coherencia con la web y porque un tema oscuro necesitaría paleta nueva y su comprobación de contraste AA (D10). Queda anotado como mejora.
- **Fotos:** `packages/brand/assets/photos` (≈ 1,2 MB en total) y sus créditos en `brand.config.ts`/`CREDITS.md`. Se empaquetan como `MauiImage` (MAUI las redimensiona). **Aviso importante:** la mayoría **no es «CC BY» a secas**: son **CC BY-SA 3.0/4.0** (Cayambe, Bernard Gagnon, Padaguan, Ymblanter, Rillke, Javier Benítez) y una **CC BY 2.0** (magicmonkey). La «SA» exige atribución **y** que las adaptaciones (recortes, redimensionado) se compartan bajo la misma licencia, con aviso de que hubo cambios; la foto no «contagia» el resto de la app, pero la imagen adaptada sí debe indicarse como tal. La app tiene una pantalla **«Créditos»** (autor, licencia con enlace, fuente, «redimensionada») generada desde `brand.config.ts` (otra salida del generador) y, junto a cada foto, el crédito corto como en la web.

### 3.6 QR, pase sin conexión y accesibilidad

- **QR (D13):** la web genera el QR en el dispositivo (`qrcode-generator`, nivel M, UTF-8, ≤ 1000 caracteres, el valor exacto del `barcode`, sin prefijos). Para C#: **`QRCoder` (MIT)** en modo de **matriz de módulos** (`QRCodeData.ModuleMatrix`), dibujada con `GraphicsView` de `Microsoft.Maui.Graphics` (sin SkiaSharp ni dependencias nativas, y la misma idea que `boardingPassQr` → matriz → vista). Nivel M, codificación UTF-8, zona de silencio de 4 módulos, fondo blanco y módulos oscuros (contraste máximo; el QR no sigue el tema). Prueba: se decodifica la matriz con un decodificador de pruebas (por ejemplo `ZXing.Net`, Apache-2.0, **solo en el proyecto de pruebas**) y debe devolver exactamente el `barcode`; no se compara bit a bit con la matriz de la web (dos implementaciones válidas pueden elegir otra máscara). Valores vacíos o mayores a 1000 caracteres: solo texto, como la web. Brillo: al mostrar el pase se sube el brillo de la ventana y se restaura al salir.
- **Pase sin conexión (recomendado, M4):** al obtener los pases se guardan **cifrados** (`SecureStorage` para la clave y el contenido, que es pequeño) solo los de reservas con salida futura; se borran al cerrar sesión, al pasar la salida (+ margen) y si el servidor los invalida. La pantalla indica «Guardado en este teléfono · actualizado hace X». No se guardan documentos ni datos de contacto; el `barcode` es lo mínimo para volar (D13). Si el humano prefiere no persistir nada sensible, la alternativa es solo en línea.
- **Accesibilidad (WCAG 2.1 AA como objetivo):** TalkBack: `SemanticProperties.Description/Hint/HeadingLevel` en cada control propio; cada asiento anuncia «Fila 12, asiento A, ventana, libre»; los estados no dependen solo del color (icono + texto, como los tokens `seat*`); orden de foco lógico; `AutomationId` para pruebas. **Tamaños de texto:** nada por debajo de 12 sp (`MIN_FONT_SIZE`), se respeta la escala del sistema hasta 200 % (los diseños se envuelven, sin truncar el precio ni el estado), probado manualmente con la escala máxima. **Contraste AA:** los tokens ya pasan la prueba de contraste del paquete; la prueba se reutiliza sobre los pares usados por los estilos de la app. **Áreas táctiles ≥ 48 × 48 dp** (`size.control` = 48): una prueba xUnit sobre el diccionario de estilos comprueba `MinimumHeightRequest/WidthRequest ≥ 48` en los estilos interactivos; revisión manual con el *Accessibility Scanner* de Google en el teléfono.

### 3.7 Idioma, fechas y moneda
Español (único idioma; textos en `Resources/Strings.resx` en español para no dispersarlos; el tono y los textos de marca salen de `brand.config.ts`). Fechas y horas **en la hora local del aeropuerto** con su zona («jue 10 dic 2026 · 08:35 · hora de Quito», `packages/format/src/datetime.ts`, `airport-zones.ts`): `TimeZoneInfo` con identificadores IANA, y las zonas de los aeropuertos se generan a JSON desde TS (§3.4). La fecha de búsqueda y de cambio es la **fecha local del origen del tramo**. Moneda: importes como **cadena decimal** del contrato, formato es-EC `1.254,70` con prefijo de moneda («USD 254,78»), nunca `double`.

---

## 4. Pruebas y calidad

**Contrato BFF↔app (una fuente, dos lados).** El contrato del BFF es un OpenAPI 3.1 propio. **Ubicación propuesta: `contracts/mobile/mobile-bff-v1.openapi.yaml`** (D12), **no** dentro de `contracts/openapi/`, que AGENTS y el flujo prohíben tocar y cuyo *diff* vigila la regla A (el contrato interno de admin se agregó allí con aprobación explícita; este caso es distinto porque no lo exige nada). Acompaña `contracts/mobile/examples/*.json` (una respuesta y un error de ejemplo por endpoint, incluidos los degradados de los agregadores).
- **Lado BFF (Jest):** cada respuesta real del controlador se valida con **Ajv contra el OpenAPI** (el patrón de `ADM-API-15`) y se compara con el ejemplo; falla si el ejemplo y el código difieren.
- **Lado app (xUnit):** el cliente C# se **genera** del mismo OpenAPI (NSwag o Kiota, ambos MIT; elegir en M1 con prueba de humo); una prueba comprueba que el código generado versionado coincide con la regeneración (sin deriva) y que cada ejemplo JSON se deserializa sin pérdida y se mapea a los modelos de `Core`.

**BFF:** unitarias y de integración como en §2.7; además *pruebas de seguridad* (`*-SEC`): sin token → 401, token inválido/expirado/algoritmo `none`/HS256 → 401, token de otro `aud`/`iss` → 401, cuerpo con claves extra → 400, lista blanca de respuesta (ni `documentNumber` completo ni `paymentReference` en ninguna respuesta), el `type`/`detail` del Gateway no sale, ninguna ruta de admin, límite de ritmo, CORS ausente, y que no se registra PII (se captura la salida del registro con datos de prueba).

**App:**
- *xUnit sobre `Core`* (sin emulador, en el escritorio con `dotnet test`, ~cientos de MB): ViewModels con servicios falsos (navegación, almacenamiento seguro, cliente BFF), reglas de pasajeros (vectores), formato, política de reintentos e idempotencia (la clave se conserva entre reintentos y se renueva al cambiar los datos), renovación de sesión de un solo vuelo, traducción de `fields` a campos del formulario, tokens y estilos.
- *Interfaz razonable sin emulador pesado:* (a) **enlaces compilados** (`x:DataType` con `MauiEnableXamlCBindingWithSourceCompilation`): un enlace a una propiedad inexistente rompe la compilación; (b) el *linter* de XAML de tokens (§3.5); (c) prueba de estilos de áreas táctiles (§3.6); (d) **lista de verificación manual** en el teléfono físico por entrega (`docs/dev/movil-pruebas-manuales.md`, la crea M1): flujos, TalkBack, texto al 200 %, giro de pantalla, sin conexión; (e) opcional en M5: 2–3 recorridos con **Appium (UiAutomator2)** contra el teléfono por USB; no se recomienda antes porque exige Node, Java y el servidor de Appium además de la memoria del resto.

**Encaje en el flujo de auditoría (`docs/audit/context/flujo-cierre.md`):** auditoría de código en la rama, antes del merge, con el criterio de PLAN §4.4 (solo se rechaza por prueba de tarea o de seguridad fallida, ítem del checklist incumplido, incumplimiento de contrato o tarea no implementada). El auditor verifica en **clon limpio** los pasos del workflow de CI: `npm ci`, `npm run lint`, `npm run build -w @flight-platform/mobile-bff`, `npx jest platform/mobile-bff --runInBand`, `npm audit --audit-level=high`, imagen Docker del BFF con `PORT=8080`; y, para la app, `dotnet restore`, `dotnet test` de `Core.Tests` y la **compilación del APK en el workflow de GitHub Actions** (`mobile-ci.yml`, sobre `ubuntu-latest`, con la carga `maui-android`). La integración contra Gateway local la ejecuta el humano o el auditor en el checkout principal (regla de AGENTS). Cada entrega M1–M5 cierra con checklist, bitácora, ADR y SHA, y una **verificación de la regla A** (diff de `contracts/openapi/` vacío; ningún cambio en la forma de eventos, respuestas v2 ni webhooks). El despliegue del BFF (Cloud Run) se hace solo desde `main` tras la auditoría; la auditoría de despliegue es corta.

---

## 5. Entorno y memoria (1–3 GB libres)

**Requisitos de desarrollo de la app:** SDK de **.NET 10** (el que fije `global.json`); la carga **`maui-android`** (`dotnet workload install maui-android`; instala el paquete de Android de .NET); **JDK 17** (OpenJDK de Microsoft); **Android SDK** (plataforma del `targetSdk`, `build-tools`, `platform-tools` con `adb`; se instala con `dotnet build -t:InstallAndroidDependencies`, ~5–10 GB de disco en total); controlador USB del fabricante (o *Google USB Driver*) en Windows. Editor: **Visual Studio Code** con *C# Dev Kit* y la extensión de .NET MAUI (mucho más ligero que Visual Studio, que por sí solo ronda 1–2 GB). Para el BFF: Node 20 (`.nvmrc`), ya presente.

**Cómo probar sin el emulador:** teléfono Android por **USB** con «Depuración USB» activa: `dotnet build -t:Run -f net10.0-android` o `adb install -r app.apk`. **`adb reverse tcp:<puerto> tcp:<puerto>`** hace que `localhost:<puerto>` del teléfono llegue al PC, de modo que la app (en depuración, con HTTP en claro permitido solo a `localhost`) habla con el BFF y el Gateway locales sin Wi-Fi ni cambiar el *firewall*. Alternativa sin cable: depuración inalámbrica de Android 11+. **El emulador no se recomienda:** necesita hipervisor (Hyper-V/WHPX) y 2–4 GB para el AVD más el IDE, justo lo que no hay; si fuera inevitable, un AVD mínimo (API 30, x86_64, 1,5 GB, sin instantáneas) con **todo lo demás cerrado**.

**Dónde compilar:** el APK se compila en **GitHub Actions** (D14): el repositorio es público, así que `ubuntu-latest` es gratuito y ya trae el SDK de Android; el humano descarga el APK del *artifact* e instala por `adb`. En local se compila solo cuando hace falta, con `dotnet build -m:1 -p:UseSharedCompilation=false` y apagando después los procesos residentes (`dotnet build-server shutdown`). La mayor parte del trabajo diario (reglas, ViewModels, cliente) corre en `dotnet test` de `Core`, sin MAUI.

**Qué no correr a la vez** (estimaciones de orden de magnitud; **medir al empezar M1**):

| Proceso | Memoria aprox. | Regla |
|---|---|---|
| Docker Desktop + `local:up` (Postgres + servicios + Gateway + ESB + GraphQL + web) | varios GB | Es lo más pesado: **no** junto con una compilación de la app. Para el BFF contra Gateway real, levantar solo lo necesario o hacer la integración antes de abrir el IDE de .NET. |
| Compilación MAUI Android local (MSBuild + `javac` + `aapt2` + R8) | 2–4 GB, picos | Sola, con el IDE cerrado si se puede. |
| Visual Studio 2022 | 1–2 GB solo abierto | Preferir VS Code. |
| Emulador Android | 2–4 GB | No usar. |
| `jest` de toda la raíz (`npm test`) | alto | AGENTS: nunca `npm test` de toda la raíz; correr solo el servicio. |
| `dotnet test` de `Core` | cientos de MB | Compatible con lo anterior si no hay Docker pesado. |
| Servidores de compilación residentes (`dotnet`, `VBCSCompiler`, `MSBuild node reuse`) | cientos de MB cada uno | `dotnet build-server shutdown` al terminar; `-nodeReuse:false`. |

---

## 6. Plan de entregas

Cada entrega: rama `feat/movil-<M>-…`, un solo developer activo, ADR, bitácora, checklist de cierre, auditoría de código antes del merge, y verificación de la regla A. «NO incluye» lo deja fuera a propósito.

| Entrega | Alcance | NO incluye | Criterio de aceptación |
|---|---|---|---|
| **M1 — Esqueletos, autenticación, proxy y búsqueda** | **BFF:** `platform/mobile-bff` (config, JWT/JWKS, límite de ritmo, cliente del Gateway con lista blanca, errores §2.4, correlación), E01, E02, E03, E05, E06; OpenAPI y ejemplos; CI y Dockerfile; despliegue en Cloud Run (lo hace el humano). **App:** `apps/mobile` (Core + MAUI + pruebas), tokens generados (`Tokens.xaml`), fuentes, iconos, Shell con pestañas, **inicio de sesión/registro/verificación/recuperación/cierre**, búsqueda y resultados, estado de vuelo, «Acerca de» y créditos. Pruebas manuales en teléfono por USB. | Compra, reservas, postventa, check-in, agregadores, pase sin conexión | BFF: lint/build/jest/audit/imagen con `/health` SERVING; pruebas de seguridad (token inválido, sin rutas admin, sin PII); integración con Gateway local. App: `dotnet test` verde (vectores de tokens, cliente, sesión de un solo vuelo); APK compilado en CI; el humano inicia sesión en su teléfono y busca un vuelo real; sin hex literales (linter) |
| **M2 — La compra** | BFF: E04 (agregador de mapas), E08–E11 (+ derivación de `paymentReference`); App: oferta con tarifas y mapa de asientos, pasajeros (una pantalla por pasajero) con **reglas de conformidad** (vectores TS→C# y datos generados), pago simulado con cuenta regresiva del hold, confirmación; idempotencia persistente; errores por campo. | Mis reservas, postventa, check-in; (si D1=B: el canal MOBILE es la entrega de servidor S1 previa) | Vectores de reglas pasan en TS y en C#; compra completa end-to-end contra Gateway local (hold → reserva → confirmación) con el canal elegido; reintento con la misma clave no duplica; `invalidParams` de Reservation aparecen en el campo y el pasajero correctos; el humano compra en el teléfono |
| **M3 — Mis reservas y postventa** | BFF: E07 (inicio, agregador), E12, E13 (agregador), E14–E20, E23; App: Inicio, Mis viajes (paginación), Detalle, Gestionar (equipaje, asientos, cambio de fecha con cotización, cancelación con cotización). | Check-in y pases, pase sin conexión | Pruebas de cada agregador con cada parte opcional caída; cotizaciones vencidas manejadas (`QUOTE_EXPIRED`, `CHANGE_OFFER_EXPIRED`); acciones solo las de `availableActions`; aislamiento entre dos usuarios (404) |
| **M4 — Check-in y pases** | BFF: E21 (agregador), E22; App: check-in, carrusel de pases con QR (QRCoder), brillo, **pase sin conexión cifrado** (si D13=sí), compartir/guardar. | OpenTelemetry, notificaciones | El QR decodificado = `barcode` exacto; check-in con pases caídos no repite el check-in; pase visible sin red y borrado al cerrar sesión; fuera de ventana → mensaje del servidor |
| **M5 — Endurecimiento y entrega** | Accesibilidad (TalkBack, 200 % de texto, 48 dp, contraste) con revisión manual; modo avión y errores de red; firma del APK (clave fuera del repositorio) y flujo de descarga; guía `docs/dev/movil-guia.md`; (opcional) Appium en 2–3 flujos; ganchos de OpenTelemetry. | Tiendas de aplicaciones, notificaciones push, App Links, modo oscuro | Lista de verificación de accesibilidad firmada por el humano; APK firmado instalable; guía reproducible desde un clon limpio |

Si D1 = B, entre M1 y M2 se inserta **S1 (servidor): canal MOBILE** (ADR propio que enmienda ADR-F12c-02, cambios de §2.2, pruebas de aislamiento y de que Booking no recibe nada distinto), con su auditoría y su despliegue.

---

## 7. Riesgos y preguntas abiertas

| # | Riesgo / pregunta | Mitigación o decisión pendiente |
|---|---|---|
| R1 | **Arranque en frío acumulado:** app → BFF (Cloud Run, mínimo 0) → Gateway (Render gratuito, se duerme) → ESB → servicios | Estados de carga amables a 1,5 s y 8 s; plazo de cliente 25 s; llamada de calentamiento al abrir la app (`/health?deep=1`) y el *cron* de precalentamiento existente (`f11c-scheduler-render.md`) ampliado al BFF |
| R2 | **Cupo compartido por `sub`** en el Gateway: los agregadores gastan varias llamadas | Tope de 8 llamadas por llamada de la app; límite del BFF más bajo que el del Gateway; medir en M3 |
| R3 | **El BFF es público y la app no se puede atestar** (sin Play Integrity, cualquiera puede imitar el cliente) | Es igual que la web; la barrera real es el JWT, los topes por usuario y el límite por `sub`. Play Integrity/App Check exigen Play Store: fuera de alcance |
| R4 | **Esquema propio de redirección interceptable** | PKCE; verificar en M1 que Supabase lo admite; App Links como mejora |
| R5 | **Deriva de reglas TS↔C#** | Vectores de conformidad en CI de ambos lados + `rulesVersion` y `minAppVersion`; el servidor siempre decide |
| R6 | **Teléfono: libphonenumber en C# ≠ libphonenumber-js** (distinta versión de metadatos, «min») | Vectores por país; diferencias anotadas; gana el servidor (solo exige E.164) |
| R7 | **Fotos CC BY-SA:** la adaptación debe indicarse y compartirse igual | Pantalla de créditos generada; la licencia no se extiende al resto de la app, pero se anota la modificación («redimensionada») |
| R8 | **Pase sin conexión guarda un dato sensible** (`barcode`) | Cifrado en Keystore, solo reservas futuras, borrado al cerrar sesión; es decisión D13 |
| R9 | **Topes compartidos con la web (D1=A)** | Documentarlo; el mensaje `WEB_*_LIMIT` ya existe; reabrir D1 si molesta |
| R10 | **Versiones de .NET/MAUI y de Android** (mi información sobre .NET 10/MAUI 10 puede estar desfasada) | Verificar al empezar M1; los ADR fijan la decisión de fondo («última LTS», «solo Android», «API 26 salvo que el teléfono pida menos») y la versión exacta se registra en `global.json` |
| R11 | **Memoria del equipo** | §5; APK en CI; `Core` sin MAUI; medir y ajustar |
| R12 | **Reglas solo de la web** (cédula 10 dígitos, rangos de fecha) | D11 |
| R13 | **`email_verified` solo llega tras renovar el token** | La app renueva tras confirmar el correo; probar en M1 |
| R14 | **El BFF duplica el catálogo de errores de GraphQL** | Prueba de deriva; extraer a paquete común queda en BACKLOG |
| R15 | **Diferencia de edad (Q-010) con Booking** | Sigue en BACKLOG (B-002); la app copia la regla vigente de Reservation |
| R16 | **Sin distribución por tienda** | APK por GitHub/USB; la clave de firma la custodia el humano (D9) |
| Q1 | ¿Qué teléfono y qué versión de Android tiene el humano? | Decide D5 y D6 |
| Q2 | ¿Se usa una cuenta de Supabase de pruebas (nube) o el acceso local para probar en el teléfono? | Recomiendo local para desarrollo (`adb reverse`) y la nube para la demostración |

---

## 8. LISTA DE DECISIONES PARA EL HUMANO

Cada decisión indica las opciones, lo que implica y mi **recomendación** (no vinculante). Hasta que decidas no se escribe código.

**D1 — Canal de venta de la app**
- *A. Canal WEB actual.* Sin cambios de servidor; topes (5 reservas activas, 10 pasajeros/24 h) y un único interruptor compartidos con la web; reservas indistinguibles de las de la web; sin riesgo con Booking.
- *B. Canal nuevo MOBILE.* Topes e interruptor propios y métricas por origen; **exige una entrega de servidor S1** (Gateway, Reservation, API interna de admin, pruebas, auditoría), una credencial de servicio BFF↔Gateway y enmendar el ADR F12c-02; hay que demostrar que Booking no recibe nada distinto.
- **Recomiendo A** para M1–M4 y reabrir solo si estorba. El diseño de la app y del BFF no cambia entre A y B.

**D2 — Tecnología del BFF**
- *A. NestJS + TypeScript* (`platform/mobile-bff`): coherente con el Gateway y la arquitectura hexagonal; guards/pipes; algo más pesado al arrancar.
- *B. Express + Zod* (como `platform/graphql`): más ligero y reutiliza módulos casi sin cambios; menos estructura.
- *C. .NET minimal API:* mismo lenguaje que la app, pero no elimina la duplicación de reglas y añade un runtime.
- **Recomiendo A**; B es el plan de reserva si el arranque en frío resulta un problema (se mide en M1).

**D3 — Fuente única de las reglas de pasajeros**
- *A. Port a C# + vectores de conformidad generados desde TS* (+ datos generados).
- *B. Reglas como datos desde el BFF* (parcial).
- *C. Validación solo en el servidor* (endpoint de comprobación).
- **Recomiendo A** (con `rulesVersion`/`minAppVersion` y la compra como red de seguridad).

**D4 — Fuente única de tokens de diseño**
- *A. Segunda salida del generador existente (`tokens.ts` → `Tokens.xaml`)* con prueba de actualidad y *linter* de XAML sin valores literales.
- *B. Copiar a mano los valores a `Colors.xaml`/`Styles.xaml`.* Rápido, pero diverge.
- *C. Leerlos en ejecución desde el BFF.* Cambia la marca sin publicar, pero la app sin red queda sin estilo y complica el arranque.
- **Recomiendo A.**

**D5 — API mínima de Android**
- *26 (Android 8.0)* — recomendada.
- *24 (Android 7.0)* — más alcance, más pruebas en equipos antiguos que no tenemos.
- *29+ (Android 10)* — menos código de compatibilidad, menos alcance.
- **Recomiendo 26 salvo que tu teléfono de pruebas tenga menos** (dime su versión de Android).

**D6 — Dónde probar la app**
- *A. Teléfono físico por USB con `adb reverse`.* Poca memoria, es lo que usará el usuario real.
- *B. Emulador.* Necesita hipervisor y 2–4 GB.
- *C. Solo CI + pruebas de `Core`, y probar a mano solo al cierre.* Mínima memoria, más riesgo de sorpresas.
- **Recomiendo A**, con las pruebas unitarias de `Core` como base diaria.

**D7 — Despliegue del BFF**
- *A. Cloud Run (`us-east1`, mínimo 0, máximo 2–3)* con workflow propio y despliegue solo desde `main`.
- *B. Render gratuito.* Junto al Gateway, pero se duerme y suma arranque en frío.
- **Recomiendo A.**

**D8 — Versión de .NET/MAUI**
- *A. .NET 10 LTS + MAUI 10* — recomendada (a verificar al empezar M1).
- *B. .NET 9.* Más probado a mi conocimiento, pero de soporte corto.
- **Recomiendo A.**

**D9 — Distribución del APK**
- *A. APK firmado por GitHub Releases/USB* (sin costo; sin tienda).
- *B. Google Play (pago único de alta, revisión, políticas).* Contradice «sin costo».
- **Recomiendo A.** La clave de firma la genera y custodia el humano **fuera del repositorio**.

**D10 — Modo oscuro**
- *A. Solo claro* (como la web) — recomendada.
- *B. Claro y oscuro*: paleta nueva con su comprobación de contraste.
- **Recomiendo A.**

**D11 — ¿La app incluye las reglas solo de interfaz de la web (cédula ecuatoriana de 10 dígitos, rangos de fecha)?**
- *A. Sí, marcadas como `scope: ui`* — misma experiencia que la web; el servidor no las exige.
- *B. No:* la app acepta lo que acepta el servidor.
- **Recomiendo A.**

**D12 — Ubicación del contrato BFF↔app**
- *A. `contracts/mobile/mobile-bff-v1.openapi.yaml`* (carpeta nueva; `contracts/openapi/` queda intacta y su *diff* sigue vacío) — recomendada.
- *B. `contracts/openapi/interno/`* (como `admin-v1.yaml`): requiere tu autorización explícita porque AGENTS prohíbe tocar esa carpeta.
- **Recomiendo A.**

**D13 — Pase de abordar sin conexión**
- *A. Sí:* se guarda cifrado solo el pase de reservas futuras y se borra al cerrar sesión o tras la salida.
- *B. No:* solo en línea (más simple, nada sensible en el teléfono; sin cobertura en el aeropuerto no hay pase).
- **Recomiendo A.**

**D14 — Dónde se compila el APK**
- *A. GitHub Actions* (gratuito en repositorio público; descargas el APK) — recomendada por la memoria.
- *B. Local siempre.*
- **Recomiendo A**, con compilación local ocasional solo con el equipo despejado.

**D15 — Cliente de Supabase en la app**
- *A. Cliente fino propio* sobre `HttpClient` (6 llamadas REST) — recomendada.
- *B. `supabase-csharp`:* menos código propio, más peso y superficie.
- **Recomiendo A.**

**Siguiente paso tras tus respuestas:** crear la rama de M1 y ejecutar su plan (§6). Si D1 = B, primero S1 (servidor).
