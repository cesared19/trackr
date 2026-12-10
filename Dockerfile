# Trackr in one image: the API, the web app, and Whiteboards (co-bord's server runs inside Trackr's process with
# its database embedded; its web client is served at /cobord). Everything is kept in the /data volume.

# ---- build Trackr's web client ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY client client
RUN npm run build

# ---- build co-bord's web client for /cobord/ with Trackr's palette ----
FROM node:22-alpine AS cobord-client
WORKDIR /app/cobord/client
COPY cobord/client/package.json cobord/client/package-lock.json ./
RUN npm ci
COPY cobord/client/ ./
RUN COBORD_BASE=/cobord/ npm run build

# ---- build co-bord's server (Trackr starts it in its own process) ----
FROM node:22-alpine AS cobord-server
WORKDIR /app/cobord/server
COPY cobord/server/package.json cobord/server/package-lock.json ./
RUN npm ci
COPY cobord/server/tsconfig.json ./
COPY cobord/server/src src
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 TRACKR_DB=/data/trackr.db TRACKR_DATA_DIR=/data
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev -w server && npm cache clean --force
COPY server server
COPY --from=build /app/client/dist client/dist
COPY --from=cobord-client /app/cobord/client/dist cobord/client/dist
COPY --from=cobord-server /app/cobord/server/package.json cobord/server/package.json
COPY --from=cobord-server /app/cobord/server/node_modules cobord/server/node_modules
COPY --from=cobord-server /app/cobord/server/dist cobord/server/dist
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://localhost:8080/rest/api/2/serverInfo').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "--no-warnings=ExperimentalWarning", "server/src/index.js"]
