# Flight Platform

Fuentes de verdad, en orden: `contracts/openapi/vuelos-openapi.yaml`,
`docs/audit/context/PLAN.md`, `docs/audit/context/investigacion-base.md` y este
archivo. El contrato OpenAPI no se modifica.

El plan define el rol developer en §4.1, §4.2 y las plantillas en §4.3:
ejecuta la prueba de cada tarea, no modifica `contracts/openapi/` ni debilita
pruebas. El rol auditor sigue §4.1, §4.2 y §4.4, verifica en un clon limpio y
emite el informe con la plantilla de §4.3.

## Desarrollo

- Mantén `domain/` libre de NestJS, Prisma e infraestructura; casos de uso y
  puertos van en `application/`, adaptadores en `infrastructure/`.
- Ejecuta la prueba indicada por cada tarea antes de marcarla como terminada.
- Cada RPC valida su entrada con Zod; los accesos a recursos de usuario se
  filtran por owner y los RPC administrativos exigen rol.
- No registres PII ni secretos. No subas `.env` reales.
- Registra decisiones no cubiertas por el plan en `docs/dev/adr/` y cada sesión
  en `docs/dev/progress/`.

## Comandos

```powershell
npm install
npm run lint
npm test
npm run build
npm run gen:contracts
docker compose -f infra/docker-compose.yml up -d
```

Regenerar contratos (solo a mano; el código generado está versionado y ni el CI ni los Dockerfiles lo ejecutan). `protoc` viene de `grpc-tools`, que vive aparte en `tools/proto-gen` (fuera de `workspaces`; ADR-F12d1-05, «tar (T17c)»):

```powershell
npm ci --prefix tools/proto-gen
npm run gen:contracts
```

Llaves y token de prueba para el Gateway local (ver ADR-4-01; `infra/dev-keys/`
está ignorado por git y la privada nunca se imprime):

```powershell
npm run dev:token -- --init-keys
npm run dev:token -- --sub local-user --app-role customer --scope "flights:read"
```

Para desarrollo local usa Node 20 (ver `.nvmrc`). Los contratos se generan en
`packages/contracts`; los servicios gRPC se prueban contra Postgres local.

Antes de ejecutar las pruebas de un servicio en un clon limpio, genera su
cliente Prisma y construye las utilidades compartidas:

```powershell
npm run prisma:generate -w @flight-platform/<servicio>
npm run build -w @flight-platform/shared
npm test -w @flight-platform/<servicio> -- --runInBand
```

Para PRC-12 (Pricing contra Inventory local), antes de ejecutar la prueba en el
checkout principal genera los dos clientes en este orden. El setup de prueba
carga `microservices/inventory-service/.env` con dotenv, sin override ni salida
de valores; en un clon limpio sin ese archivo falla rápido. No dejes servidores
externos en ejecución:

```powershell
cd microservices/inventory-service; npx prisma generate; cd ../..
cd microservices/pricing-service; npx prisma generate; cd ../..
npx jest microservices/pricing-service/test/integration/inventory-real.spec.ts --runInBand --verbose
```

Web (F12c-2a, `platform/web`; guía `docs/dev/f12c2a-web-despliegue.md`). Las pruebas de la web usan Vitest (`*.test.ts(x)`), las de los paquetes
compartidos Jest (`*.spec.ts`, requieren `npm run build -w @flight-platform/shared`). El e2e necesita la plataforma local con la web y un navegador instalado (Edge o Chrome):

```powershell
npm run codegen -w @flight-platform/graphql-schema      # regenera tipos y documentos tras tocar el SDL o las operaciones
npm run build -w @flight-platform/design-tokens          # regenera tokens.css tras tocar tokens.ts
npx jest packages scripts/local-platform/local-auth.spec.ts --runInBand
npm test -w @flight-platform/web
npm run local:up -- -SkipDocker -Web                     # plataforma + acceso local de pruebas + web en http://localhost:5173
npm run test:e2e -w @flight-platform/web
npm run local:down
```

## Reglas aprendidas (obligatorias)
- **Regla permanente (decisión del humano, 2026-11-22, precisada en la entrega 2; PLAN §1.5):** Ningún cambio puede MODIFICAR el contrato con Booking (contracts/openapi/vuelos-openapi-v2.yaml y la forma de los eventos y webhooks) ni OBLIGARLOS A CAMBIAR nada de su lado. SÍ se permite CUMPLIR lo que el contrato ya declara (por ejemplo, llenar un campo declarado que hoy enviamos vacío o ausente), avisando a Booking antes del despliegue. Un cambio que el contrato admite pero que altera lo que Booking recibe hoy de una forma que podría obligarlos a adaptarse (por ejemplo, un código de respuesta distinto) NO se hace. Si una mejora no cumple esto, queda en el BACKLOG como fuera de alcance.
- Un solo developer activo a la vez. Trabaja en una rama `feat/<FASE>-<servicio>` en el checkout principal; sin worktrees.
- Prisma: `prisma` y `@prisma/client` fijados en `6.12.0` exacto (versiones posteriores traen deepmerge-ts con vulnerabilidad alta).
- El cliente de Prisma es código generado e ignorado por git: el workflow de CI debe ejecutar `prisma generate` antes de lint, build y test.
- CI ejecuta solo lint, build, `npm audit --audit-level=high` y pruebas unitarias del servicio. Integración, concurrencia y seguridad se ejecutan en local y en la auditoría (clon limpio con Docker). Nunca `npm test` de toda la raíz en el workflow de un servicio.
- Las pruebas deben fallar rápido si falta DATABASE_URL y cerrar servidores y conexiones en afterAll aunque beforeAll falle.
- Antes de "listo para auditoría", ejecutar en clon limpio (git clone + npm ci) los mismos pasos del workflow.
- Toda verificación de compilación que se dé por buena debe hacerse desde un clon limpio (`npm ci` y los mismos pasos de build del Dockerfile), nunca solo en el checkout de trabajo, donde quedan restos de compilaciones anteriores.
- No modificar infra/ ni ejecutar docker compose: la base local la administra el humano.
- Las migraciones solo crean o alteran objetos dentro del esquema del servicio. Nunca `CREATE SCHEMA`, `CREATE EXTENSION` ni cambios de permisos: el esquema y los roles los administra el humano (`infra/db/roles.sql`).
- Despliegue solo desde main, después de la auditoría de código (docs/audit/context/flujo-cierre.md).
- Antes de "listo para auditoría", construir la imagen Docker del servicio y ejecutarla con PORT=8080: el health gRPC debe responder SERVING desde el contenedor. Un build exitoso no basta.
- No modificar bitácoras ni informes de otras fases o sesiones: son historial. Las correcciones se registran en una entrada nueva de la bitácora propia.
- Nunca leer .env, .env.supabase, infra/.env ni infra/dev-keys por ningún medio (herramienta de lectura, terminal o scripts). Si una prueba necesita una credencial que no está disponible, detenerse y pedírsela al humano.
- En el clon limpio solo se ejecutan los pasos del workflow de CI (npm ci, prisma generate, lint, build, audit, pruebas unitarias). Las pruebas de integración contra Postgres se ejecutan en el checkout principal, que ya tiene sus .env.
- Todo Dockerfile se verifica construyéndolo en un clon limpio; un build local con dist o .env presentes no cuenta como verificación.
- Las pruebas que cargan el .env de otro servicio (p. ej. PRC-12) las ejecuta el humano o el auditor. El developer registra su resultado como verificación del humano en lugar de bloquearse.
- Comandos contra Supabase (los ejecuta solo el humano): `npx --yes @dotenvx/dotenvx run -f .env.supabase -- <comando>`, desde la carpeta del servicio. Después de cada `migrate deploy` o `seed`, ejecutar `migrate status` y confirmar que el Datasource apunta a pooler.supabase.com.
- Leer un .env (herramienta de lectura, terminal, scripts que impriman valores) está prohibido. Ejecutar pruebas o procesos del propio servicio que cargan su .env internamente (dotenv sin imprimir valores) SÍ está permitido. Las pruebas que levantan otros servicios con sus .env las ejecuta el humano.
- Jest no verifica tipos. Antes de marcar 'listo', ejecutar `npm run build` (tsc) de cada workspace tocado y confirmar 0 errores; el build de la imagen Docker y el CI de despliegue fallan ante cualquier error de tipos.
