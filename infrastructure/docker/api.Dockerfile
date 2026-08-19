# syntax=docker/dockerfile:1
# API NEXORA. Build em multiplos estagios: a imagem final nao carrega o
# codigo-fonte TypeScript nem as dependencias de build (SECURITY.md 7.2).

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json      apps/api/
COPY packages/core/package.json packages/core/
COPY packages/contracts/package.json packages/contracts/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/ packages/
COPY apps/api/ apps/api/
RUN pnpm --filter @nexora/contracts --filter @nexora/core --filter @nexora/api build
RUN pnpm --filter @nexora/api --prod deploy --legacy /out
# As migrations viajam com a imagem: sem elas o servico `migrate` nao tem o que
# aplicar, e uma instalacao nova subiria com o banco vazio.
COPY database/migrations /out/database/migrations

FROM base AS runtime
ENV NODE_ENV=production

# `pg_dump` e `pg_restore` do PostgreSQL 17 - a mesma versao do servidor no
# compose. As ferramentas cliente precisam ser iguais ou mais novas que o
# servidor: mais antigas recusam com "server version mismatch", e e assim que
# o backup de um cliente para de funcionar depois de uma atualizacao do banco.
#
# Elas vivem aqui, e nao numa imagem propria, porque o processo de backup usa o
# mesmo codigo da aplicacao - migrations, resolucao de modulos, formato do
# arquivo - e duplicar a imagem duplicaria a chance de as duas divergirem.
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
    && install -d /usr/share/postgresql-common/pgdg \
    && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
       https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] \
https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
       > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-17 \
    && apt-get purge -y curl gnupg \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*

# Nunca roda como root (SECURITY.md 5).
USER node
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /out/dist         ./dist
COPY --from=build --chown=node:node /out/database     ./database
EXPOSE 3001
CMD ["node", "dist/main.js"]
