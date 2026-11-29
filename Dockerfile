# syntax=docker/dockerfile:1
# Gotardo Finanças — imagens de produção da API e da web a partir do monorepo.
#   docker build --target api -t gotardo-prod-api .
#   docker build --target web -t gotardo-prod-web .
# Os dois alvos dividem as dependências e o build; o estágio final de cada um
# leva só o necessário e roda como o usuário node (uid 1000).

# node:22-alpine
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS build
# argon2 compila nativo quando não há binário pronto para a plataforma.
RUN apk add --no-cache python3 make g++
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=gotardo-pnpm-store,target=/pnpm/store \
    pnpm fetch --frozen-lockfile --store-dir /pnpm/store
COPY . .
RUN --mount=type=cache,id=gotardo-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm/store
# A web chama a API na mesma origem (Caddy): NEXT_PUBLIC_API_URL vazio.
ENV NODE_ENV=production NEXT_PUBLIC_API_URL=
RUN pnpm turbo run build --filter=@gotardo/api... --filter=@gotardo/web...
# API: node_modules só de produção (pnpm deploy), com o cliente Prisma gerado
# dentro dele e o CLI para o migrate deploy na subida. O generate roda em /out
# porque procura o @prisma/client no node_modules da raiz do projeto (se não
# acha, instala outro com npm); a API o tem como dependência direta, o mesmo
# pacote que o @gotardo/db usa.
RUN --mount=type=cache,id=gotardo-pnpm-store,target=/pnpm/store \
    pnpm --filter @gotardo/api deploy --prod --legacy --store-dir /pnpm/store /out \
    && cd /out \
    && node_modules/.bin/prisma generate --schema node_modules/@gotardo/db/prisma/schema.prisma \
    && test ! -e "$(readlink -f node_modules/@gotardo/db)/node_modules"

# node:22-alpine
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS api
# O engine do Prisma usa a OpenSSL do sistema.
RUN apk add --no-cache openssl
ENV NODE_ENV=production
WORKDIR /app
# Código do root, só leitura para o node. A API só grava em /tmp (armazenamento
# local sem MinIO, que em produção não é usado).
COPY --link --from=build /out/package.json ./package.json
COPY --link --from=build /out/dist ./dist
COPY --link --from=build /out/node_modules ./node_modules
USER node
EXPOSE 3000
# compose.prod.yaml: a API aplica as migrations antes de subir; o import-worker
# usa a mesma imagem com node dist/worker.js.
CMD ["node", "dist/main.js"]

# node:22-alpine
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3001 HOSTNAME=0.0.0.0
WORKDIR /app
# output: 'standalone' (next.config.mjs): server.js e só os node_modules rastreados.
# Código do root, só leitura para o node. O único diretório gravável é o cache
# do Next (otimização de imagens e páginas geradas em tempo de execução).
COPY --link --from=build /repo/apps/web/.next/standalone ./
COPY --link --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --link --from=build /repo/apps/web/public ./apps/web/public
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache
USER node
EXPOSE 3001
CMD ["node", "apps/web/server.js"]
