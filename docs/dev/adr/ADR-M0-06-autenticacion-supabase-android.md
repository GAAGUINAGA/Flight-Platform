# ADR-M0-06 — Autenticación con Supabase desde Android
- Estado: **Aceptado** (decisión D15 del humano, 2026-11-24) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
La web usa `@supabase/auth-js` con PKCE, `signInWithPassword` y `signOut({ scope: 'local' })`. El rol sale del claim firmado `app_role`; el Gateway exige `email_verified`. La app es pública: todo valor del APK es público.
## Decisión
1. **La autenticación va directo de la app a Supabase, sin pasar por el BFF.** Cliente fino propio sobre `HttpClient` (signup, token con `password`/`refresh_token`/`pkce`, recover, resend, logout), **incluida la renovación del token** (un solo vuelo; proactiva a ≤ 60 s de `exp` y una vez tras un 401).
2. Inicio de sesión con contraseña sin navegador. PKCE (S256) con el esquema `gabatair://auth/callback` solo para los enlaces del correo; el *verifier* persiste en `SecureStorage`.
3. Tokens en `SecureStorage` (Keystore); `android:allowBackup=false`.
4. **Solo la anon key** en la app; nunca la `service_role`.
## Pasos manuales del humano (M1)
Agregar `gabatair://auth/callback` a las URL de redirección permitidas de Supabase.
## Por verificar en M1
Que el GoTrue del proyecto acepta `code_challenge` en signup/recover y el canje `grant_type=pkce`; que `email_verified` llega tras renovar el token.
## Consecuencias
Un esquema propio es reclamable por otra app (PKCE lo neutraliza); App Links quedan como mejora. Detalle: `docs/dev/movil-diseno.md` §3.3.
