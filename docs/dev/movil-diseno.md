# M0 — Diseño de la app Android (.NET MAUI) y de su BFF móvil

- Estado: **decisiones del humano incorporadas (2026-11-24, tras el commit `6b321f0`)**; ADR en estado **Aceptado** con las condiciones de §8. La entrega sigue siendo **solo documentación**: no hay código ni proyectos.
- Fecha: 2026-11-24 · Rama: `feat/movil-diseno` (desde `main`, `449e117`) · Bitácora: `docs/dev/progress/2026-11-24_dev_M0_1.md`
- ADR (Aceptados con condiciones): `ADR-M0-01` … `ADR-M0-06` en `docs/dev/adr/`.
- Fuentes leídas: `contracts/openapi/vuelos-openapi-v2.yaml` (solo como contexto; no se toca), `docs/audit/context/PLAN.md` (§1.5, §4), `AGENTS.md`, `platform/web`, `platform/graphql`, `platform/api-gateway`, `packages/{graphql-schema,design-tokens,brand,format,shared,session}`, ADR F12c-02, F12c-03 y F12b1fix-05, `docs/dev/f12c0-diseno-front.md`, `docs/dev/f12c1-graphql-despliegue.md`, `BACKLOG.md`, `scripts/local-platform/*` (puertos).

**Arquitectura objetivo:** `App MAUI (Android)` → `BFF móvil` (REST `/mobile/v1`) → `API Gateway` (`/api/v2/vuelos`) → `ESB` → microservicios. **La autenticación va directo de la app a Supabase y no pasa por el BFF**: el BFF solo recibe el JWT ya emitido, lo valida con la clave pública (JWKS) y lo reenvía; nunca ve una contraseña ni emite tokens.

```
                    ┌─────────────────── Supabase Auth ───────────────────┐
                    │ registro · inicio de sesión · PKCE · renovación ·   │
                    │ cierre de sesión   (solo la anon key en la app)     │
                    └───────────────▲──────────────────────────┬──────────┘
        autenticación directa       │ (sin pasar por el BFF)   │ JWKS (clave pública)
                    ┌───────────────┴──┐   Bearer JWT   ┌──────▼─────┐  lista blanca  ┌──────────┐   ┌─────┐   ┌───────────────┐
                    │  App MAUI        │ ─────────────► │ BFF móvil  │ ─────────────► │   API    │──►│ ESB │──►│ microservicios│
                    │  (Android)       │  /mobile/v1    │ Cloud Run  │  /api/v2/...   │ Gateway  │   └─────┘   └───────────────┘
                    └──────────────────┘ ◄───────────── └────────────┘ ◄───────────── │ (Render) │
                                          JSON (DTO)                      JSON          └──────────┘
```

## 0. Resumen ejecutivo

1. **El BFF no inventa servidor nuevo.** Hace para la app lo que hoy hace `platform/graphql` para la web: valida el JWT de Supabase con su JWKS, reenvía el mismo token al Gateway con las mismas cabeceras y traduce errores. Cambia la forma (REST pequeño, por pantalla) y añade cuatro agregadores y un endpoint de validación de pasajeros. Vive como **app propia del monorepo (`apps/mobile-bff`), fuera de los workspaces de npm y con su propio lock y Dockerfile**, para no tocar el `package-lock.json` de la raíz (§2.7).
2. **Cero cambios de servidor en M1–M4:** la app usa el canal WEB actual (D1 = A).
3. **Una sola fuente por tema:** tokens de diseño (`design-tokens/tokens.ts` → XAML generado y comprobado), reglas de pasajeros (**no se portan a C#**: las ejecuta el BFF con el paquete compartido; en la app solo validaciones de forma) y contrato BFF↔app (un OpenAPI propio con ejemplos que usan ambos lados).
4. **La lógica de la app vive en una biblioteca .NET sin MAUI** (`FlightPlatform.Mobile.Core`), probada con xUnit en el escritorio, sin emulador. La interfaz es una capa fina.
5. **Entorno verificado:** la compilación local con `-m:1` y la ejecución en el teléfono (Android 16, API 36) funcionaron con la plantilla MAUI; el APK entregable lo compila GitHub Actions **sin firmar** y lo firma el humano en local (§5). Sin emulador.
6. **Los arranques en frío son una espera, no un error** (BFF en Cloud Run + Gateway en Render): plazos largos, reintento y pantalla de espera (§2.8).
7. **Entregas M1–M4** (§6; reorganizadas el 2026-12-08), cada una auditable con las pruebas de su criterio de aceptación y con la «Definición de listo por endpoint» (§4.1).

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
| En móvil | Se conserva el flujo. **El buscador de la app es el de la web, con las mismas reglas (corrección de M1, 2026-11-29):** origen y destino salen de la MISMA lista de aeropuertos de la web (`AIRPORTS` de `packages/format`, sobre la tabla única de zonas de `packages/shared`; el BFF la sirve en E25), nunca texto libre; tipo de viaje solo ida / ida y vuelta / multidestino (hasta 6 tramos); pasajeros adultos, jóvenes, niños e infantes (≥ 1 adulto, un infante por adulto, **9 en total con los infantes**) y cabina (filtra lo mostrado: el servicio no busca por cabina); fecha mínima = **hoy en la zona del aeropuerto de origen**, la vuelta o un tramo no puede ser anterior al previo y **no hay fecha máxima** (la web no la tiene). Son reglas `scope: ui` (D11): la app las aplica y el BFF las vuelve a aplicar en E03 (el servidor sigue siendo la autoridad). La oferta seleccionada la guarda la app (en memoria y en el estado de navegación) y la manda al BFF solo por `offerId` + `segmentIds`. Las fotos de rutas destacadas se reducen a una fila corta (no un «hero» a pantalla completa). |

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

**Recuperación de contraseña en la app (corrección H6, auditoría MOVIL #1, 2026-12-07).** El enlace del correo vuelve a `gabatair://auth/callback?code=…`, que NO dice si es de recuperación; la app lo sabe porque ella pidió el enlace (guarda el flujo «recovery» junto al verifier PKCE, como supabase-js guarda `PASSWORD_RECOVERY`) o porque el enlace trae `type=recovery`. Con un enlace de recuperación la app canjea el código **sin abrir la sesión** (la deja solo en memoria) y abre «Define tu nueva contraseña» (ruta `newpassword`: dos campos, mínimo 8 caracteres y que coincidan, como la web); la contraseña va **directo a Supabase** con `PUT /auth/v1/user` (`{ "password": … }` y el token de esa sesión). Solo si Supabase la acepta se guarda la sesión y, al tocar «Entrar», la interfaz pasa a «con sesión». `same_password`, `weak_password` y un enlace vencido tienen su mensaje en español; la sesión de recuperación nunca se guarda en disco antes de definir la contraseña.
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

**Plazos** (mismos que hoy con el Gateway tibio; con posible arranque en frío, ver §2.8): BFF→Gateway 8 s por llamada (`GATEWAY_TIMEOUT_MS`, como GraphQL); operación completa del BFF 10 s; cliente de la app 25 s (como `loading.timeoutMs` de la web, para absorber el arranque en frío del Gateway en Render y del BFF en Cloud Run). Mensajes de carga amable a 1,5 s y 8 s (valores de la web).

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
| E01 | `GET /mobile/v1/health` | BFF | no | (con `?deep=1`: `GET GW/health`) | Vivo y calentamiento. `deep` despierta el Gateway (hasta `HEALTH_DEEP_TIMEOUT_MS`) y responde `{ bff, gateway: UP\|WARMING }`; límite de ritmo propio (§2.8). |
| E02 | `GET /mobile/v1/config` | BFF | no | ninguna | `minAppVersion`, `checkIn{openHours,closeMinutes}` como ayuda, `envName`, `testPaymentScenarios` (solo no producción). `Cache-Control: public, max-age=300`. |
| E03 | `POST /mobile/v1/flights/search` | BFF | no (con o sin token) | `POST GW/search` | Exige `X-Device-Fingerprint`. Respuesta adaptada: por oferta, tramos con hora local del aeropuerto y zona, precio «desde» por cabina, equipaje incluido y reglas de tarifa ya resumidos; `totalOffers`. Conserva `offerId`, `itineraryId`, `segmentId`, `fareBrand` necesarios para reservar. |
| E04 | `GET /mobile/v1/offers/{offerId}/seatmaps?segmentIds=a,b` | **AGGREGATOR** | no | `GET GW/offers/{id}/seatmap` × N (N ≤ 6, en paralelo) | Ver §2.3.1. **El servidor valida que cada `segmentId` existe para esa oferta (404 si no) y calcula los precios; la app nunca envía precios.** |
| E05 | `GET /mobile/v1/flights/{flightNumber}/status?date=` | PROXY | no | `GET GW/flights/{n}/status` | `Cache-Control: public, max-age=30`. |
| E06 | `GET /mobile/v1/me` | BFF | sí | ninguna (del JWT) | `userId`, `emailVerified`, nombre. Nunca el rol de administración. |
| E07 | `GET /mobile/v1/home` | **AGGREGATOR** | sí | `GET GW/bookings`, `GET GW/bookings/{id}` × ≤ 3, `GET GW/flights/{n}/status` × ≤ 3 | Ver §2.3.1. |
| E08 | `POST /mobile/v1/holds` | PROXY | sí | `POST GW/offers/hold` | `Idempotency-Key` obligatoria. **La app nunca envía precios:** el cuerpo lleva `offerId`, selecciones, conteos de pasajeros y asientos; el precio lo calcula el servidor y vuelve en `lockedPrice`. |
| E09 | `GET /mobile/v1/holds/{holdId}` | PROXY | sí | `GET GW/offers/hold/{id}` | Para reanudar tras matar el proceso. |
| E10 | `DELETE /mobile/v1/holds/{holdId}` | PROXY | sí | `DELETE GW/offers/hold/{id}` | Liberar. |
| E11 | `POST /mobile/v1/bookings` | BFF | sí | `POST GW/bookings` | `Idempotency-Key` obligatoria. La app manda `holdId` + `passengers` (+ opcional `paymentScenario` solo si `testPaymentScenarios`). **El BFF arma `payment.paymentReference`** derivándolo de la `Idempotency-Key` (mismo valor en reintentos). Respuesta `{ outcome: COMPLETED\|PENDING, booking }` según 201/202. No acepta `amount` (ni ningún importe), `paymentChannel`, `provider` ni `salesChannel`: el total lo fija el servidor desde el hold. |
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
| E25 | `GET /mobile/v1/airports` | BFF | no | ninguna (la tabla de aeropuertos de la web, copiada al compilar) | Lista de aeropuertos del buscador con su zona IANA (para «hoy» en el origen). Cacheable 1 h. Agregada en la corrección de M1 (2026-11-29). |
| E24 | `POST /mobile/v1/passengers/validate` | BFF | sí | ninguna (ejecuta las reglas compartidas en el BFF) | Validación de pasajeros (§3.4, D3). Sin efectos; no registra el cuerpo; 30/min. |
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

- **Catálogo y paridad con GraphQL (H5, auditoría MOVIL #1).** «Aplica la política de GraphQL» se COMPRUEBA con `apps/mobile-bff/test/error-catalog-parity.test.ts`, que lee `platform/graphql/src/domain/errors.ts` (sin modificarlo) y compara: (1) cada código del BFF existe en GraphQL con **exactamente el mismo texto**; (2) la categoría por estado HTTP y la traducción de una respuesta del Gateway (código, categoría, mensaje, estado, `Retry-After`) son iguales para los códigos compartidos; (3) si GraphQL agrega un código que no está ni en el BFF ni en la tabla siguiente, la prueba falla hasta decidirlo. **Diferencias intencionales (la tabla vive también en la prueba):**

| Diferencia | Código(s) | Por qué |
|---|---|---|
| Solo en el BFF | `MALFORMED_REQUEST` («La petición no es válida.», igual que `GRAPHQL_BAD_REQUEST`), `UNSUPPORTED_MEDIA_TYPE` | La capa HTTP propia del BFF (JSON mal formado, método, HTTP sin cifrar; cuerpo que no es JSON) |
| Solo en GraphQL, no aplican | `GRAPHQL_VALIDATION_FAILED`, `GRAPHQL_OPERATION_NOT_ALLOWED`, `GRAPHQL_QUERY_TOO_COMPLEX`, `GRAPHQL_PARSE_FAILED`, `GRAPHQL_BAD_REQUEST`, `GRAPHQL_TIMEOUT` | Son de la capa GraphQL |
| Solo en GraphQL, llegan con su pantalla | **Compra (M2): ya están en el catálogo del BFF** (`HOLD_*`, `SEAT_*`, `INFANT_*`, `PASSENGER_COUNT_MISMATCH`, `DOCUMENT_EXPIRED`, `PASSPORT_REQUIRED_INTERNATIONAL`, `PAYMENT_*`, `AMOUNT_MISMATCH`, `PNR_CREATION_FAILED`, `BOOKING_NOT_CONFIRMED`, `TICKET_*`, con el texto exacto de GraphQL). Postventa (M3): `BAGGAGE_LIMIT_EXCEEDED`, `FARE_NOT_CHANGEABLE`, `CHANGE_OFFER_EXPIRED`, `QUOTE_EXPIRED`, `ALREADY_CANCELLED`, `BOOKING_NOT_CANCELLABLE`, `CUTOFF_PASSED`. Check-in (M3): `CHECK_IN_*`, `BOARDING_PASS_NOT_AVAILABLE`, `FLIGHT_ALREADY_DEPARTED`, `FLIGHT_CANCELLED` | Hasta entonces un código así cae al genérico `UNKNOWN_GATEWAY_ERROR` («No pudimos completar la operación.»); al agregar cada pantalla se copia el código y su texto y la prueba obliga a sacarlo de la tabla |
| Solo en GraphQL, administración | `INVALID_STATUS_TRANSITION`, `FLIGHT_ALREADY_EXISTS`, `FLIGHT_NOT_READY`, `PROMOTION_DISCOUNT_OUT_OF_RANGE` | La app no tiene operaciones de administración |

- **Traducción CERRADA de los estados del Gateway (decisión del humano, 2026-12-07, auditoría MOVIL #3).** Ningún estado del Gateway se reenvía tal cual. **Motivo:** la app no debe depender de la semántica interna del Gateway (patrón Proxy/BFF) y el contrato no puede crecer con cada código nuevo. Una sola tabla (`classifyGatewayStatus` en `apps/mobile-bff/src/domain/errors.ts`) para todas las operaciones que llaman al Gateway:

| Gateway responde | El BFF emite | Código |
|---|---|---|
| 2xx que la operación espera | como hoy | — |
| 400, 401, 403, 404, 409, 410, 413, 422, 429 | el mismo estado (significan algo para la app) | el del catálogo (con `fields` y `Retry-After` donde corresponde) |
| 408, 504, o plazo agotado del BFF | **504** | `GATEWAY_TIMEOUT` |
| 503, o no poder conectar | **503** | `GATEWAY_UNAVAILABLE` |
| cualquier otro (1xx, 3xx, otros 4xx, 500, 501, 502, otros 5xx, 2xx inesperado) | **502** | `BAD_GATEWAY`, sin cuerpo ni detalle del Gateway |

  **Qué cuenta como cada cosa (decisiones del humano, auditoría MOVIL #4; adaptador `apps/mobile-bff/src/infrastructure/http-gateway.ts`).** *No se pudo conectar* (conexión rechazada, DNS, reinicio, cierre antes de responder) → 503. *Se agotó el plazo* → 504, o 503 con `warming` si el Gateway estaba frío; **el plazo cubre la respuesta COMPLETA** (cabeceras y cuerpo, una sola señal), no solo las cabeceras. *El Gateway respondió pero con algo inválido para el BFF* → **502 `BAD_GATEWAY`, frío o activo**: redirección 3xx (no se sigue, `redirect: 'manual'`), protocolo HTTP roto, `Content-Type` que no es JSON, JSON inválido, cuerpo vacío en un 200, cuerpo cortado (la conexión se cierra a mitad) o por encima de 5 MiB. Además, **cada operación declara el conjunto EXACTO de éxitos del Gateway** (tomado de `contracts/openapi/vuelos-openapi-v2.yaml`: búsqueda solo 200; estado 200 y 404) y **valida el cuerpo de cada éxito** (búsqueda: `totalOffers` entero, `offers` con `offerId`, `itineraries`, `grandTotal`; estado: `flightNumber` y `status`); cualquier otro 2xx o un cuerpo incompleto → 502. **Nunca un 200 con datos incompletos.** Motivo: integridad de los datos que ve el cliente; la app no debe tener que adivinar si lo que recibió está completo.
  **Validación de salida y lista cerrada de conexión (decisiones del humano, 2026-12-07, auditoría MOVIL #5).**
  1. *Toda respuesta que el BFF arma con datos del Gateway (éxitos y errores) se valida antes de enviarse contra el esquema de esa operación y ese estado en `contracts/mobile/mobile-bff-openapi.yaml`* (Ajv, compilado una sola vez al arrancar: `apps/mobile-bff/src/infrastructure/contract-validator.ts`; el módulo de esquemas `contract-schemas.ts` se genera con `node scripts/gen-contract-schemas.cjs` y una prueba exige que coincida con el YAML, porque la imagen no lleva el YAML). Si no cumple: **502 `BAD_GATEWAY` sin detalle** y una línea de registro sin PII con la operación y la ruta del campo que falló (`contractViolation`, p. ej. `/offers/0/itineraries/0/itineraryId (required)`; nunca el valor). **Motivo:** la app nunca debe recibir un cuerpo que no cumpla su contrato, venga de donde venga el dato. Para que la regla tenga dientes el contrato es estricto: `required` completos en los objetos anidados (los mismos del Gateway: `airline`, `marketingCarrier`, `operatingCarrier`, `baggageAllowance`, `pricePerPassengerType`, `date`, `scheduledAt`…), `additionalProperties: false` en lo que el BFF arma con lista blanca, `minItems` en itinerarios, tramos y opciones de precio, tipos exactos (`delayMinutes`: entero o nulo) y enumeraciones (`status`, `cabinClass`, `passengerType`). Las vistas del BFF reconstruyen también los objetos anidados (dinero, reglas de tarifa, precios por pasajero) y ya no descartan en silencio un elemento que no es un objeto.
  2. *Valores numéricos acotados.* Rangos declarados en el OpenAPI para lo que viene de datos externos: `retryAfterSeconds` 1–3600; `delayMinutes` −1440–10080 (más de una semana de desfase no es un dato creíble); `totalOffers` 0–10000; duraciones 0–100000 min; `stopsCount` 0–10; `availableSeats` 0–1000. El BFF limita el `Retry-After` del Gateway a 1–3600 (un número, también negativo, decimal o enorme, se limita; una fecha HTTP se convierte en segundos desde ahora y se limita; lo que no es numérico se descarta, `null`) y `PublicError` limita cualquier `retryAfterSeconds`. La app (`ErrorBody.RetryAfterSeconds`) lee el campo con un conversor tolerante: lo limita a 1–3600 y descarta lo que no es número, para no perder nunca el error estructurado.
  3. *Lista cerrada de errores de CONEXIÓN para el 503.* Solo `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`, `ETIMEDOUT` y `UND_ERR_CONNECT_TIMEOUT` dan 503 (o `warming` en frío): son los que ocurren **antes** de que exista una conexión con el Gateway (puerto cerrado, nombre que no resuelve, sin ruta, la conexión que no se establece). Cualquier otro error de red o de protocolo (`UND_ERR_SOCKET`, `ECONNRESET`, `EPIPE`, un cierre a mitad de la respuesta, un 101 sin cambio de protocolo, TLS, un error sin código) ocurre con el Gateway ya conectado o es indeterminado → **502**. Los plazos agotados no cambian (503 `warming` en frío, 504 en activo). Con varias direcciones (Happy Eyeballs) un `AggregateError` es de conexión solo si todos sus errores lo son.
  **Esquema cerrado, compatibilidad entre lenguajes, identidad y `Retry-After` (decisiones del humano, 2026-12-07, auditoría MOVIL #6).** Causa común: el esquema móvil todavía tenía huecos (objetos anidados abiertos, textos sin tipo) y nadie comprobaba que la app en C# pudiera leer todo lo que el validador acepta.
  1. *Esquema cerrado por construcción.* `additionalProperties: false` en TODO objeto, a cualquier profundidad (`baggageAllowance`, tarifas, precios, errores y las peticiones). Ningún texto libre donde corresponde un tipo: importes `Amount` (`^[0-9]{1,12}(\.[0-9]{1,4})?$`: el contrato v2 del Gateway solo dice «string decimal» y da ejemplos como `'98.00'`; aquí se fija la forma que la app interpreta como `decimal`), monedas `^[A-Z]{3}$` (ISO 4217), fechas `CalendarDate` y marcas de tiempo `Timestamp` (RFC 3339 con `T` y `Z` en mayúscula, desfase obligatorio de como mucho ±14:00, sin segundo intercalar, año 2000–2099 y hasta 7 decimales: es lo que acepta `DateTimeOffset` de .NET y lo que NO acepta `2027-01-10t10:00:00-05:00`), códigos IATA, de aerolínea y números de vuelo con patrón (el de vuelo es el del contrato v2), identificadores y textos con `maxLength`, booleanos y enteros como tales (`carryOnIncluded` y `checkedBaggageIncluded` son **enteros** en el contrato v2, `personalItemIncluded` es booleano). Todo entero lleva `minimum` y `maximum`, todo arreglo `maxItems`. *Motivo:* la lista blanca del BFF (§2.6) recorta lo que no conoce, pero un campo conocido con otro tipo o forma llegaba a la app; el contrato es lo único que ve el cliente y debe decir exactamente qué puede llegar. *Meta-prueba* (`test/schema-closure.test.ts`): recorre `contract-schemas.ts` y falla si algún objeto no cierra `additionalProperties`, algún texto no tiene `format`, `pattern`, `enum` o `maxLength`, algún entero no tiene rango o algún arreglo no tiene tope. Los nombres largos de campo que llegan del Gateway en `invalidParams` se recortan a 200 caracteres: un 422 nunca se vuelve 502 por eso.
  2. *Compatibilidad entre lenguajes.* `contracts/mobile/corpus/` guarda, por operación y estado, cuerpos que el validador ACEPTA: los ejemplos, instancias mínimas y máximas generadas desde el esquema, un barrido de valores límite por campo (mínimo, máximo, enumeraciones, nulos, opcionales ausentes) y un recorrido aleatorio con semilla fija (`20261207`), más una lista de valores HOSTILES (`2027-01-10t10:00:00-05:00`, `abc` como importe…) que el validador debe rechazar: si una regresión los dejara pasar entrarían al corpus y lo detectaría la prueba de C#. Se regenera con `UPDATE_CORPUS=1 npx jest test/corpus.test.ts`; jest exige que el archivo coincida con lo que se genera ahora y que cada caso siga aceptado; la prueba xUnit `CorpusTests` deserializa TODO el corpus con los DTO de la app (modo estricto: sin miembros desconocidos ni nulos donde el DTO no los admite) sin `JsonException`. La app nunca muestra un importe o una fecha que no pueda interpretar: `Money.TryAmount`, una oferta con un importe ilegible no se muestra (si no queda ninguna, el mensaje «Recibimos una respuesta que no pudimos leer…»), y un 200 que los DTO no leen es un `BffException` `INVALID_RESPONSE`, nunca una `JsonException` sin controlar. El BFF sigue enviando solo lo que su lista blanca conoce, **también dentro de `baggageAllowance`** (antes pasaba entero).
  3. *Identidad de la respuesta.* Que un cuerpo cumpla el esquema no basta: tiene que ser la respuesta a lo pedido. E05: `flightNumber` y `date` iguales a los pedidos y la fecha local de `departure.scheduledAt` (el desfase del propio dato es el del aeropuerto de origen) igual a la pedida. E03: cada oferta trae un itinerario por cada tramo pedido y, en cada uno, el primer tramo sale del origen pedido, el último llega al destino pedido y la fecha local de la salida es la pedida. Si no coincide: 502 `BAD_GATEWAY` y un registro con la regla (`identity:flightNumber`, `identity:origin`…), sin valores ni PII. *Riesgo asumido:* si el Gateway devolviera ofertas de otras fechas (fechas flexibles) o su `date` fuese la de UTC y no la del origen, la app recibiría 502; el humo remoto y `contractViolation` lo mostrarían de inmediato.
  4. *`Retry-After`.* Solo se acepta lo que el RFC 9110 define: un entero de segundos o una fecha HTTP en formato IMF-fixdate **válida** (día de la semana coherente, mes y hora existentes). Un número se limita a 1–3600; una fecha futura se convierte en segundos (también limitada) y una fecha ya pasada vale 1. Todo lo demás (texto, negativo, decimal, `Mon, 42`, vacío) → `retryAfterSeconds: null`, nunca el tope: un valor ilegible no se interpreta como «espera una hora». En la app, la lectura (`ReadRunner`) **no espera sola más que la ventana de §2.8 (90 s)**: si `retryAfterSeconds` la supera, no reintenta y la pantalla muestra «El servicio está ocupado. Vuelve a intentarlo en unos N segundos/minutos.».
  5. *Ninguna salida sin validar.* También el 400 de JSON mal formado (sale antes de saber la operación, por eso todo error se valida siempre contra `ErrorEnvelope`) y el 502 de reemplazo. Además `res.json` lleva una guardia (`guardOutput`): un cuerpo que no pasó por `reply` o `send` se sustituye por el 502 y se registra como `unvalidated-output`; una prueba comprueba que no hay otra salida de respuestas en `src/`.
  **Identidad por fecha LOCAL del origen (decisión del humano, 2026-12-08, auditoría MOVIL #7, H7.1).** El Gateway entrega las horas en UTC; la fecha pedida es la fecha local del aeropuerto de origen (§3.7). El BFF convierte cada `departure.at` (E03, origen = el pedido) y `departure.scheduledAt` (E05, origen = `departure.iataCode`) a la fecha local de ese origen con su tabla de zonas ANTES de compararla con la fecha pedida. Origen fuera de la tabla → 502 `identity:originZone`, nunca una comparación en UTC.
  Excepción declarada (§2.8): con el Gateway **posiblemente frío**, 408/502/503/504, el plazo agotado y no poder conectar se responden como **503 con `warming`** (una espera, no un error; la app reintenta sola). Textos nuevos: `GATEWAY_TIMEOUT` «El servicio tardó demasiado en responder. Inténtalo en unos segundos.» y `BAD_GATEWAY` «El servicio respondió algo inesperado. Inténtalo en unos segundos.»; ambos con categoría `UNAVAILABLE` (reintentables) y propios del BFF en la comparación con GraphQL (H5), que sí reenvía el estado del Gateway. La prueba `openapi-contract.test.ts` simula CADA estado del 100 al 599, frío y activo, en cada operación que llama al Gateway y exige que el estado emitido esté declarado.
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

**Decidido (D2): NestJS + TypeScript (adaptador Express), como app propia del monorepo en `apps/mobile-bff`**, con su propio `package.json`, su propio `package-lock.json` y su propio Dockerfile, separada del Gateway. Coincide con el Gateway y con la arquitectura hexagonal del repositorio (D-12: `domain/` sin Nest; casos de uso y puertos en `application/`; adaptadores en `infrastructure/`); guards, pipes e interceptores encajan con límite de ritmo, validación Zod e idempotencia. Express sin Nest (como `platform/graphql`) queda como plan de reserva si el arranque en frío resultara un problema.

| Alternativa | Ventaja | Por qué no |
|---|---|---|
| **Express + Zod sin Nest** | Arranque en frío más corto; reutiliza casi tal cual los módulos de GraphQL | Sin DI ni guards propios; plan de reserva. |
| **.NET minimal API** | Mismo lenguaje que la app | La fuente de las reglas es TypeScript y la usa Reservation; añade otro runtime al CI y al despliegue. |
| **Ampliar `platform/graphql` con rutas REST** | Sin servicio nuevo | Mezcla contratos; GraphQL ejecuta solo operaciones conocidas; no demuestra Proxy + BFF + Aggregator. |
| **App hablando GraphQL directo** | Cero servidor nuevo | Sin punto de entrada propio, sin agregación ni errores adaptados. |

**Cómo evitar conflictos con `fix/contrato-booking` (Codex) en el lock de la raíz.** Los workspaces de la raíz son `packages/*`, `microservices/*` y `platform/*`; `apps/*` **no** está incluido. Verificado el 2026-11-24: el diff `main..fix/contrato-booking` no toca `package.json` ni `package-lock.json`. Reglas:
1. `apps/mobile-bff` **no se agrega a `workspaces`** y no se edita el `package.json` ni el `package-lock.json` de la raíz. Sus dependencias (`@nestjs/*`, `jose`, `zod`, `helmet`, `rxjs`, `reflect-metadata`) van en su propio lock (`npm ci --prefix apps/mobile-bff`).
2. **No depende de `@flight-platform/shared`** (arrastraría gRPC y pino): un script `sync-shared-rules` copia al BFF, en tiempo de compilación, los dos archivos **sin importaciones** que necesita (`packages/shared/src/passenger-rules.ts` y `countries.ts`) a `src/vendor/`. **La copia nunca se versiona:** se genera al compilar y `apps/mobile-bff/src/vendor/` va en `.gitignore` (se agrega en M1). Se genera en tres sitios, siempre desde `packages/shared`: (a) el script `prebuild`/`pretest`/`predev` del BFF; (b) el Dockerfile (contexto de la raíz; copia `packages/shared/src/passenger-rules.ts`, `countries.ts` y `apps/mobile-bff`, y ejecuta `sync-shared-rules` antes de `tsc`); (c) el workflow de CI, antes de lint, build y pruebas. **Una prueba falla si la copia difiere del original** (comparación byte a byte con `packages/shared/src/*`) o si alguno de los dos archivos gana una importación. Detalle en §3.4.
3. Si más adelante resultara inevitable agregar algo en la raíz (por ejemplo volverlo workspace o tocar `jest.config.cjs`), se hace **después** de que se fusione la entrega de Codex, rebasando la rama sobre `main`, y el lock se regenera solo en ese commit.
4. A verificar en M1: que `npm run lint` de la raíz (ESLint) y `scripts/verify-workspace-dist.cjs`/`check-deploy-env.cjs` aceptan la carpeta nueva sin cambios; si exigieran un cambio, se registra en la bitácora y se resuelve según el punto 3.

**Estructura propuesta (sin crear aún):**
```
apps/mobile-bff/
  src/
    domain/            errores y categorías, política de agregación, mapeo de campos; sin Nest
    application/       un caso de uso por endpoint (E01…E24); puertos: GatewayPort, TokenVerifier, Clock, Telemetry
    infrastructure/    controladores Nest, HttpGateway (fetch), JoseTokenVerifier, RateLimiter, config, seguridad
    vendor/            (generado al compilar, en .gitignore, NO versionado) passenger-rules.ts, countries.ts copiados de packages/shared
  test/                unitarias (puerto falso del Gateway), integración (Gateway local real), contrato
  scripts/sync-shared-rules.cjs  Dockerfile  package.json  package-lock.json  tsconfig.json  .env.example
```
Variables (valor por omisión seguro; nada fijo en el código): `PORT` (8080; en local **4100**), `NODE_ENV`, `GATEWAY_BASE_URL` (obligatoria), `JWT_ISSUERS` (obligatoria, **solo `jwksUri` en producción**), `GATEWAY_TIMEOUT_MS` (8000), `GATEWAY_COLD_TIMEOUT_MS` (45000), `GATEWAY_COLD_AFTER_MS` (600000), `OPERATION_TIMEOUT_MS` (10000), `AGGREGATE_OPTIONAL_TIMEOUT_MS` (4000), `HEALTH_DEEP_TIMEOUT_MS` (60000), `RATE_LIMIT_PUBLIC_PER_MIN` (60), `RATE_LIMIT_AUTH_PER_MIN` (90), `RATE_LIMIT_VALIDATE_PER_MIN` (30), `MAX_BODY_BYTES` (65536), `MIN_APP_VERSION`, `CHECKIN_OPEN_HOURS` (48), `CHECKIN_CLOSE_MINUTES` (60), `TEST_PAYMENT_SCENARIOS` (`false`; con `NODE_ENV=production` el servicio no arranca si es `true`). Se declaran en `.env.example` y en `scripts/ci/check-deploy-env.cjs` (si éste acepta la carpeta; punto 4 de arriba).

**Lint, pruebas y Dockerfile:** `npm run lint` (raíz); `npm --prefix apps/mobile-bff run build` (tsc; Jest no verifica tipos); `npm --prefix apps/mobile-bff test -- --runInBand`. Dockerfile en dos etapas calcado de `platform/graphql/Dockerfile` (`node:20-slim`, usuario no root, `PORT=8080`, `CMD node dist/main.js`), con humo de contenedor `scripts/ci/mobile-bff-image-smoke.sh` (arranca con `NODE_ENV=production` y comprueba `GET /mobile/v1/health`). **No se escribe en la raíz más que ese script de CI y los workflows.**

**Despliegue (D7, decidido):** Cloud Run, `us-east1`, servicio `mobile-bff`, **mínimo 0 instancias**, máximo 2–3, `--cpu-boost`, tiempo de espera de solicitud 120 s, `--allow-unauthenticated` (la autenticación es de aplicación: el JWT), cuenta de servicio de ejecución propia sin roles adicionales. Workflow `.github/workflows/deploy-mobile-bff.yml` calcado de `deploy-graphql.yml` (rutas observadas: `apps/mobile-bff/**`, `packages/shared/src/passenger-rules.ts`, `packages/shared/src/countries.ts`): lint, build, pruebas unitarias, `npm audit --audit-level=high`, humo del contenedor; **despliegue solo desde `main`** con WIF y `--update-env-vars`. El primer despliegue y las variables los hace el humano (modelo: `docs/dev/f12c1-graphql-despliegue.md` §2).

**Pruebas del BFF:**
1. *Unitarias* (CI): cada caso de uso con un `GatewayPort` falso: cabeceras, lista blanca de respuesta, **tabla de errores** (cada código y categoría, `invalidParams` reales con y sin `input.`), política de cada agregador (cada parte opcional caída, plazo, tope de llamadas), idempotencia (clave reenviada; referencia de pago derivada y estable), límite de ritmo, configuración insegura que impide arrancar, **E24 contra el paquete compartido** (mismos casos de `passenger-rules`), estados frío/tibio con reloj falso (§2.8).
2. *Integración con el Gateway real local* (`npm run local:up`; **en el checkout principal y en la auditoría, no en CI**): búsqueda → hold → compra → detalle → check-in → pases con un usuario de pruebas local; aislamiento cliente/cliente, topes WEB, correo no verificado, token de administrador sin efecto.
3. *Contrato BFF↔app:* ver §4.

**Telemetría y F12d (otra fase la implementa):** el BFF **propaga `traceparent` (W3C) y el identificador de correlación**: valida el formato (`traceparent`: `^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`; `X-Correlation-Id`: `^[A-Za-z0-9._-]{1,100}$`), los reenvía al Gateway (y `tracestate` si acompaña a un `traceparent` válido), los devuelve en la respuesta y los incluye en cada línea de registro y en el cuerpo de error; si falta `traceparent` no lo inventa. En `apps/mobile-bff` queda **un puerto `Telemetry`** (`startSpan(name, attrs)`, `recordError`) con implementación vacía en `infrastructure/telemetry/`, ya llamado por el interceptor global: F12d solo tendrá que proveer el adaptador OpenTelemetry. En la app queda un `ActivitySource` con los mismos nombres de operación. Los registros son JSON de una línea con `correlationId`.

### 2.8 Cadena de arranques en frío (D7): una espera, no un error

La cadena es app → BFF (Cloud Run, mínimo 0: arranque corto) → Gateway (Render gratuito: se duerme tras inactividad; despertar de decenas de segundos) → ESB y servicios (también pueden estar fríos). **Principio: un arranque en frío se muestra como una espera con explicación, nunca como un error.**

| Tramo | Plazo normal (todo tibio) | Plazo con posible arranque en frío |
|---|---|---|
| App → BFF | 25 s (valor de la web) | **90 s** mientras la app esté en «primer contacto» (hasta que una llamada profunda responda bien) |
| BFF → Gateway, parte obligatoria (lecturas) | 8 s | **45 s** (`GATEWAY_COLD_TIMEOUT_MS`) |
| BFF → Gateway, **escrituras** (E08–E11), ya despierto | **30 s** (`GATEWAY_WRITE_TIMEOUT_MS`; M2, auditoría MOVIL #11 O2) | 30 s tras despertar (el despertar usa los 45 s) |
| BFF → Gateway, partes opcionales de un agregador | 4 s | 4 s (una parte opcional no espera un despertar) |
| Cloud Run (solicitud) | 120 s | 120 s |

- **Cómo sabe el BFF que el Gateway puede estar frío.** Guarda en memoria de la instancia `lastGatewayOkAt`; si no hay éxito en los últimos `GATEWAY_COLD_AFTER_MS` (10 min; Render duerme hacia los ~15 min) o la instancia acaba de arrancar, trata al Gateway como «posiblemente frío».
- **Lecturas:** esperan hasta 45 s. Si se agota, el BFF responde `503 GATEWAY_UNAVAILABLE` con `retryable: true`, `retryAfterSeconds: 5` y `warming: true`.
- **Operaciones con efectos:** con el Gateway posiblemente frío, el BFF **primero lo despierta** (`GET GW/health`, hasta 45 s) y **solo entonces** envía la operación con su plazo propio de escritura (30 s, mayor que lo que tarda la compra en Render —medido: la compra superó los 8 s y se cortó, la retención tardó 2,6 s— y menor que los 120 s de Cloud Run). Si el despertar no termina, responde `503` con `warming: true` **sin haber enviado nada** (seguro de reintentar). Así una escritura no se corta a medias por un arranque lento. La `Idempotency-Key` sigue protegiendo el reintento.
- **Calentamiento:** la app llama en segundo plano a `GET /mobile/v1/health?deep=1` al abrirse y al volver del segundo plano tras más de 10 min (el BFF responde cuando el Gateway contesta o a los `HEALTH_DEEP_TIMEOUT_MS`, con `{ bff: "UP", gateway: "UP"|"WARMING" }`). El precalentamiento programado existente (`docs/dev/f11c-scheduler-render.md`) se amplía al BFF.
- **La app (pantalla de espera en lugar de error):** a 1,5 s esqueleto de carga; a 8 s mensaje «Estamos despertando el servicio. La primera vez puede tardar hasta un minuto.» con indicador, avance y botón «Cancelar»; si el BFF responde `warming: true` o se agota el plazo en modo «primer contacto», la app **reintenta sola** (solo lecturas y el calentamiento) cada 5 s con retroceso, hasta 90 s en total; recién entonces muestra un error con «Reintentar». Una operación con efectos no se reenvía sola: se muestra la misma pantalla de espera durante su única petición, y si el cliente se agota, el estado pasa a «Verificando…» y el reintento del usuario reutiliza la **misma** `Idempotency-Key`.
- **Escrituras sin respuesta (en especial la compra, M2): la app no reenvía a ciegas.** Si una operación con efectos termina sin respuesta (plazo agotado, corte de red, 502/503/504 sin cuerpo del BFF), la app pasa a «Verificando…» y **primero consulta el estado**: tras una compra (E11), `GET /mobile/v1/holds/{holdId}` (E09: si el hold ya no existe o figura consumido, la compra pudo aplicarse) y `GET /mobile/v1/bookings` (E12, reservas recientes: busca la del `holdId`); una operación sin respuesta no se da por fallida. Solo cuando el estado confirma que **no** se aplicó, ofrece «Reintentar», y el reintento reutiliza la **misma `Idempotency-Key`** (el Gateway ya la acepta en las operaciones con efectos, §2.5; la clave se guarda en disco hasta saber el resultado). Si la consulta tampoco responde, la app dice que no puede confirmar el resultado, no ofrece comprar de nuevo y deja «Ver mis reservas». Regla: ninguna escritura se reenvía sola; el reintento es una acción del usuario y viene después de la consulta.
- **Medición real en M1 (2026-12-07, tras 20 min sin tráfico):** Cloud Run en frío responde en 2,6 s; el Gateway directo en 1,5 s; la cadena completa (`deep=1`) en 3,9 s; en tibio, 0,3 s. El Gateway en Render **no durmió** (llevaba unos 4,75 días activo), así que lo único frío fue Cloud Run. **Se mantienen los plazos de la tabla (45 s y 90 s) como margen**, por si Render volviera a dormir (una sola medición por caso: no es una garantía). `deep=1` llama a `GET /api/v2/vuelos/health` del Gateway; un 503 con JSON del Gateway (un nodo interno DOWN) cuenta como «despierto». Detalle en la bitácora `docs/dev/progress/2026-11-28_dev_M1_1.md`, séptima parte.
- **Pruebas:** BFF con reloj falso (tibio/frío; escritura con despertar fallido que no envía nada; `warming` en el cuerpo); app con un ViewModel de espera que recorre los estados con reloj falso (esqueleto → mensaje → reintento automático → error). Se mide en M1 el arranque real de Cloud Run y de Render y se ajustan los valores por defecto.

### 2.9 La compra (M2): decisiones del humano (2026-12-08) y cómo se cumplen

**Decisiones.**
1. **La compra exige la sesión iniciada; buscar sigue siendo público.** Sin sesión, la app abre el acceso y, al entrar, vuelve a la oferta elegida (la ruta de retorno se guarda antes de salir).
2. **El flujo es el de la web:** oferta y tarifas por cabina → mapa de asientos (opcional, como en la web) → pasajeros (una pantalla por pasajero; validación de forma local y E24 al continuar) → pago simulado igual al de la web, **sin escenarios de prueba en producción** (`testPaymentScenarios` false) → confirmación con el PNR.
3. **La retención:** cuenta regresiva visible; si vence, mensaje y vuelta a la búsqueda, **sin reintentar a ciegas**.
4. **Idempotencia:** una clave UUID v4 **por intento de compra**, guardada en almacenamiento persistente **antes de enviar** y reutilizada en cada reintento de ESE intento (una intención nueva solo si el usuario cambió los datos). Un 409 `IDEMPOTENCY_KEY_REUSED` **con** `Retry-After` significa «en curso»: esperar y consultar el estado (E09, y el reintento con la misma clave devuelve la reserva original). **Sin** `Retry-After` significa «reusada con otros datos»: es un error de la app, se registra y **no se reintenta**. El BFF lo distingue por la cabecera del Gateway (H-4 queda como está, sin tocar el servidor): `retryAfterSeconds` es un número (en curso) o `null` (otros datos). **La app nunca envía importes** (ni precio, ni total, ni `paymentReference`: lo arma el BFF desde la clave).
5. Las pantallas se construyen con `Styles.xaml` y quedan **iguales a las de la web**, comparadas con capturas de `adb` en `docs/dev/evidencia/M2-visual/`.
6. **Backlog heredado que entra en M2:** el 502 de reemplazo de `guardOutput` (ahora validado contra `ErrorEnvelope` y el esquema de su operación; si ni así cumpliera, sale sin cuerpo).

**Cómo se cumple (decisiones de construcción, sin tocar el servidor, el contrato v2 ni a Booking: REGLA A).**
- **E04** devuelve `{ data: { seatMaps: [{ segmentId, seatMap? }] }, degraded: [{ part, code, retryable }] }`: un mapa por tramo (≤ 6, en paralelo, lista blanca sin precios ni atajos del Gateway). Un tramo caído **se omite** (`seatMap` ausente) y queda en `degraded`; un 404/410/429 de una parte (la oferta no existe, venció o límite de ritmo) tumba toda la respuesta. Un mapa a medias es una parte fallida (502 dentro del agregador), nunca un mapa roto. Un mapa de otro tramo → 502 `identity:segmentId`.
- **E08** (`POST /holds`): `offerId`, `selections[]`, conteos y `seats[]`; sin precios ni `ttlMinutes`. Operación con efectos: con el Gateway posiblemente frío lo despierta primero y, si no despierta, no envía nada. Devuelve solo `holdId`, `status`, `expiresAt`, `ttlMinutes` y `lockedPrice`.
- **E09** devuelve `status` (`CONSUMED` = la compra ya se aplicó), `remainingSeconds` y `lockedPrice`; `holdId` debe ser el pedido (si no, 502 `identity:holdId`).
- **E10** (`DELETE /holds/{id}`) responde **200 `{ holdId, released: true }`** (el 204 del Gateway no se reenvía: todo éxito del BFF lleva cuerpo validado); un hold consumido es 409 `HOLD_ALREADY_CONSUMED`.
- **E11** (`POST /bookings`): `holdId` + `passengers[]` (los campos de `createBooking` de GraphQL; **sin equipaje adicional**, que llega con la postventa de M3) y `paymentScenario` solo si `testPaymentScenarios`. El BFF arma `payment.paymentReference = pay_<escenario>_<clave sin guiones>` (la misma en cada reintento) y **nunca la devuelve**. Responde `{ outcome: COMPLETED | PENDING, booking }` (201 → COMPLETED, 202 → PENDING, 200 de reintento según el estado de la reserva); `booking` lleva PNR, estado, total, tramos y pasajeros con `documentNumberMasked`. Identidad: la reserva es de ESTA retención y de ESTOS pasajeros (si no, 502 `identity:holdId` / `identity:passengers`). Los `invalidParams` de Reservation (`passengers.<i>.<campo>`) llegan en `fields` con el `passengerId` de la petición.
- **Compra sin respuesta (§2.8) sin E12:** la lista de reservas (E12) llega en M3. Mientras tanto la app «Verifica» con **E09**: si la retención sigue `HELD`, la compra no se aplicó y ofrece «Reintentar» con la **misma** clave; si figura `CONSUMED`, se aplicó y el reintento con la **misma** clave (idempotente en el Gateway) devuelve la reserva original sin duplicarla; si E09 tampoco responde, dice que no puede confirmar, no ofrece comprar de nuevo y deja la salida al inicio (la pantalla «Mis reservas» llega en M3).
- **La compra es una máquina de estados (auditoría MOVIL #12; ADR-M2-01, decisión 19):** `Idle → Selected → Held → Passengers → Sending → Unconfirmed → Confirmed / Expired / Cancelled`, con las transiciones permitidas declaradas en una sola tabla (`PurchaseMachine`). Con una intención sin resolver (`Sending`/`Unconfirmed`) no se puede empezar otra compra, retener, editar pasajeros ni liberar: primero se resuelve con E09 sobre el hold **original** (al abrir, al reanudar, al iniciar sesión y al intentar comprar); la petición de E11 queda **congelada** con su clave; cada operación lleva la **época de sesión** y una respuesta de otra época se descarta; lo persistente es solo clave, correlación, `holdId`, `sub` y hash, en una ranura por cuenta.
- **Códigos de negocio:** los de la compra se conservan con el texto de GraphQL (`SEAT_TAKEN`, `HOLD_EXPIRED`, `PASSPORT_REQUIRED_INTERNATIONAL`, `DOCUMENT_EXPIRED`, `PAYMENT_*`, `AMOUNT_MISMATCH`…); un rechazo de campo se muestra en su control y los demás en un aviso de la pantalla.

---

### 2.10 Mis viajes, postventa, check-in y pases (M3): decisiones del humano (2026-12-08) y cómo se cumplen

Detalle y justificación en `docs/dev/adr/ADR-M3-01-mis-viajes-postventa-pases.md`. Resumen:

- **Operaciones del BFF (12 nuevas, 24 en total):** E07 inicio (agregador: reservas activas + próximo viaje + estado de su vuelo), E12 lista paginada, E13 detalle (agregador: reserva + pases + estado de cada vuelo),
  E14 opciones de equipaje, E15 agregar equipaje, E16 cambiar asientos (`PUT`), E17 cotizar cambio de fecha, E18 confirmar cambio de fecha (`withPayment`), E19 cotizar cancelación, E20 cancelar, E21 check-in (agregador:
  check-in + pases; si los pases fallan el check-in NO se repite y `passes` es `null` con `degraded`) y E22 pases. **E23 queda fuera** (ADR-M3-01, decisión 8).
- **Acciones:** `availableActions` sale de los `_links` del Gateway (`CHECK_IN`, `CHANGE_SEATS`, `ADD_BAGGAGE`, `CHANGE_DATE`, `ISSUE_TICKETS`, `CANCEL`); la app solo ofrece esas.
- **Escrituras de postventa:** el patrón de la compra (§2.9): clave persistente sin PII, época de sesión, consulta de estado antes de reintentar, máquina de estados con invariantes y prueba basada en modelo.
  Una operación sin confirmar bloquea las demás de esa reserva; «Verificar» consulta el estado (E14/E13/E22) y solo entonces permite reintentar la misma o descartarla; nunca ofrece «pagar de nuevo».
- **Cotizaciones:** siempre del servidor; vencidas (por la hora o por `QUOTE_EXPIRED`/`CHANGE_OFFER_EXPIRED`) obligan a cotizar de nuevo.
- **Pase sin conexión (D13, §3.6):** cifrado en SecureStorage, solo salida futura, borrado 1 h tras la llegada, al cerrar sesión, al cambiar de cuenta y cuando el servidor invalida la reserva.
- **Aislamiento:** 404 para recursos de otro dueño; al cambiar de sesión las pantallas se vacían (`Reset()`) y las respuestas de la sesión anterior se descartan (época).

## 3. La app MAUI

### 3.1 Versiones, API mínima y estructura (D8, D5)

- **.NET 10 LTS y .NET MAUI 10, solo `net10.0-android`.** Entorno verificado por el humano: SDK 10.0.202 y 10.0.203 instalados, carga `maui-android` instalada. **`apps/mobile/global.json` fija `10.0.203` con `"rollForward": "latestPatch"`:**
  ```json
  { "sdk": { "version": "10.0.203", "rollForward": "latestPatch" } }
  ```
- **API mínima 26 (Android 8.0); API objetivo 36 (Android 16)**, que es la del teléfono de pruebas. `SupportedOSPlatformVersion=26`, `TargetFramework net10.0-android36`-equivalente de la plantilla (el valor exacto lo fija la plantilla compilada en la prueba de humo).
- **JDK: solo el 17 (Microsoft).** En la máquina hay también JDK 25 y 26, **incompatibles** con la compilación de Android: el build **siempre** recibe `-p:JavaSdkDirectory=<Jdk17>` y `-p:AndroidSdkDirectory=<AndroidSdk>` explícitos. Las rutas reales (las que dejó `InstallAndroidDependencies`) **no se escriben en ningún archivo versionado**: viven en el README de la app como variables de entorno por defecto (`%LOCALAPPDATA%`) o en un archivo local ignorado por git (`apps/mobile/local.build.ps1`, listado en `.gitignore`) que define `$AndroidSdk` y `$Jdk17`. Ni el `.csproj`, ni `Directory.Build.props`, ni `global.json`, ni los workflows las contienen.
- **Formato de paquete: APK** (`AndroidPackageFormat=apk`), porque se distribuye sin tienda (D9).
- **Solo Android.** Sin proyectos iOS, Windows ni Mac Catalyst (menos código, menos memoria al compilar).
- **Estructura** (carpeta nueva `apps/mobile`, **fuera de los workspaces de npm**; se agregan a `.gitignore` y `.dockerignore` los `bin/`, `obj/` y el archivo local de rutas):
```
apps/mobile/
  global.json  Directory.Build.props  Directory.Packages.props  nuget.config  .editorconfig  README.md
  src/
    FlightPlatform.Mobile.Core/      net10.0  — SIN MAUI: modelos, validaciones de forma, formato, cliente BFF,
                                      servicios (auth, sesión, intención/idempotencia, espera por arranque en frío),
                                      ViewModels, abstracciones (INavigation, IDialog, ISecureStore, IClock)
    FlightPlatform.Mobile/           net10.0-android — MAUI: App, Shell, Views XAML, Resources, implementaciones, MauiProgram (DI)
  tests/
    FlightPlatform.Mobile.Core.Tests/  xUnit
  generated/ (Tokens.xaml, JSON de datos: países, zonas de aeropuertos y créditos, generados desde TS; ver §3.5 y §3.7)
apps/mobile-bff/                      (§2.7; proyecto aparte, no es parte de esta solución .NET)
```
- **MVVM con `CommunityToolkit.Mvvm`** (MIT). Los ViewModels viven en `Core` y no conocen MAUI.
- **Navegación con Shell:** desde la corrección de M1 (2026-12-07) **sin `TabBar`**: la cabecera de la marca y su menú (como la web) llevan a las pantallas; rutas `//main`, `//login?mode=signin|signup`, `//account`; rutas para las pantallas internas. Una `INavigationService` en `Core` envuelve a `Shell` para probar los ViewModels sin MAUI.
- **Inyección de dependencias:** `Microsoft.Extensions.DependencyInjection` (el de `MauiProgram`); servicios de `Core` registrados con `AddMobileCore()`.
- **Cliente HTTP tipado hacia el BFF:** `AddHttpClient<IBffClient, BffClient>()` con `DelegatingHandler`s: (1) `AuthHandler` (token y renovación, §3.3), (2) `CorrelationHandler` (`X-Correlation-Id`, `traceparent` si hay `ActivitySource`, `X-Device-Fingerprint`, `X-App-Version`), (3) `RetryHandler` solo para lecturas y con la política de espera de §2.8, (4) `ErrorHandler` que convierte el cuerpo de §2.4 en `BffException` con `fields`. DTOs y cliente **escritos a mano** (decisión del humano, H4 de la auditoría MOVIL #1: sin generador; el contrato lo vigila una prueba con los ejemplos, §4).
- **Configuración de entorno:** URL del BFF, URL de Supabase y la **anon key** en un `appsettings.{entorno}.json` incrustado, escrito al compilar desde propiedades de MSBuild. **Todo valor del APK es público.**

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
- **Qué hay que configurar en Supabase (paso manual del humano en M1):** agregar `gabatair://auth/callback` en *Authentication → URL Configuration → Redirect URLs* (y el de desarrollo si es distinto). En *Auth → Providers* sigue habilitado correo/contraseña; el hook de claims (`docs/dev/f11a-supabase-auth-hook.sql`) ya existe. **Verificar al empezar M1** que el GoTrue del proyecto acepta `code_challenge` en `signup`/`recover` y el canje `grant_type=pkce` con el esquema personalizado.
- **Llave pública:** solo la **anon key** (publicable); **jamás** la `service_role` ni una secreta. Cualquier valor dentro del APK se puede extraer.
- **Esquema propio vs. App Links:** un esquema propio puede ser reclamado por otra app instalada; PKCE lo neutraliza (quien intercepte el `code` no tiene el *verifier*). Los App Links verificados (`https://…` + `assetlinks.json`) son más fuertes pero exigen un dominio propio y un alojamiento del archivo: **fuera de alcance** (sin costo); queda como mejora.
- **Cliente de Supabase (D15):** recomiendo un **cliente fino propio** sobre `HttpClient` (6 llamadas REST) en vez de `supabase-csharp` (MIT, pero arrastra Realtime, Storage y Postgrest que no se usan, con APK más grande, más superficie y más actualizaciones). Se prueba con un manejador HTTP falso en xUnit. El costo: mantener 6 llamadas.
- **Modo local:** en local hay un acceso de pruebas (`scripts/local-platform/local-auth.cjs`, ADR F12c2a-02) que firma tokens con llaves de desarrollo; el BFF local acepta ese emisor con `publicKeyFile` (solo fuera de producción). El teléfono llega al PC con `adb reverse tcp:<puerto> tcp:<puerto>` por el cable USB.

### 3.4 LAS REGLAS DE PASAJEROS: una sola fuente, sin portarlas (ADR-M0-04, D3)

**Decidido (D3): no se portan a C#.** Las reglas siguen viviendo **solo** en `packages/shared/src/passenger-rules.ts`. El BFF expone un endpoint de validación que **ejecuta ese mismo código**, y el servidor (Reservation) sigue validando siempre al final. La app, en C#, hace únicamente validaciones de **forma**.

**E24 — `POST /mobile/v1/passengers/validate`** (tipo BFF; autenticado; **no llama al Gateway**; sin efectos; no guarda ni registra el cuerpo):
- Entrada: `passengers[]` con los campos del formulario y `expected` (conteo por tipo de la búsqueda). Salida: `{ "valid": bool, "fields": [ … ] }`, con la **misma forma de `fields` de §2.4** (`path`, `passengerIndex`, `passengerId`, `field`, `uiField`, `reason`, y el texto en español de las reglas compartidas), de modo que la app use un único camino para errores locales, de E24 y de la compra.
- Ejecuta `checkPassengerFields` y `checkPassengerSet` del paquete compartido (copia generada al compilar, no versionada; ver «La copia de las reglas» abajo) con la hora del servidor (UTC), y traduce las incidencias a motivos igual que Reservation (formato → `INVALID_FORMAT`, fecha futura → `OUT_OF_RANGE`, edad por tipo → `AGE_NOT_ALLOWED_FOR_TYPE`, id repetido → `DUPLICATED`, infante/adulto y conteos → `INCONSISTENT`; a verificar en M2 qué parte de `invalidParamsFromRuleIssues` es reutilizable).
- Límite propio (`RATE_LIMIT_VALIDATE_PER_MIN`=30/min por `sub`); cuerpo ≤ 64 KB; los datos personales no salen en registros (`SENSITIVE_FIELDS`).
- La app lo llama al pulsar «Continuar» de cada pasajero y al completar el conjunto (no por tecla). **Si no responde** (sin red, arranque en frío, 429), la app **no bloquea**: sigue con la validación de forma y avisa; la compra decide.

**Qué valida la app en C# (solo forma):** campos obligatorios no vacíos; longitudes (nombre y apellido 1–50 tras recortar; documento 5–20); documento alfanumérico sin espacios ni guiones (normalizado a mayúsculas); email con forma básica; teléfono = código de país + número nacional compuesto en E.164 (`^\+[1-9]\d{1,14}$`; **sin** metadatos por país); fecha de calendario válida; género ∈ {M, F, X}; tipo de pasajero y asociación infante–adulto presentes. **Principio: la forma local nunca es más estricta que el servidor, con una sola excepción declarada: las reglas `scope: ui` (D11), que la app aplica igual que la web y que el servidor hoy no valida** (ver abajo y H-1). Una prueba xUnit con ejemplos válidos escritos a mano (nombres con tilde, apóstrofo y guion; documentos de 5 y 20 caracteres; teléfonos E.164 de varios países) exige que la forma local los acepte.

**Qué NO está en C#:** edad por tipo, reglas del conjunto (ids únicos, infante con adulto distinto y sin asiento, conteos), el patrón Unicode de nombres, la validación de teléfono por país con `libphonenumber`, pasaporte en vuelos internacionales y vigencia del documento (esas dos son del Gateway). Todo eso lo dicen E24 y, al final, el servidor.

**Reglas solo de interfaz (D11 = sí, `scope: ui`):** la cédula ecuatoriana de 10 dígitos y los rangos de fecha (nacimiento de hoy−125 años a hoy; vencimiento de hoy a hoy+15 años). Viven hoy solo en `platform/web/src/purchase/passenger-rules.ts` (B-007, B-009), **no** en el paquete compartido; la app las repite como constantes marcadas `scope: ui` en una sola clase de `Core`, con una prueba que las fija. **Esta es la excepción al principio de arriba:** la app las aplica igual que la web, aunque el servidor no las exija. **El hallazgo de que el servidor no las valida queda registrado aparte, sin acción en este frente: ver H-1 en §7.**

**La copia de las reglas en el BFF (no versionada, generada al compilar).**
1. `apps/mobile-bff/scripts/sync-shared-rules.cjs` copia `packages/shared/src/passenger-rules.ts` y `countries.ts` a `apps/mobile-bff/src/vendor/`. Lo ejecutan `prebuild`/`pretest`/`predev`, el Dockerfile (antes de `tsc`) y el workflow de CI (antes de lint, build y pruebas), siempre leyendo `packages/shared`.
2. `apps/mobile-bff/src/vendor/` está en `.gitignore`: ninguna copia entra en git, así que no puede quedar desactualizada en el repositorio.
3. Prueba (Jest, en CI): compara byte a byte cada copia con su original y falla si difieren, si falta la copia o si cualquiera de los dos archivos tiene una `import`. Cubre el caso de alguien que edita la copia a mano o que corre las pruebas sin sincronizar.
4. El workflow de despliegue observa esas dos rutas de `packages/shared/src/` para volver a construir cuando cambien.

**Comparación con la opción descartada (A: port a C# + vectores de conformidad):**

| | **Elegida: E24 + forma en C#** | **Descartada: port a C# + vectores de conformidad** |
|---|---|---|
| Fuente de las reglas | Una sola, ejecutada (no copiada) | Una fuente TS y un port C# que hay que mantener en paso |
| Riesgo de deriva | Ninguno en las reglas; solo la forma local, que es mínima y nunca más estricta | Existe aunque haya vectores: los vectores prueban lo que se previó, no lo que se olvidó |
| Teléfono | Sin biblioteca C#; el servidor solo exige E.164 | Otra biblioteca (`libphonenumber-csharp`) con metadatos y versión distintos a `libphonenumber-js`: diferencias en bordes |
| Coste de mantenimiento | Casi nulo (un endpoint que llama a funciones existentes) | Port de edad, conjunto, Unicode y formato de dinero, generador y archivo de vectores en CI de dos lenguajes |
| Experiencia | Una consulta de red al continuar (sin conexión no valida; arranque en frío del BFF posible) | Validación instantánea y sin red |
| Por qué se decidió así | La compra exige red de todos modos; el error de deriva es peor que unos cientos de ms; el servidor manda | Se descartó: duplicar la lógica contradice «una sola fuente» y el beneficio (validar sin red algo que luego exige red) es pequeño |

### 3.5 LA ESTÉTICA: la de la web, desde una sola fuente (ADR-M0-05, D4)

- **Dónde están hoy los tokens:** `packages/design-tokens/src/tokens.ts` (**única fuente**, sin APIs de plataforma): colores (marca `primary #0B2A5B`, `accent #C2410C`, superficies, texto, estados, asientos), tipografía (*Inter*, escala 12/14/16/20/24/28/32, pesos 400–700, interlineado 1,25/1,5), espaciado (4/8/12/16/24/32/48), radios (4/8/12/pill), sombras, tamaños (`control` 48, `controlSmall` 40). Un script (`scripts/generate-css.ts`) genera `tokens.css` y hay prueba de contraste (`contrast.ts`, AA). La marca provisional GabatAIR, sus textos y las fotos con crédito están en `packages/brand` (`brand.config.ts`).
- **Cómo llevarlos a MAUI: generar, no copiar.** Se agrega una **segunda salida** al mismo script generador: `apps/mobile/src/FlightPlatform.Mobile/Resources/Styles/Tokens.xaml` (un `ResourceDictionary` con `Color`, `x:Double` para espaciado, radios y tamaños, `Thickness`, nombres de fuente) y un `Tokens.cs` opcional. Los **estilos** (botón primario, secundario, campo, tarjeta, aviso, chip de estado, fila de asiento) viven en `Styles.xaml`, escrito a mano, **solo con `{StaticResource …}` a los tokens** (sin hex ni números sueltos). Dos pruebas: (1) Jest: la salida generada coincide con el archivo versionado (como ya se hace con `tokens.css`); (2) xUnit/MSBuild: un *linter* de XAML falla si encuentra `#RRGGBB` o `FontSize="…"` literal en vistas/estilos (excepto el diccionario generado). Así no pueden divergir.
- **Unidades:** 1 px de la web = 1 dp en MAUI (independientes de densidad); el texto en MAUI escala con la preferencia de tamaño de fuente del sistema (equivale a `sp`).
- **Cambio de decisión (2026-11-29): la app debe LUCIR COMO LA WEB, no solo compartir sus tokens.** Reemplaza la frase «no se pretende copiar píxel a píxel». En la corrección de M1 se entregan **solo los estilos base**, en un único `Styles.xaml` escrito con tokens: campo con borde `lineStrong` y radio `md` de 48 dp (`FieldBox` + `FieldLabel`), botón primario naranja de acento en negrita (`Button`, con icono `plane` de Lucide en «Buscar vuelos»), botón secundario de borde azul (`Secondary`), botón de texto (`LinkButton`), píldora de tipo de viaje (`Pill`, la elegida con fondo suave y borde azul), botón cuadrado (`IconButton`), tarjeta (`Card`), grupo con borde suave (`GroupBox`) y cabecera de la marca con el logotipo GabatAIR (`BrandBar` y `Shell.TitleView`). **Cada pantalla de M2 en adelante usa esos estilos y no define los suyos** (una prueba lo vigila; vale también para `Controls/`). **Actualización (2026-12-07, segunda corrección de M1, tras la prueba en el teléfono):** la paridad de la **pantalla de inicio y búsqueda** se adelantó de M4b a M1 y ya está hecha: cabecera azul con logo y menú, encabezado sobre la foto con el buscador encima, destinos destacados con fotos y «Desde», «Te acompañamos en cada etapa» y el pie con créditos de fotografías. Los textos salen de `packages/brand` (generados a `BrandContent.g.cs`, con prueba de igualdad), las fotos van empaquetadas y redimensionadas (`apps/mobile/tools/resize-photos.py`) y los iconos son los de Lucide. **Navegación:** sin pestañas inferiores; el inicio es público (el acceso ya no es obligatorio) y la cabecera y su menú llevan a «Iniciar sesión», «Crear cuenta» y la cuenta. **La paridad visual ya no es una entrega (decisión del humano, 2026-12-08):** cada pantalla nueva nace igual a la web y se compara con ella con capturas de `adb` (la web abierta en el teléfono y la app) que quedan en `docs/dev/evidencia/<entrega>-visual/`. **Decisiones del humano (2026-12-07):** (1) «Estado de un vuelo» queda para M3 y hasta entonces no hay enlaces a él en el menú ni en el pie; (2) el inicio y la búsqueda son públicos, sin sesión, como en la web, y **la compra (M2) sí exigirá iniciar sesión**; (3) la app respeta la escala de texto del sistema, por accesibilidad (M4 exige que funcione al 200 %); (4) las demás diferencias con la web (fechas es-EC §3.7, interlineado, flecha de los selectores, franja azul del gesto de Android) se aceptan y se retoman cuando se toque esa pantalla, salvo «Recuperar contraseña», que desde el pie y el menú abre el acceso directamente en el modo de recuperación (`?mode=recover`).
- **Material:** la app usa los controles nativos de Android (que en MAUI se apoyan en Material Components) con los tokens aplicados: botones de 48 dp de alto con radio 8, campos con borde `line`/`lineStrong`, tarjetas con radio 12 y sombra `card`, barra inferior en lugar de cabecera horizontal, hojas inferiores para selectores. No se pretende copiar píxel a píxel la web: **mismos colores, tipografía, espaciado, radios, iconos y tono de los textos**, forma de interacción de Android.
- **Fuentes y licencia:** *Inter* (SIL OFL 1.1; `packages/brand/assets/fonts/OFL.txt`). La web usa un único archivo variable `.woff2`; Android/MAUI necesita **TTF/OTF** y las instancias estáticas de los pesos usados (Regular, Medium, SemiBold, Bold) porque MAUI no expone los ejes de una fuente variable. Se añaden a `packages/brand/assets/fonts/` (con su OFL.txt) y se copian al proyecto en la compilación; respaldo: la fuente del sistema. Verificar que incluyen á é í ó ú ñ ¿ ¡.
- **Iconos:** la web usa **Lucide** (`lucide-react`, licencia ISC). En la app, el mismo conjunto: los SVG del subconjunto usado, como `MauiImage` con color por `IconTintColorBehavior` (CommunityToolkit.Maui, MIT) tomando el token de texto/primario. Lista de iconos única en `brand.config.ts` (`experience` ya nombra `luggage`, `map-pin`, `plane`).
- **Modo oscuro:** **la web no lo tiene** (los tokens son un solo juego claro; `logo-dark.svg` es para fondos oscuros como la cabecera). Recomiendo **solo claro** en M1–M4 (`UserAppTheme=Light`), por coherencia con la web y porque un tema oscuro necesitaría paleta nueva y su comprobación de contraste AA (D10). Queda anotado como mejora.
- **Fotos:** `packages/brand/assets/photos` (≈ 1,2 MB en total) y sus créditos en `brand.config.ts`/`CREDITS.md`. Se empaquetan como `MauiImage` (MAUI las redimensiona). **Licencia: CC BY-SA** (3.0/4.0) en seis de las siete (Cayambe, Bernard Gagnon, Padaguan, Ymblanter, Rillke, Javier Benítez) y **CC BY 2.0** en una (magicmonkey). La «SA» exige atribución, **indicar que se modificaron** y compartir la adaptación con la misma licencia; la licencia de la foto no se extiende al resto de la app. La app tiene una pantalla **«Créditos»** (autor, licencia con enlace, fuente y la indicación **«Imagen modificada: redimensionada»**) generada desde `brand.config.ts`, y el crédito corto junto a cada foto. **Hallazgo aparte H-2 (§7):** la web muestra los créditos pero no indica la modificación.

### 3.6 QR, pase sin conexión y accesibilidad

- **QR (D13):** la web genera el QR en el dispositivo (`qrcode-generator`, nivel M, UTF-8, ≤ 1000 caracteres, el valor exacto del `barcode`, sin prefijos). Para C#: **`QRCoder` (MIT)** en modo de **matriz de módulos** (`QRCodeData.ModuleMatrix`), dibujada con `GraphicsView` de `Microsoft.Maui.Graphics` (sin SkiaSharp ni dependencias nativas, y la misma idea que `boardingPassQr` → matriz → vista). Nivel M, codificación UTF-8, zona de silencio de 4 módulos, fondo blanco y módulos oscuros (contraste máximo; el QR no sigue el tema). Prueba: se decodifica la matriz con un decodificador de pruebas (por ejemplo `ZXing.Net`, Apache-2.0, **solo en el proyecto de pruebas**) y debe devolver exactamente el `barcode`; no se compara bit a bit con la matriz de la web (dos implementaciones válidas pueden elegir otra máscara). Valores vacíos o mayores a 1000 caracteres: solo texto, como la web. Brillo: al mostrar el pase se sube el brillo de la ventana y se restaura al salir.
- **Pase sin conexión (D13 = sí, M3):** al obtener los pases se guardan **cifrados** (clave y contenido en `SecureStorage`, respaldado por el Android Keystore) solo los de reservas con salida futura. **Se borran del teléfono después del vuelo:** al abrir la app y al abrir la pantalla de pases se eliminan los de cualquier reserva cuyo último tramo ya llegó (hora de llegada + 1 h de margen), además de al cerrar sesión, al invalidarlos el servidor y al borrar los datos de la app. Limitación: si no se abre la app después del vuelo, quedan cifrados hasta la próxima apertura. La pantalla indica «Guardado en este teléfono · actualizado hace X». No se guardan documentos ni datos de contacto; el `barcode` es lo mínimo para abordar. Prueba xUnit con reloj falso: el pase se borra pasado el margen y no antes.
- **Accesibilidad (WCAG 2.1 AA como objetivo):** TalkBack: `SemanticProperties.Description/Hint/HeadingLevel` en cada control propio; cada asiento anuncia «Fila 12, asiento A, ventana, libre»; los estados no dependen solo del color (icono + texto, como los tokens `seat*`); orden de foco lógico; `AutomationId` para pruebas. **Tamaños de texto:** nada por debajo de 12 sp (`MIN_FONT_SIZE`), se respeta la escala del sistema hasta 200 % (los diseños se envuelven, sin truncar el precio ni el estado), probado manualmente con la escala máxima. **Contraste AA:** los tokens ya pasan la prueba de contraste del paquete; la prueba se reutiliza sobre los pares usados por los estilos de la app. **Áreas táctiles ≥ 48 × 48 dp** (`size.control` = 48): una prueba xUnit sobre el diccionario de estilos comprueba `MinimumHeightRequest/WidthRequest ≥ 48` en los estilos interactivos; revisión manual con el *Accessibility Scanner* de Google en el teléfono.

### 3.7 Idioma, fechas y moneda
Español (único idioma; textos en `Resources/Strings.resx` en español para no dispersarlos; el tono y los textos de marca salen de `brand.config.ts`). Fechas y horas **en la hora local del aeropuerto** con su zona («jue 10 dic 2026 · 08:35 · hora de Quito», `packages/format/src/datetime.ts`, `airport-zones.ts`): `TimeZoneInfo` con identificadores IANA, y las zonas de los aeropuertos se generan a JSON desde TS junto con los tokens (§3.5); la lista de países de la nacionalidad sale igual de `countries.ts`. La fecha de búsqueda y de cambio es la **fecha local del origen del tramo**. Moneda: importes como **cadena decimal** del contrato, formato es-EC `1.254,70` con prefijo de moneda («USD 254,78»), nunca `double`.

---

## 4. Pruebas y calidad

**Contrato BFF↔app (una fuente, dos lados).** El contrato del BFF es un OpenAPI 3.1 propio. **Ubicación propuesta: `contracts/mobile/mobile-bff-v1.openapi.yaml`** (D12), **no** dentro de `contracts/openapi/`, que AGENTS y el flujo prohíben tocar y cuyo *diff* vigila la regla A (el contrato interno de admin se agregó allí con aprobación explícita; este caso es distinto porque no lo exige nada). Acompaña `contracts/mobile/examples/*.json` (una respuesta y un error de ejemplo por endpoint, incluidos los degradados de los agregadores).
- **Lado BFF (Jest):** cada respuesta real del controlador se valida con **Ajv contra el OpenAPI** (el patrón de `ADM-API-15`) y se compara con el ejemplo; falla si el ejemplo y el código difieren.
- **Lado app (xUnit):** **decisión del humano (2026-12-07, H4 de la auditoría MOVIL #1): el cliente C# se mantiene escrito a mano, sin regenerarlo desde el OpenAPI.** Motivo: un generador (NSwag o Kiota) agrega herramienta y dependencia sin beneficio para el tamaño de la app. En su lugar, la prueba `ContractExamplesTests` deserializa **todos** los ejemplos de `contracts/mobile/examples/` (petición y cada respuesta, incluidas las de error) con los DTO del `BffClient` en modo **estricto** (`UnmappedMemberHandling.Disallow`, `RespectRequiredConstructorParameters`, `RespectNullableAnnotations`): falla si falta un campo requerido, si un campo no nulo llega nulo o si sobra uno que el DTO no conoce. Reemplaza a la «prueba de regeneración» prevista.
- **Hecho en M1 (corrección de la auditoría MOVIL #1):** `contracts/mobile/examples/<operationId>.json` (un archivo por operación: `request` y `responses` por estado); `apps/mobile-bff/test/openapi-contract.test.ts` valida con Ajv (a) que el YAML completo es un OpenAPI 3.0 válido (H2), (b) que cada operación declara **todos** los estados que el BFF puede emitir: una **matriz ruta × condición** (sin token, token inválido, cuerpo grande, `Content-Type` incorrecto, JSON roto, `If-None-Match`, HTTP sin cifrar, límite de ritmo, el Gateway devuelve 4xx/5xx/503, el Gateway no responde a tiempo —cada una con el Gateway frío y con el activo— y error interno) que falla si una ruta emite un estado no declarado; lo que no aplica a una ruta lo dice una tabla explícita en la prueba (H3, auditorías #1 y #2). **El BFF no responde 304** (sin ETag ni cabeceras condicionales: las respuestas son `no-store` o de caché corta explícita) **y un GET nunca lee cuerpo** (solo POST y PUT: no puede responder 413); 502 y 504 del Gateway se reenvían y están declarados en búsqueda y estado de vuelo, (c) que los cuerpos reales y los ejemplos cumplen el esquema (H4).
- **JWT (H1):** `apps/mobile-bff/test/jwt-verifier.test.ts` prueba el verificador REAL contra un JWKS REAL (servidor local con claves generadas en la prueba): válido RS256/ES256 → 200; vencido, sin `exp`, sin `sub`, `none`, HS256, firma o cuerpo alterados, otra clave con el mismo `kid`, otro `iss` y otra `aud` → 401. El verificador exige `exp` y `sub` (`requiredClaims`), acepta solo RS256/ES256 y tolera 30 s de reloj (`CLOCK_TOLERANCE_SECONDS`).

**BFF:** unitarias y de integración como en §2.7; además *pruebas de seguridad* (`*-SEC`): sin token → 401, token inválido/expirado/algoritmo `none`/HS256 → 401, token de otro `aud`/`iss` → 401, cuerpo con claves extra → 400, lista blanca de respuesta (ni `documentNumber` completo ni `paymentReference` en ninguna respuesta), el `type`/`detail` del Gateway no sale, ninguna ruta de admin, límite de ritmo, CORS ausente, y que no se registra PII (se captura la salida del registro con datos de prueba).

**App:**
- *xUnit sobre `Core`* (sin emulador, en el escritorio con `dotnet test`, ~cientos de MB): ViewModels con servicios falsos (navegación, almacenamiento seguro, cliente BFF), validaciones de forma (con la regla «nunca más estricta que el servidor»), formato, política de reintentos e idempotencia (la clave se conserva entre reintentos y se renueva al cambiar los datos), renovación de sesión de un solo vuelo, traducción de `fields` a campos del formulario, tokens y estilos.
- *Interfaz razonable sin emulador pesado:* (a) **enlaces compilados** (`x:DataType` con `MauiEnableXamlCBindingWithSourceCompilation`): un enlace a una propiedad inexistente rompe la compilación; (b) el *linter* de XAML de tokens (§3.5); (c) prueba de estilos de áreas táctiles (§3.6); (d) **lista de verificación manual** en el teléfono físico por entrega (`docs/dev/movil-pruebas-manuales.md`, la crea M2): flujos, TalkBack, texto al 200 %, giro de pantalla, sin conexión; (e) opcional en M4: 2–3 recorridos con **Appium (UiAutomator2)** contra el teléfono por USB; no se recomienda antes porque exige Node, Java y el servidor de Appium además de la memoria del resto.

**Encaje en el flujo de auditoría (`docs/audit/context/flujo-cierre.md`):** auditoría de código en la rama, antes del merge, con el criterio de PLAN §4.4 (solo se rechaza por prueba de tarea o de seguridad fallida, ítem del checklist incumplido, incumplimiento de contrato o tarea no implementada). El auditor verifica en **clon limpio** los pasos del workflow de CI: `npm ci`, `npm run lint`, `npm run build -w @flight-apps/mobile-bff`, `npx jest apps/mobile-bff --runInBand`, `npm audit --audit-level=high`, imagen Docker del BFF con `PORT=8080`; y, para la app, `dotnet restore`, `dotnet test` de `Core.Tests` y la **compilación del APK en el workflow de GitHub Actions** (`mobile-ci.yml`, sobre `ubuntu-latest`, con la carga `maui-android`). La integración contra Gateway local la ejecuta el humano o el auditor en el checkout principal (regla de AGENTS). Cada entrega M1–M4 cierra con checklist, bitácora, ADR y SHA, y una **verificación de la regla A** (diff de `contracts/openapi/` vacío; ningún cambio en la forma de eventos, respuestas v2 ni webhooks). El despliegue del BFF (Cloud Run) se hace solo desde `main` tras la auditoría; la auditoría de despliegue es corta.

### 4.1 Definición de listo por endpoint (decisión del humano, 2026-12-08)

Un endpoint del BFF **no está listo** hasta cumplir TODO lo siguiente (cada ítem tiene su prueba; sin prueba no cuenta):

1. **Matriz de estados.** La ruta está en `ROUTES` de `apps/mobile-bff/test/openapi-contract.test.ts` y se prueba cada condición (sin token, token inválido, cuerpo grande, `Content-Type`, JSON roto, campos inválidos, HTTP sin cifrar, límite de ritmo, el Gateway devuelve 4xx/5xx/503, no responde a tiempo, no conecta, error interno), con el Gateway **frío y activo**; lo que no aplica lo dice la tabla `NOT_APPLICABLE` con su motivo. Toda ruta que llama al Gateway entra en la prueba **exhaustiva** (cada estado del 100 al 599). El estado emitido siempre está declarado en el OpenAPI.
2. **Traducción cerrada de los estados del Gateway** (§2.4, `classifyGatewayStatus`): ningún estado del Gateway se reenvía tal cual; cada operación declara el **conjunto exacto** de éxitos del contrato v2 y valida el cuerpo de cada éxito (`validate`); cualquier otro 2xx o un cuerpo incompleto → 502.
3. **Esquema cerrado que pasa la meta-prueba** (`schema-closure.test.ts`): `additionalProperties: false` en todo objeto, `format`/`pattern`/`enum`/`maxLength` en todo texto, rango en todo entero, `maxItems` en todo arreglo; tipos que .NET puede leer.
4. **Ejemplos.** `contracts/mobile/examples/<operationId>.json` con la petición y **una respuesta por cada estado declarado**; válidos contra el esquema (Ajv).
5. **Ajv y validación de salida** (§2.4): toda respuesta que el BFF arma (éxitos y errores, también el 502 de reemplazo) se valida antes de enviarse contra el esquema de su operación y estado; si no cumple, 502 sin detalle y `contractViolation` en el registro (ruta del campo, nunca el valor).
6. **Corpus leído con los DTO de C#.** `contracts/mobile/corpus/` se regenera (`UPDATE_CORPUS=1 npx jest test/corpus.test.ts`) y `CorpusTests` (xUnit) lo deserializa entero en modo estricto; `ContractExamplesTests` hace lo mismo con los ejemplos.
7. **Identidad respecto a la petición.** La respuesta es la de lo pedido (mismo vuelo, ruta, tramo, retención, reserva y pasajeros); las **fechas se comparan en la zona local del aeropuerto de origen** (`originLocalDate`), nunca en UTC. Si no coincide: 502 `identity:*`, sin valores en el registro.
8. **Pruebas contra el adaptador HTTP real** (`HttpGateway` contra un servidor `node:http` en un puerto efímero, no contra el `FakeGateway`): redirecciones, protocolo roto, cuerpo cortado, enorme, lento, `Content-Type` incorrecto, vacío, 5xx con detalle interno… frío y activo; una operación con efectos con el Gateway frío que no despierta **no se envía**.
9. **Casos de seguridad:** sin sesión → 401 y el Gateway no se toca; claves de más (importes, canal, proveedor, `userId`) → 400; lista blanca de salida (nunca el documento completo, la referencia de pago ni campos internos); el `type`/`detail` del Gateway no sale; los accesos a recursos de usuario los filtra el Gateway por el `sub` del token que el BFF reenvía sin cambiar (el BFF no acepta `userId` ni `owner`; lo ajeno es 404); sin PII ni secretos en los registros; sin rutas de administrador; límite de ritmo.
10. **Autoauditoría adversarial en la bitácora**, antes de pedir la auditoría: el developer intenta romper CADA endpoint nuevo como lo haría un auditor hostil (entradas límite y hostiles, claves y cabeceras manipuladas, respuestas hostiles del Gateway, reintentos y carreras, fuga de datos), anota qué probó y qué encontró, y corrige antes de entregar.
11. **`movil-verify.ps1` en verde en un clon limpio** y `gh pr checks` en verde.

### 4.2 Alcance estándar de auditoría (el de MOVIL #6 a #8, con el riesgo asumido)

- **Qué se verifica (en un clon limpio, solo los pasos de CI):** lint de la raíz, Jest de las herramientas de la app, build, Jest y `npm audit --audit-level=high` del BFF, `dotnet test` de la app, el diff de la REGLA A (vacío), CI del PR, imagen Docker del BFF con `PORT=8080` y la conformidad con el contrato (§4.1).
- **Bloquea siempre:** seguridad, autenticación y PII; una prueba de tarea o de seguridad que falla; un ítem del checklist de cierre incumplido; un incumplimiento del contrato (forma cerrada, tipos y formatos compatibles con .NET, identidad, validación de salida); una tarea no implementada.
- **Riesgo asumido (decisión del humano, MOVIL #7 y #8):** una respuesta **semánticamente absurda** que cumple la forma de v2 y solo produce el Gateway simulado (propio y con su contrato v2 auditado) queda como **observación**, no como hallazgo. Las observaciones van a `BACKLOG.md` y no son obligatorias.
- El despliegue del BFF lo hace el humano **una vez**, solo desde `main`, tras aprobar y fusionar; la auditoría de despliegue es corta.

---

## 5. Entorno, pruebas en el teléfono, compilación y firma

### 5.1 Entorno verificado por el humano
| Pieza | Estado |
|---|---|
| Teléfono físico | Android 16 (API 36), detectado por `adb` |
| SDK de .NET | 10.0.202 y 10.0.203; `global.json` de la app fija 10.0.203 (`rollForward: latestPatch`) |
| Carga de trabajo | `maui-android` instalada |
| Android SDK | en `%LOCALAPPDATA%\Android\Sdk` (por omisión de `InstallAndroidDependencies`) |
| JDK | 17 (Microsoft), instalado por `InstallAndroidDependencies`. Hay también JDK 25 y 26, **incompatibles**: el build siempre lleva `JavaSdkDirectory` explícito |
| Prueba de humo | Plantilla MAUI compilada en local con `-m:1` y ejecutada en el teléfono: **funciona** |

**Las cifras de memoria estimadas en la primera versión de este documento quedan reemplazadas por esa medición real:** la compilación local con `-m:1` funcionó en esta máquina. Las reglas prácticas se mantienen sin cifras: una sola compilación a la vez, con `-m:1` y servidores de compilación apagados al terminar (`dotnet build-server shutdown`); no compilar la app a la vez que `local:up` con todos sus servicios; no usar el emulador; correr solo las pruebas del servicio tocado (AGENTS: nunca `npm test` de toda la raíz). Si en M1 aparece algún problema de memoria, se registra la medición en la bitácora.

### 5.2 Ciclo diario de desarrollo (D14): local, teléfono por USB
```powershell
# Rutas definidas en el archivo local ignorado por git (apps/mobile/local.build.ps1) o en el README: $AndroidSdk, $Jdk17
dotnet build apps/mobile/src/FlightPlatform.Mobile -t:Run -f net10.0-android -m:1 `
  -p:AndroidSdkDirectory=$AndroidSdk -p:JavaSdkDirectory=$Jdk17
```
La lógica del día a día (validaciones de forma, ViewModels, cliente, sesión) se prueba con `dotnet test apps/mobile/tests/FlightPlatform.Mobile.Core.Tests` (sin MAUI, sin teléfono).

### 5.3 Puerto local del BFF y `adb reverse` (D6)
**Puerto local del BFF: `4100`.** Comprobado el 2026-11-24 contra `scripts/local-platform/{up.ps1,common.ps1}`, `infra/docker-compose.yml`, `docs/dev/*.md` y el código de `platform/` (las dos únicas coincidencias de «4100» son milisegundos en pruebas, no puertos):

| Puerto | Quién |
|---|---|
| 3000 | API Gateway |
| 3100 | ESB |
| 4000 | Servicio GraphQL |
| **4100** | **BFF móvil (nuevo; libre)** |
| 5173 | Web (Vite) |
| 54329 | Acceso local de pruebas de la web (`local-auth.cjs`, hace de Supabase) |
| 50051–50057 (y 50058/50059 que citan las guías) | Microservicios gRPC |
| 15432 / 5432 | Postgres (Docker local / puerto interno) |
| 5672 / 15672 | RabbitMQ |

Con el teléfono por USB:
```powershell
adb reverse tcp:4100  tcp:4100    # el BFF local
adb reverse tcp:54329 tcp:54329   # solo la AUTENTICACIÓN local de pruebas
```
**Qué es 54329:** `scripts/local-platform/local-auth.cjs`, un emisor local de tokens que hace de **Supabase Auth** (inicio de sesión y firma de JWT) para la plataforma local. **No es una base de datos** y no expone datos de negocio (las bases, 15432/5432, no se redirigen). El teléfono solo alcanza así lo permitido: el BFF (4100) y la autenticación. Si el humano usa el Supabase real del proyecto en el teléfono, el 54329 no se redirige.
En depuración la app usa `http://localhost:4100` y `http://localhost:54329` (solo para autenticación); el tráfico en claro está permitido **solo a `localhost` y solo en depuración** (`network_security_config` de la configuración Debug); en Release no hay tráfico en claro. Antes de levantar el BFF, `Test-NetConnection 127.0.0.1 -Port 4100` debe fallar (puerto libre). `scripts/local-platform/up.ps1` no levanta el BFF: en M1 se levanta con `npm --prefix apps/mobile-bff run dev` (no se modifica `up.ps1` salvo que el humano lo pida).

### 5.4 Distribución: APK sin tienda, firma solo local (D9, D14)
- **GitHub Actions (`mobile-ci.yml`, `ubuntu-latest`)** compila el APK de Release **sin firmar** y lo publica como *artifact*. **No hay ninguna clave de firma en el repositorio, en GitHub Secrets ni en el workflow**: CI no puede firmar aunque quisiera. **Verificado en M1 (2026-11-28):** una compilación Release deja `app.gabatair.mobile.apk` **sin firmar y sin alinear** (`apksigner verify` → `DOES NOT VERIFY`) y además `app.gabatair.mobile-Signed.apk` firmado con la clave de **depuración** (`CN=Android Debug`); `mobile-ci.yml` descarta el segundo, publica solo el primero como `GabatAIR-unsigned.apk` y falla si `apksigner verify` lo da por bueno. Verificación obligatoria en M1: comprobar que el artefacto **no** va firmado con la clave de depuración que .NET puede aplicar por omisión en Release; si lo estuviera, el workflow publica el APK sin firma (`*-unsigned`) y el procedimiento de abajo lo firma de todos modos (`apksigner sign` reemplaza cualquier firma anterior).
- **Procedimiento de firma local (lo ejecuta el humano):**
  1. *Una sola vez*, crear la clave **fuera del repositorio** (y con copia de respaldo propia; si se pierde no se puede actualizar la app instalada):
     `keytool -genkeypair -v -keystore <carpeta-fuera-del-repo>\gabatair-release.jks -alias gabatair -keyalg RSA -keysize 4096 -validity 10000` (la contraseña la elige el humano; no se escribe en archivos ni en la línea de comandos).
  2. Descargar el APK sin firmar del *artifact* del workflow.
  3. Alinear **antes** de firmar (requisito de las firmas v2+): `zipalign -p -f 4 GabatAIR-unsigned.apk GabatAIR-aligned.apk` (de `build-tools` del Android SDK).
  4. Firmar: `apksigner sign --ks <ruta>\gabatair-release.jks --ks-key-alias gabatair --out GabatAIR-<versión>.apk GabatAIR-aligned.apk` (la contraseña se pide por consola).
  5. Verificar: `apksigner verify --verbose --print-certs GabatAIR-<versión>.apk` (debe listar la clave `gabatair`, no la de depuración).
  6. Instalar: `adb install -r GabatAIR-<versión>.apk`.
  - El archivo `.jks` y su contraseña **nunca** van a git ni a GitHub Secrets; `*.jks`, `*.keystore` y `local.build.ps1` van en `.gitignore`. El README de la app repite este procedimiento.
- Cuando el humano **suba de versión** (`ApplicationVersion` de la app), la firma debe ser con la misma clave, o Android rechaza la actualización.

---

## 6. Plan de entregas

Cada entrega: rama `feat/movil-<M>-…`, un solo developer activo, ADR, bitácora, checklist de cierre, auditoría de código antes del merge, y verificación de la regla A. «NO incluye» lo deja fuera a propósito.

| Entrega | Alcance | NO incluye | Criterio de aceptación |
|---|---|---|---|
| **M1 — Esqueletos, autenticación, proxy y búsqueda** | **BFF:** `apps/mobile-bff` (config, JWT/JWKS, límite de ritmo, cliente del Gateway con lista blanca, errores §2.4, correlación), E01, E02, E03, E05, E06; OpenAPI y ejemplos; CI y Dockerfile; despliegue en Cloud Run (lo hace el humano). **App:** `apps/mobile` (Core + MAUI + pruebas), tokens generados (`Tokens.xaml`), fuentes, iconos, Shell sin pestañas (inicio público con cabecera y menú), **inicio de sesión/registro/verificación/recuperación/cierre**, búsqueda y resultados, estado de vuelo, «Acerca de» y créditos. Pruebas manuales en teléfono por USB; espera por arranque en frío (§2.8); APK sin firmar desde CI y procedimiento de firma local (§5.4). **Paso manual del humano:** agregar `gabatair://auth/callback` a las URL de redirección de Supabase. | Compra, reservas, postventa, check-in, agregadores, pase sin conexión | BFF: lint/build/jest/audit/imagen con `/health` SERVING; pruebas de seguridad (token inválido, sin rutas admin, sin PII); integración contra el Gateway real (Render) a través del BFF desplegado (decisión del humano, H7 de la auditoría MOVIL #1: el stack local exige `.env` con secretos —p. ej. `microservices/inventory-service/.env`— y más memoria de la disponible, y la app ya se probó contra el Gateway real; la comprueba `apps/mobile-bff/scripts/smoke-remote.ps1`, que recibe la URL del BFF por parámetro). App: `dotnet test` verde (vectores de tokens, cliente, sesión de un solo vuelo); APK compilado en CI; el humano inicia sesión en su teléfono y busca un vuelo real; sin hex literales (linter). **Criterios obligatorios de M1 (no se cierra sin ellos):** (1) el APK de CI sale **sin firmar**, no con la clave de depuración (se comprueba con `apksigner verify` sobre el artefacto); (2) `npm run lint` de la raíz, `check-deploy-env.cjs` y `verify-workspace-dist.cjs` no se ven afectados por `apps/mobile-bff`, sin tocar `package.json` ni `package-lock.json` de la raíz; (3) PKCE con `gabatair://auth/callback` funciona contra el Supabase del proyecto (registro, verificación y recuperación; `email_verified` presente tras renovar); (4) se miden y se registran en la bitácora los arranques en frío reales de Cloud Run y de Render, y se ajustan los plazos (**H8, decisión del humano 2026-12-07: el arranque en frío de Render se declara NO APLICABLE**: `uptime_seconds` de 410 749, unos 4,75 días, en `/api/v2/vuelos/health`; el servicio no duerme y forzarlo a dormir afectaría a la web y a Booking —REGLA A—. Quedan medidos Cloud Run en frío, 2,6 s, y la cadena completa, 3,9 s; los plazos de 45 s y 90 s se mantienen como margen) de §2.8 |
| **M2 — La compra** *(2026-12-08: diseño y código en la misma entrega, sin fase de diseño aparte)* | **BFF:** E04 (agregador de mapas de asientos), E08 (retener), E09 (estado de la retención), E10 (liberar), E11 (comprar) y E24 (ya existe desde M1), con la derivación de `paymentReference` desde la `Idempotency-Key` y el 502 de reemplazo de `guardOutput` validado. **App:** la compra exige sesión (buscar sigue siendo público; sin sesión se inicia y se vuelve a la oferta elegida); oferta con tarifas por cabina → mapa de asientos (opcional) → pasajeros (una pantalla por pasajero, forma local + E24 al continuar) → pago simulado igual al de la web, sin escenarios de prueba → confirmación con el PNR; cuenta regresiva de la retención; idempotencia persistente (una clave UUID v4 por intento, guardada antes de enviar); errores por campo. Pantallas con `Styles.xaml`, iguales a la web (pares de capturas en `docs/dev/evidencia/M2-visual/`). `movil-verify.ps1` y la lista de comprobaciones en el teléfono (`docs/dev/movil-pruebas-manuales.md`). | Mis reservas, postventa, estado de vuelo, check-in, pases; equipaje adicional al comprar (la web lo ofrece en el formulario de pasajeros; en la app llega con la postventa de M3) | **Definición de listo por endpoint (§4.1) para E04 y E08–E11**; E24 devuelve las mismas incidencias que `passenger-rules`; la forma local nunca es más estricta que el servidor (excepción: `scope: ui`, D11); compra sin respuesta: la app consulta el estado (E09) antes de ofrecer reintentar y reutiliza la MISMA `Idempotency-Key`; 409 `IDEMPOTENCY_KEY_REUSED` con `retryAfterSeconds` = «en curso» (esperar y consultar) y sin él = «otros datos» (error de la app, no se reintenta); la app no envía importes; `invalidParams` de Reservation en el campo y el pasajero correctos; autoauditoría adversarial en la bitácora; `movil-verify.ps1` verde en un clon limpio y `gh pr checks` verde; el humano ejecuta la lista de comprobaciones en el teléfono (compra completa contra el Gateway real, reintento con la misma clave sin duplicar, vencimiento de la retención y compra sin sesión). **El BFF se despliega UNA vez, después de que la auditoría de código apruebe y se fusione.** |
| **M3 — Mis reservas, postventa, estado de vuelo, check-in y pases** *(arrastra el riesgo H3 aceptado de la auditoría MOVIL #11: al llegar a 00:00 con E09 fallando el pago puede seguir habilitado; el servidor rechaza la compra con una retención vencida —`HOLD_EXPIRED` 410, probado— y no hay cobro indebido posible; M3 lo cierra deshabilitando el pago al llegar a cero sin confirmación)* | **Estado de vuelo (E05, ya servido por el BFF desde M1; decisión 2026-11-28)**, accesible desde Inicio y desde el detalle. BFF: E07 (inicio, agregador), E12, E13 (agregador), E14–E20, E23, E21 (agregador) y E22. App: Inicio, Mis viajes (paginación), Detalle, Gestionar (equipaje, asientos, cambio de fecha con cotización, cancelación con cotización), **check-in y pases con QR** (ZXing.Net, ADR-M3-01), **pase sin conexión cifrado** (D13) con acceso desde Inicio, Mis viajes y Detalle, y borrado tras el vuelo o cuando el servidor lo invalida. *(Brillo del pase y compartir/guardar: H11 de MOVIL #17, riesgo aceptado, pasan a M4.)* | Accesibilidad de cierre, modo avión, firma y guía (M4); brillo del pase y compartir/guardar una copia (H11 de MOVIL #17, riesgo aceptado → M4) | Definición de listo por endpoint (§4.1); pruebas de cada agregador con cada parte opcional caída; cotizaciones vencidas manejadas (`QUOTE_EXPIRED`, `CHANGE_OFFER_EXPIRED`); acciones solo las de `availableActions`; aislamiento entre dos usuarios (404); el QR decodificado = `barcode` exacto; check-in con pases caídos no repite el check-in; pase visible sin red y borrado al cerrar sesión; fuera de ventana → mensaje del servidor |
| **M4 — Accesibilidad, modo avión, firma, guía y entrega** *(arrastra, además, los riesgos aceptados de la auditoría MOVIL #17: **H4** — un 429 de una parte opcional descarta el agregado completo —, **H5** — el check-in se oculta con la ida emitida y la vuelta dentro de la ventana — y **H11** — brillo del pase y compartir o guardar una copia —, **H1 y H2 de MOVIL #19** — una cancelación puede enviarse tras un check-in en curso con reintento 409 `CHECK_IN_NOT_AVAILABLE`, y un cambio de asiento rechazado tras un 409 «en curso» deja la intención bloqueada hasta que M4 agregue cómo descartarla —, y **H4 de MOVIL #18** — un mensaje de la operación anterior puede publicarse tras cambiar de cuenta, cosmético y sin datos —; ver ADR-M3-01) *(arrastra H4 de la auditoría MOVIL #11, riesgo aceptado: la protección general de TODOS los comandos de la app contra excepciones inesperadas; los manejadores que fallaban de verdad ya se protegieron en b54f931)* | Accesibilidad (TalkBack, texto al 200 %, áreas de 48 dp, contraste) con revisión manual; modo avión y errores de red; firma del APK (clave fuera del repositorio) y flujo de descarga; guía `docs/dev/movil-guia.md`; (opcional) Appium en 2–3 flujos; ganchos de OpenTelemetry. Absorbe el backlog heredado de M1 (abajo). | Tiendas de aplicaciones, notificaciones push, App Links, modo oscuro | Lista de verificación de accesibilidad firmada por el humano; APK firmado instalable; guía reproducible desde un clon limpio |

**Backlog heredado de M1 (auditoría MOVIL #8) y su entrega:** el 502 de reemplazo de `guardOutput` que salía sin validar (O8.2) **entra y se cierra en M2**; el 503 transitorio del health v2 (O8.1; en §7.1 es **H-5**) pasa a **M3** (cuando E07/E13 dependen del health); la medición del consumo de la descompresión previo a la cancelación (O8.3), mover el generador de tokens y la telemetría (F12d; O8.5) quedan en **M4**.

Con D1 = A no hay entrega de servidor previa a M2. Si algún día se reabre D1 con el canal MOBILE, se inserta una entrega S1 (ADR propio, auditoría y verificación de la regla A).

---

## 7. Riesgos, hallazgos aparte y preguntas abiertas

### 7.1 Hallazgos aparte (sin acción en este frente)

| # | Hallazgo | Detalle |
|---|---|---|
| **H-1** | **Las reglas solo de interfaz no las valida el servidor** (cédula ecuatoriana de 10 dígitos; rango de fecha de nacimiento y de vencimiento). | Ya registrado en B-007 y B-009 para la web: el mismo hueco existe allí y existirá en la app. Moverlas al servidor (`packages/shared/src/passenger-rules.ts`) **exigiría revisarlo antes contra la REGLA A**: Reservation podría empezar a **rechazar peticiones de Booking** (que envía pasajeros por el contrato v2 con documentos de 5–20 letras o números) que hoy acepta. No se hace nada en M0; la app las aplica solo como `scope: ui`. |
| **H-2** | **Créditos de fotos en la web.** | La web **sí muestra los créditos** (autor y licencia con enlaces, en un desplegable del pie de `AppLayout.tsx`, y el crédito de la foto del encabezado en `HomePage.tsx`), pero **no indica que las fotos fueron modificadas** (redimensionadas a 960 px de ancho; solo `packages/brand/assets/photos/CREDITS.md` lo dice). Seis de las siete son **CC BY-SA** (3.0/4.0), que exige indicar los cambios y compartir la adaptación con la misma licencia; la restante es CC BY 2.0. Queda como hallazgo de la web; la app sí lo indicará (§3.5). |
| **H-3** | **El teléfono en la app es menos estricto que en la web.** | La web valida por país con `libphonenumber-js/min`; la app (forma E.164) y E24 (solo `PHONE_PATTERN`) no. Es coherente con «el servidor solo exige E.164», pero un número con largo imposible para su país pasa en la app y la web no lo dejaría. Si molesta, se evalúa más adelante exponer esa validación en el BFF. |
| **H-4** | **El `Retry-After` del 409 «operación en curso» comparte código con el 409 «clave reusada con otro cuerpo» (`IDEMPOTENCY_KEY_REUSED`).** | Se distinguen por la cabecera `Retry-After` (con ella = en curso). Sin acción en este frente (bitácora de M2). |
| **H-5** | **El `GET /api/v2/vuelos/health` del Gateway respondió 503 transitorio** (con JSON del propio Gateway) y minutos después `HEALTHY`. | **Renumerado:** la bitácora de M1 lo llamó «H8 provisional»; ese número puede chocar con la cuenta del frente de Codex, así que aquí es **H-5**. Es la salud del contrato v2, que Booking puede consultar: cualquier cambio exige revisarlo contra la REGLA A. **Sin acción aquí; para el frente de Codex.** |
| **H-6** | **El Gateway no publica el mapa de asientos de una reserva,** solo el de una oferta (`GET /offers/{offerId}/seatmap`; con un `bookingId` responde 404). | M3 deja el cambio de asientos como entrada escrita (`12B`) validada por el servidor (ADR-M3-01, decisión 9). Un mapa visual exigiría un cambio en el Gateway: queda en el backlog como fuera de alcance. |

### 7.2 Riesgos y preguntas

| # | Riesgo / pregunta | Mitigación o estado |
|---|---|---|
| R1 | **Arranque en frío acumulado:** app → BFF (Cloud Run, mínimo 0) → Gateway (Render gratuito) → ESB → servicios | Diseñado en §2.8: plazos largos, despertar previo de las escrituras, reintento automático de lecturas y pantalla de espera. Se miden los arranques reales en M1 |
| R2 | **Cupo compartido por `sub`** en el Gateway: los agregadores gastan varias llamadas, y comparte cupo con la web | Tope de 8 llamadas por llamada de la app; límite del BFF más bajo; medir en M3 |
| R3 | **El BFF es público y la app no se puede atestar** | Igual que la web; la barrera real es el JWT, los topes por usuario y el límite por `sub` |
| R4 | **Esquema propio `gabatair://` interceptable** | PKCE; **paso manual del humano en M1:** agregarlo a las URL de redirección de Supabase; App Links como mejora |
| R5 | **Dependencia de E24 para validar reglas** | La app no bloquea si E24 falla; la compra valida siempre; E24 se prueba contra el paquete compartido |
| R6 | **Las reglas `scope: ui` se repiten en tres sitios** (web, app y ningún servidor) | H-1; constantes marcadas en una sola clase de la app |
| R7 | **Fotos CC BY-SA:** la adaptación debe indicarse y compartirse igual | Pantalla de créditos generada; «redimensionada» visible (H-2) |
| R8 | **Pase sin conexión guarda un dato sensible** (`barcode`) | Cifrado con Keystore, solo reservas futuras, borrado tras el vuelo y al cerrar sesión (D13) |
| R9 | **Topes compartidos con la web** (D1 = A) | Documentado; si molesta, reabrir D1 con la entrega de servidor S1 |
| R10 | **`email_verified` solo llega tras renovar el token** | La app renueva tras confirmar el correo; probar en M1 |
| R11 | **El BFF duplica el catálogo de errores de GraphQL** | Prueba de deriva; extraerlo a un paquete común queda en BACKLOG |
| R12 | **Diferencia de edad (Q-010) con Booking** | Sigue en BACKLOG (B-002); la app y E24 usan la regla vigente de Reservation |
| R13 | **Firma del APK:** perder la clave impide actualizar la app instalada | Respaldo propio del humano; procedimiento en §5.4 |
| R14 | **CI puede firmar el APK Release con la clave de depuración por omisión de .NET** | Verificar en M1 (§5.4); la firma final siempre es local |
| R15 | **`apps/mobile-bff` fuera de los workspaces:** el lint/CI de la raíz podrían no cubrirlo o exigir cambios | Verificar en M1 (§2.7 punto 4); su CI propio cubre lint, build y pruebas |
| R16 | **PKCE con esquema propio en el GoTrue del proyecto** | Verificar en M1 que `signup`/`recover` aceptan `code_challenge` y el canje `grant_type=pkce` |

---

## 8. DECISIONES DEL HUMANO (2026-11-24)

Todas decididas. Se conservan las opciones descartadas con su motivo. Las condiciones de cada una están incorporadas arriba y en los ADR (Aceptados).

| # | Decisión | Opciones consideradas | Resultado y condiciones |
|---|---|---|---|
| **D1** | Canal de venta | A. WEB actual · B. MOBILE nuevo | **A (WEB) para M1–M4. Sin cambios de servidor.** La app y el BFF no envían el canal; reabrir solo si los topes compartidos (5 reservas activas, 10 pasajeros/24 h) estorban (R9). |
| **D2** | Tecnología del BFF | A. NestJS · B. Express + Zod · C. .NET minimal API | **NestJS, como app propia del monorepo (`apps/mobile-bff`) con su Dockerfile, separada del Gateway.** Sin tocar el lock de la raíz; dependencias propias; reglas copiadas por script; si hiciera falta algo en la raíz, rebasar sobre `main` tras la entrega de Codex (§2.7). |
| **D3** | Fuente única de las reglas de pasajeros | A. Port a C# + vectores · B. Reglas como datos · C. Validación en el servidor | **C: endpoint de validación (E24) con el paquete compartido; el servidor valida siempre al final; en C# solo validaciones de forma.** A se descartó (duplica la lógica; ver tabla comparativa en §3.4). |
| **D4** | Fuente única de tokens | A. Segunda salida del generador a XAML · B. A mano · C. En ejecución desde el BFF | **A,** con pruebas de actualidad y linter de XAML sin literales. |
| **D5** | API de Android | 24 · 26 · 29+ | **Mínima 26; objetivo 36.** |
| **D6** | Dónde probar | USB con `adb reverse` · emulador · solo CI | **Teléfono por USB con `adb reverse`.** Puerto local del BFF fijado en **4100**, sin conflicto con 3000, 3100, 4000, 5173, 54329, 50051–50059, 15432, 5432, 5672 ni 15672 (§5.3). |
| **D7** | Despliegue del BFF | A. Cloud Run · B. Render | **Cloud Run `us-east1`, mínimo 0 instancias.** Cadena de arranques en frío diseñada en §2.8 (plazos largos, reintento y pantalla de espera). |
| **D8** | Versión de .NET/MAUI | .NET 10 LTS · .NET 9 | **.NET 10 LTS;** `apps/mobile/global.json` fija `10.0.203` con `rollForward: latestPatch`. JDK 17 explícito. |
| **D9** | Distribución | APK sin tienda · Google Play | **APK sin tienda.** La clave de firma **nunca** va a git ni a GitHub Secrets: CI entrega el APK sin firmar y el humano lo firma en local con `apksigner` (§5.4). |
| **D10** | Modo oscuro | Solo claro · claro y oscuro | **Solo claro.** |
| **D11** | Reglas solo de interfaz de la web | Incluirlas (`scope: ui`) · no | **Sí, con `scope: ui`.** Hallazgo aparte H-1 (el servidor no las valida; moverlas exige revisión contra la regla A). |
| **D12** | Ubicación del contrato BFF↔app | `contracts/mobile/` · `contracts/openapi/interno/` | **`contracts/mobile/`.** **No es el contrato con el socio (Booking)**: es una API interna entre la app y su BFF; `contracts/openapi/` queda intacta y su diff sigue vacío. |
| **D13** | Pase sin conexión | Sí · no | **Sí, cifrado** (`SecureStorage`/Android Keystore) y **borrado del teléfono después del vuelo** (§3.6). |
| **D14** | Dónde se compila | GitHub Actions · local | **GitHub Actions para las versiones que se entregan (APK sin firmar). El ciclo diario es local** (§5.2), con rutas explícitas y fuera del repositorio. |
| **D15** | Cliente de Supabase | Cliente fino propio · `supabase-csharp` | **Cliente fino propio sobre `HttpClient`, incluida la renovación del token** (un solo vuelo, §3.3). |

**Pasos manuales del humano:** (M1) agregar `gabatair://auth/callback` a *Authentication → URL Configuration → Redirect URLs* de Supabase; solo la **anon key** va en la app, **nunca la `service_role`**; (M1) crear el servicio de Cloud Run y sus variables la primera vez; (M4 y cada entrega) firmar el APK en local.

**Siguiente paso:** el humano marca la bitácora; después se crea la rama de M1 (`feat/movil-M1-…`) y se ejecuta su plan (§6).
