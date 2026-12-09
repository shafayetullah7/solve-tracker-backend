FROM node:26.13.1-bookworm-slim AS base

WORKDIR /app
RUN npm install --global pnpm@12.18.0

FROM base AS development

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY --chown=node:node . .
RUN chown -R node:node /app
USER node

EXPOSE 3000
CMD ["pnpm", "start:dev"]

# Compile and remove build-only packages in an intermediate stage. Never
# inherit this stage's image layers into the production runtime image.
FROM base AS production-build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# One-shot release tooling; never use this target as the API server.
FROM production-build AS migration
USER node
CMD ["pnpm", "db:migrate"]

FROM production-build AS production-dependencies
RUN pnpm prune --prod

FROM node:26.13.1-bookworm-slim AS production
WORKDIR /app
ENV NODE_ENV=production
COPY --from=production-build --chown=node:node /app/package.json ./package.json
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=production-build --chown=node:node /app/dist ./dist
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "dotenv/config", "dist/main.js"]
