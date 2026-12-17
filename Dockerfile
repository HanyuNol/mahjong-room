FROM node:22-slim

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/ai/package.json packages/ai/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/protocol/package.json packages/protocol/package.json
COPY packages/room/package.json packages/room/package.json
RUN pnpm install --frozen-lockfile

COPY . .

# 精简部署默认关闭账号/云端战绩（无数据库）；需要完整版可在构建时覆盖为 true 并设置 ACCOUNTS_ENABLED=true。
ARG VITE_ACCOUNTS_ENABLED=false
ENV VITE_ACCOUNTS_ENABLED=$VITE_ACCOUNTS_ENABLED
ENV ACCOUNTS_ENABLED=false
ENV NODE_ENV=production
ENV PORT=2567

RUN pnpm --filter @mahjong/web run build

EXPOSE 2567
CMD ["pnpm", "--filter", "@mahjong/server", "run", "start"]
