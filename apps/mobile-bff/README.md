# BFF móvil (`apps/mobile-bff`)

Proxy + BFF + Aggregator entre la app Android y el API Gateway. Diseño: `docs/dev/movil-diseno.md` §2; contrato: `contracts/mobile/mobile-bff-openapi.yaml`
(**no es el contrato con el socio**). NestJS fuera de los workspaces de la raíz: **su propio `package.json` y `package-lock.json`**, y su propio `Dockerfile`.
No se toca el `package.json` ni el lock de la raíz.

M1: E01 `GET /mobile/v1/health`, E02 `GET /mobile/v1/config`, E03 `POST /mobile/v1/flights/search`, E05 `GET /mobile/v1/flights/{n}/status`,
M3 (mis viajes y postventa): E07 `GET /mobile/v1/home`, E12 `GET /mobile/v1/bookings`, E13 `GET /mobile/v1/bookings/{id}`, E14 `GET …/baggage-options`, E15 `POST …/baggage`, E16 `PUT …/seats`,
E17 `POST …/date-change/quotes`, E18 `POST …/date-change`, E19 `GET …/cancellation-quote`, E20 `POST …/cancel`, E21 `POST …/check-in` y E22 `GET …/boarding-passes` (E23 queda fuera; ADR-M3-01).
E06 `GET /mobile/v1/me`, E24 `POST /mobile/v1/passengers/validate` y E25 `GET /mobile/v1/airports` (la lista de aeropuertos del buscador, la misma de la web). Lista cerrada de rutas del Gateway (`ALLOWED_GATEWAY_ROUTES`): nada de administración.

## Comandos

```powershell
npm ci --prefix apps/mobile-bff
npm run build --prefix apps/mobile-bff       # tsc (Jest no verifica tipos)
npm test --prefix apps/mobile-bff            # Jest (*.test.ts; la raíz solo recoge *.spec.ts)
$env:GATEWAY_BASE_URL = "http://localhost:3000"; $env:JWT_ISSUERS = '[{"iss":"…","aud":"authenticated","jwksUri":"…"}]'
npm run dev --prefix apps/mobile-bff         # puerto 4100 (PORT=4100)
```

Puerto local **4100** (libre frente a 3000, 3100, 4000, 5173, 54329, 50051–50059, 15432, 5432, 5672 y 15672). Para detenerlo, solo ese proceso
(por PID o por el puerto 4100); no cierres todos los procesos de Node.

## Copia de lo compartido con la web (no versionada)

E24 ejecuta `checkPassengerFields` y `checkPassengerSet` de `packages/shared/src/passenger-rules.ts`; E25 y las reglas del buscador de E03 usan la tabla de aeropuertos y «hoy en la zona del
aeropuerto» de la web. `scripts/sync-shared-rules.cjs` copia a `src/vendor/` (en `.gitignore`) `passenger-rules.ts`, `countries.ts` y `airport-zones.ts` de `packages/shared/src` (sin importaciones: copia idéntica) y
`airports.ts` y `datetime.ts` de `packages/format/src` (en `airports.ts` solo se reescribe el import de la tabla de zonas a `./airport-zones`). Se genera en `prebuild`/`pretest`/`predev`, en el
Dockerfile y en CI, y `test/rules-copy.test.ts` falla si la copia difiere del original byte a byte.

## Configuración (`.env.example`)

Sin secretos: solo URLs públicas. En producción el servicio no arranca si `GATEWAY_BASE_URL` no es `https`, si `JWT_ISSUERS` no usa `jwksUri` o si
`TEST_PAYMENT_SCENARIOS=true`. Arranques en frío (§2.8): `GATEWAY_TIMEOUT_MS` 8000, `GATEWAY_COLD_TIMEOUT_MS` 45000, `GATEWAY_COLD_AFTER_MS` 600000. Escrituras (E08–E11): `GATEWAY_WRITE_TIMEOUT_MS` 30000 (ADR-M2-01).

## Imagen

`sh apps/mobile-bff/scripts/image-smoke.sh` (desde la raíz; contexto = raíz): construye, arranca con `NODE_ENV=production` y `PORT=8080` con datos ficticios,
comprueba `/mobile/v1/health`, que la copia de reglas se generó dentro de la imagen, que una ruta de administración da 404 y que no corre como root.
