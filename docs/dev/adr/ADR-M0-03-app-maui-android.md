# ADR-M0-03 — App Android en .NET MAUI: versión, estructura y pruebas
- Estado: **Propuesto** (a la espera de D5, D6, D8 y D14) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
App para clientes (sin función de administrador), solo Android, en una máquina con 1–3 GB de memoria libre.
## Decisión
1. **.NET 10 LTS + MAUI 10**, solo `net10.0-android`; API mínima 26 salvo que el teléfono de pruebas exija menos (versión exacta por verificar en M1; la decisión de fondo es la última LTS).
2. `apps/mobile` fuera de los workspaces de npm: `FlightPlatform.Mobile.Core` (net10.0, **sin MAUI**: ViewModels, reglas, formato, cliente del BFF, sesión) + `FlightPlatform.Mobile` (MAUI: Shell, vistas, recursos) + `Core.Tests` (xUnit).
3. MVVM con `CommunityToolkit.Mvvm`, Shell (pestañas Inicio · Buscar · Mis viajes · Cuenta), DI de `Microsoft.Extensions.DependencyInjection`, `HttpClient` tipado con handlers (auth, correlación, reintento solo de lecturas, errores), cliente generado del OpenAPI del BFF.
4. Pruebas sin emulador: `dotnet test` de `Core`, enlaces XAML compilados, linter de tokens, lista de verificación manual en teléfono por USB (`adb reverse`).
5. El APK se compila en GitHub Actions; en local solo ocasionalmente y con el equipo despejado.
## Consecuencias
- La lógica es probable sin MAUI ni emulador; la capa de interfaz es fina.
- Sin iOS, sin tienda de aplicaciones, sin notificaciones push (fuera de alcance).
- Detalle: `docs/dev/movil-diseno.md` §3 a §5.
