# ADR-F12d1-05 — cross-spawn con aviso crítico (audit-60 H1)
- Estado: Aceptado · Fecha: 2026-12-01 · Fase/Tarea: F12d1 / T17
## Contexto
`npm audit` reporta `cross-spawn@7.0.6` con `GHSA-ghv9-86vm-4v8m` (crítico, inyección de comandos en Windows al lanzar archivos por lotes; rango afectado `7.0.0 - 7.0.6`). `main` ya fija esa versión: es un aviso nuevo, no un cambio de F12d1. Los workflows fallan en `audit:policy` y en `npm audit --audit-level=high`.
Llega solo por herramientas de desarrollo y pruebas, nunca en tiempo de ejecución de los servicios:
- `eslint@9.39.5` → `cross-spawn`
- `jest@30.5.2` → `@jest/core` → `jest-changed-files` → `execa@5.1.1` → `cross-spawn`
- `ts-jest@29.4.14` → `@jest/transform` → `babel-plugin-istanbul` → `test-exclude` → `glob@10.5.0` → `foreground-child@3.3.1` → `cross-spawn`

Todos piden `^7`.
## Decisión
Vía 1: existe una 7.x corregida (`7.1.0`, `7.1.1`, `7.1.2`; la `8.0.0` es una versión mayor y no hace falta). `npm update cross-spawn` sube la entrada del lockfile de `7.0.6` a `7.1.2`; ningún dependiente la frena, así que no hay `overrides` ni excepciones en `scripts/audit-policy.cjs`. Versión final: **7.1.2**, única en el árbol. Solo cambia `package-lock.json` (3 líneas); ninguna dependencia directa cambia de versión.
## Consecuencias
El aviso de cross-spawn desaparece (`npm audit` ya no lo lista). Al terminar la sesión, `npm audit --audit-level=high` sigue en exit 1 por un aviso distinto y posterior: `tar` `GHSA-25MM-R35J-6HGM` (alto, rango `>=7.5.22 <8.0.0`, solo corregido en `tar@8`; llega por `grpc-tools` → `@mapbox/node-pre-gyp@2.0.3`, que pide `^7.4.0`). No se resolvió aquí; queda como bloqueo para el humano (bitácora 2026-11-30_dev_F12d1_1). Si una versión futura de eslint/jest/ts-jest exigiera `^8`, se revisará entonces.
## tar (T17c)
- **Aviso:** `tar` `GHSA-25MM-R35J-6HGM` (alto), corregido solo en `tar@8`. Llegaba por `packages/contracts` → `grpc-tools@1.13.1` → `@mapbox/node-pre-gyp@2.0.3` (`tar ^7.4.0`).
- **Por qué no se sube `tar`:** `node-pre-gyp@2.0.3` usa `tar.extract()` como destino de un `pipe`, y en `tar@8` devuelve una `Promise` (ver T17b: `npm ci` falla con `dest.on is not a function`). Tampoco hay `grpc-tools` más nuevo que lo soporte.
- **Decisión:** sacar `grpc-tools` del árbol de instalación principal. Vive en `tools/proto-gen/` (`package.json` privado, fuera de `workspaces`, versión exacta `1.13.1`, con su propio `package-lock.json`). `packages/contracts/scripts/generate.mjs` toma `protoc` de `tools/proto-gen/node_modules/grpc-tools/bin/protoc.js` y, si falta, termina con el mensaje `npm ci --prefix tools/proto-gen` (no lo instala solo). OpenAPI y `ts-proto` no cambian. Sin `overrides` de `tar` ni excepciones en `scripts/audit-policy.cjs`.
- **Riesgo acotado:** el aviso (extracción de tar al descargar el binario de `protoc`) queda solo en `tools/proto-gen`, que se instala a mano al regenerar contratos; el CI y los Dockerfiles no lo ejecutan, y el código generado está versionado.
- **Volver atrás:** cuando `grpc-tools`/`node-pre-gyp` soporten `tar@8` (o una 7.x corregida), se mueve `grpc-tools` otra vez a `packages/contracts` y se elimina `tools/proto-gen` (anotado en `BACKLOG.md`).

## tar (T17b)
Se probó `overrides: { "tar": "^8.0.0" }` (aviso `GHSA-25MM-R35J-6HGM`, corregido solo en `tar@8`). **Rechazado y revertido.** `tar@8.0.4` exige Node `>=22` y cambia la API (`extract()` devuelve una `Promise`, sin callbacks ni `pipe`); `@mapbox/node-pre-gyp@2.0.3` hace `stream.pipe(tar.extract(...))`. En un clon limpio, `npm ci` falló con exit 1 al instalar `grpc-tools`: `node-pre-gyp install` → `dest.on is not a function` (`lib/install.js:146`). Sin el override, `npm ci` y `grpc-tools` funcionan. No se agregaron excepciones en `scripts/audit-policy.cjs`. El aviso queda abierto hasta que haya un `grpc-tools`/`node-pre-gyp` compatible con `tar@8`, o el humano cambie cómo se instala `grpc-tools`.
