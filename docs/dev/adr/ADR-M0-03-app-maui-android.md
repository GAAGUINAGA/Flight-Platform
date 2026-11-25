# ADR-M0-03 — App Android en .NET MAUI: versión, estructura, pruebas y distribución
- Estado: **Aceptado** (decisiones D5, D6, D8, D9, D10, D13, D14 del humano, 2026-11-24) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
App para clientes (sin función de administrador), solo Android. Entorno verificado: teléfono Android 16 (API 36), SDK de .NET 10.0.202/10.0.203, `maui-android`, JDK 17 y Android SDK instalados; hay JDK 25/26 incompatibles; la plantilla MAUI compiló con `-m:1` y corrió en el teléfono.
## Decisión
1. **.NET 10 LTS + MAUI 10, solo `net10.0-android`; API mínima 26, objetivo 36.** `apps/mobile/global.json` fija `10.0.203` con `rollForward: latestPatch`. El build siempre lleva `JavaSdkDirectory` (JDK 17) y `AndroidSdkDirectory` explícitos.
2. `apps/mobile`: `FlightPlatform.Mobile.Core` (net10.0, **sin MAUI**) + `FlightPlatform.Mobile` (MAUI) + `Core.Tests` (xUnit). MVVM con `CommunityToolkit.Mvvm`, Shell, DI estándar, `HttpClient` tipado con handlers, cliente generado del OpenAPI del BFF (`contracts/mobile/`, que **no es el contrato con el socio**).
3. **Solo modo claro.** Pruebas sin emulador; teléfono por USB con `adb reverse` (BFF local en 4100).
4. **Pase sin conexión cifrado (`SecureStorage`/Keystore), borrado del teléfono tras el vuelo.**
5. **Distribución: APK sin tienda.** GitHub Actions entrega el APK **sin firmar**; el humano lo firma en local con `zipalign` + `apksigner`. La clave de firma nunca va a git ni a GitHub Secrets. El ciclo diario es local (`dotnet build -t:Run -f net10.0-android -m:1`); las rutas del SDK/JDK no se escriben en archivos versionados (README o archivo local ignorado).
## Consecuencias
Sin iOS, tienda, push ni App Links. Perder la clave de firma impide actualizar la app instalada. Detalle: `docs/dev/movil-diseno.md` §3 y §5.
