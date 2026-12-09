# syntax=docker/dockerfile:1
# Orion Seats: Next.js standalone build on Node 26 alpine (plan.md: Container).
# No secrets at build time: all configuration is read from the environment at runtime.

FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:26-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# Runtime: plain Alpine (same release as node:26-alpine) plus only the node
# binary and the libraries it links, without npm/yarn/corepack, to keep the
# image under plan.md's 200 MB target.
FROM alpine:3.25 AS runner
RUN apk add --no-cache libstdc++ libgcc libatomic \
 && addgroup -g 1000 node && adduser -u 1000 -G node -s /bin/sh -D node
COPY --from=deps /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
# Node 25+ exposes a browser-style localStorage global; turn it off so server
# code never mistakes itself for a browser (and the startup warning goes away).
CMD ["node", "--no-experimental-webstorage", "server.js"]
