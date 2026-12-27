FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends redis-server tini \
    && rm -rf /var/lib/apt/lists/*
COPY deploy/railway.sh /app/railway.sh
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/migrations ./migrations
COPY deploy/railway-commentary.sql ./migrations/013_railway_commentary.sql
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini","-g","--"]
CMD ["/bin/bash","/app/railway.sh"]
