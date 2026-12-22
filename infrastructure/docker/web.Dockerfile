# syntax=docker/dockerfile:1
# Interface NEXORA (Next.js standalone).

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Sem telemetria de build: um ERP on-premise nao envia nada para lugar nenhum
# durante a construcao do artefato.
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
# A tela de um modulo importa os SCHEMAS dele - `@nexora/module-registry/
# contracts` -, para que tela e API nao discordem sobre o que e valido. Entao o
# modulo, e o que ele depende, entram tambem. MODULO NOVO ACRESCENTA UMA LINHA.
COPY packages/core/package.json packages/core/
COPY packages/api-kit/package.json packages/api-kit/
COPY modules/registry/package.json modules/registry/
COPY modules/inventory/package.json modules/inventory/
COPY modules/sales/package.json modules/sales/
COPY modules/finance/package.json modules/finance/
COPY modules/purchases/package.json modules/purchases/
COPY modules/pos/package.json modules/pos/
COPY modules/fiscal/package.json modules/fiscal/
COPY modules/ecommerce/package.json modules/ecommerce/
COPY modules/central/package.json modules/central/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/ packages/
COPY modules/ modules/
COPY apps/web/ apps/web/
# `@nexora/web...` e a interface MAIS tudo de que ela depende, em ordem
# topologica - inclusive os modulos cujos contratos ela importa.
RUN pnpm --filter "@nexora/web..." build

FROM base AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
USER node
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static     ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public           ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
