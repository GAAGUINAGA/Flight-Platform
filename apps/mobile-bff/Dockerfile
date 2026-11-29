# BFF móvil (M1). Contexto de build: RAÍZ del repositorio (necesita packages/shared/src/{passenger-rules,countries,airport-zones}.ts y packages/format/src/{airports,datetime}.ts).
# Lock propio (apps/mobile-bff/package-lock.json): no depende del lock ni de los workspaces de la raíz.
FROM node:20-slim AS build
WORKDIR /app
COPY tsconfig.base.json ./
COPY packages/shared/src/passenger-rules.ts packages/shared/src/countries.ts packages/shared/src/airport-zones.ts ./packages/shared/src/
COPY packages/format/src/airports.ts packages/format/src/datetime.ts ./packages/format/src/
COPY apps/mobile-bff/package.json apps/mobile-bff/package-lock.json ./apps/mobile-bff/
WORKDIR /app/apps/mobile-bff
RUN npm ci
COPY apps/mobile-bff/scripts ./scripts
COPY apps/mobile-bff/tsconfig.json ./
COPY apps/mobile-bff/src ./src
# La copia de las reglas se GENERA aquí (prebuild) desde packages/shared; nunca viene del repositorio.
RUN npm run build && npm prune --omit=dev

FROM node:20-slim AS runtime
ENV NODE_ENV=production
RUN groupadd --system flight && useradd --system --gid flight flight
WORKDIR /app
COPY --from=build --chown=flight:flight /app/apps/mobile-bff/node_modules ./node_modules
COPY --from=build --chown=flight:flight /app/apps/mobile-bff/dist ./dist
COPY --from=build --chown=flight:flight /app/apps/mobile-bff/package.json ./package.json
USER flight
ENV PORT=8080
EXPOSE 8080
CMD ["node", "dist/main.js"]
