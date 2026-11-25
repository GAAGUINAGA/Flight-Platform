# ADR-M0-06 — Autenticación con Supabase desde Android
- Estado: **Propuesto** (a la espera de D15) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
La web usa `@supabase/auth-js` con `flowType: 'pkce'`, `signInWithPassword` y `signOut({ scope: 'local' })`. El rol sale solo del claim firmado `app_role`; el Gateway exige `email_verified` (lo agrega el hook de Supabase). La app es pública: cualquier valor del APK es público.
## Decisión (propuesta)
1. Cliente fino propio sobre `HttpClient` (signup, token con `password`/`refresh_token`/`pkce`, recover, resend, logout). La app habla con Supabase directamente; el BFF nunca ve contraseñas.
2. Inicio de sesión con contraseña **sin navegador**. PKCE (S256) con esquema propio `gabatair://auth/callback` solo para los enlaces del correo (confirmación y recuperación); el *verifier* persiste en `SecureStorage` entre el registro y el clic.
3. Tokens en `SecureStorage` (Keystore); `android:allowBackup=false`. Renovación de un solo vuelo (Supabase rota el *refresh token*), proactiva a ≤ 60 s de `exp` y una vez tras un 401; si falla, «Sesión expirada».
4. Solo la llave publicable; nunca una secreta. El humano agrega la URL de redirección en Supabase.
## Por verificar en M1
Que el GoTrue del proyecto acepta `code_challenge` en signup/recover y el canje `grant_type=pkce` con el esquema personalizado; que `email_verified` llega tras renovar el token.
## Consecuencias
Un esquema propio es reclamable por otra app (PKCE lo neutraliza); App Links quedan como mejora. Detalle: `docs/dev/movil-diseno.md` §3.3.
