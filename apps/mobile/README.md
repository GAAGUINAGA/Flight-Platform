# App Android GabatAIR (.NET MAUI)

Diseño y decisiones: `docs/dev/movil-diseno.md` y `docs/dev/adr/ADR-M0-*`. Solo Android (API mínima 26, objetivo 36), solo tema claro, .NET 10 LTS
(`global.json`: SDK `10.0.203`, `rollForward: latestPatch`).

```
apps/mobile/
  src/FlightPlatform.Mobile.Core   núcleo SIN MAUI: autenticación (Supabase directo), cliente del BFF, espera por arranque en frío, ViewModels
  src/FlightPlatform.Mobile        proyecto MAUI (Android): páginas XAML, almacenamiento seguro, enlace gabatair://
  tests/FlightPlatform.Mobile.Core.Tests   xUnit (sin emulador)
  tools/                           generador de Tokens.xaml desde packages/design-tokens (+ prueba Jest)
```

## Configuración local (NO se versiona)

Copia `local.build.props.example` como `local.build.props` (está en `.gitignore`) y completa:

| Propiedad | Valor |
|---|---|
| `BffBaseUrl` | `http://localhost:4100` con el teléfono por USB y `adb reverse`; la URL de Cloud Run en una versión entregada |
| `SupabaseUrl` | URL del proyecto de Supabase |
| `SupabaseAnonKey` | la **anon key** (pública por diseño). **Nunca** la `service_role`: la app se niega a arrancar con una clave de ese rol y una prueba vigila que no haya claves en el repositorio |

Las rutas del Android SDK y del JDK 17 **no se escriben en archivos versionados**. Se pasan en cada compilación. En PowerShell (Windows):

```powershell
$AndroidSdk = "$env:LOCALAPPDATA\Android\Sdk"          # ajusta si tu SDK está en otro sitio
$Jdk17      = "$env:LOCALAPPDATA\Android\openjdk"      # JDK 17: el 25 y el 26 NO son compatibles
```

Si prefieres no teclearlas, guárdalas en `local.build.ps1` (también en `.gitignore`) y ejecútalo con `. .\local.build.ps1` antes de compilar.

## Ciclo diario (local, teléfono por USB)

```powershell
adb reverse tcp:4100 tcp:4100        # el BFF local
adb reverse tcp:54329 tcp:54329      # SOLO si usas el emisor local de autenticación (local-auth.cjs, que hace de Supabase Auth; no es una base de datos)
cd apps\mobile
dotnet build src\FlightPlatform.Mobile -t:Run -f net10.0-android -m:1 "-p:AndroidSdkDirectory=$AndroidSdk" "-p:JavaSdkDirectory=$Jdk17"
dotnet build-server shutdown         # libera memoria al terminar (la máquina tiene poca)
```

Siempre `-m:1` (un solo proceso de compilación: la máquina tiene 1 a 3 GB libres). En Debug el tráfico en claro está permitido **solo a `localhost`**;
en Release no hay tráfico en claro.

## Pruebas

```powershell
dotnet test tests\FlightPlatform.Mobile.Core.Tests -m:1          # núcleo: autenticación, sesión de un solo vuelo, BFF, arranques en frío, reglas del repositorio
# Desde la raíz del repositorio (tras npm ci): Tokens.xaml debe coincidir con la salida del generador
npx tsx apps/mobile/tools/generate-tokens-xaml.ts                # regenera Tokens.xaml tras tocar packages/design-tokens/src/tokens.ts
npx jest -c apps/mobile/tools/jest.config.cjs
```

## Entrega y firma del APK (sin tienda)

CI (`.github/workflows/mobile-ci.yml`) compila el APK de Release **sin firmar**, comprueba con `apksigner verify` que no lo está y lo publica como
artefacto `GabatAIR-unsigned-apk`. **La clave de firma no está en git ni en GitHub Secrets.** .NET también genera un `*-Signed.apk` con la clave de
**depuración** (`CN=Android Debug`): CI lo descarta y nunca se instala ni se entrega.

Firma local (la ejecuta quien entrega la app; las herramientas están en `build-tools` del Android SDK):

```powershell
$bt = Get-ChildItem "$AndroidSdk\build-tools" | Sort-Object Name | Select-Object -Last 1
# Una sola vez: crear la clave FUERA del repositorio (con copia de respaldo; si se pierde no se puede actualizar la app instalada)
keytool -genkeypair -v -keystore <carpeta-fuera-del-repo>\gabatair-release.jks -alias gabatair -keyalg RSA -keysize 4096 -validity 10000
# Cada entrega: alinear ANTES de firmar, firmar, verificar e instalar
& "$($bt.FullName)\zipalign.exe" -p -f 4 GabatAIR-unsigned.apk GabatAIR-aligned.apk
& "$($bt.FullName)\apksigner.bat" sign --ks <ruta>\gabatair-release.jks --ks-key-alias gabatair --out GabatAIR-0.1.0.apk GabatAIR-aligned.apk
& "$($bt.FullName)\apksigner.bat" verify --verbose --print-certs GabatAIR-0.1.0.apk     # debe mostrar la clave gabatair, no Android Debug
adb install -r GabatAIR-0.1.0.apk
```

(`apksigner` necesita el JDK en el `PATH` o en `JAVA_HOME`.) Las contraseñas se piden por consola; no se escriben en archivos.
