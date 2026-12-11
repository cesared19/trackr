# Trackr in one image: the API, the web app, Whiteboards (co-bord's server runs inside Trackr's process with its
# database embedded; its web client is served at /cobord) and Tests (SparkyTC: Trackr starts its Java backend, its
# web client and a PostgreSQL 16 of its own as child processes; served at /sparkytc) and Stock (SparkStock, the same way,
# with its database in that PostgreSQL; served at /sparkstock). Everything is kept in /data.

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

# ---- build SparkyTC's backend (Spring Boot) ----
FROM gradle:8-jdk21 AS sparkytc-service
WORKDIR /app
COPY sparkytc/service/ ./
RUN gradle bootJar -x test --no-daemon && cp build/libs/sparkytc-service-*.jar /app.jar

# ---- build SparkyTC's web client for /sparkytc/ ----
FROM node:22-alpine AS sparkytc-client
WORKDIR /app/sparkytc/client
COPY sparkytc/client/package.json sparkytc/client/package-lock.json ./
RUN npm ci
COPY sparkytc/client/ ./
RUN SPARKYTC_BASE=/sparkytc/ npm run build && npm prune --omit=dev

# ---- build SparkStock's backend (Spring Boot) ----
FROM gradle:8-jdk21 AS sparkstock-service
WORKDIR /app
COPY sparkstock/service/ ./
RUN gradle bootJar -x test --no-daemon && cp build/libs/sparkstock-service-*.jar /app.jar

# ---- build SparkStock's web client for /sparkstock/ ----
FROM node:22-alpine AS sparkstock-client
WORKDIR /app/sparkstock/client
COPY sparkstock/client/package.json sparkstock/client/package-lock.json ./
RUN npm ci
COPY sparkstock/client/ ./
RUN SPARKSTOCK_BASE=/sparkstock/ npm run build && npm prune --omit=dev

# ---- the server's packages, for the runtime below ----
FROM node:22-alpine AS server-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev -w server && npm cache clean --force

# ---- runtime ----
# Starts from PostgreSQL 16's official image (Tests keeps its data in a PostgreSQL 16 that Trackr runs), with Node
# and Java 21 copied in from theirs: the same Alpine, and nothing is downloaded from a package mirror.
FROM postgres:16-alpine
COPY --from=node:22-alpine /usr/local/bin/node /usr/local/bin/node
COPY --from=eclipse-temurin:21-jre-alpine /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk PATH=/opt/java/openjdk/bin:$PATH SPARKYTC_PG_BIN=/usr/local/bin
# Trackr is the process, not PostgreSQL's entrypoint; it stops on SIGTERM and stops PostgreSQL cleanly itself.
# It runs as the unprivileged "postgres" user, not root (scripts/docker-entrypoint.sh hands /data over once).
COPY scripts/docker-entrypoint.sh /usr/local/bin/trackr-entrypoint
ENTRYPOINT ["trackr-entrypoint"]
STOPSIGNAL SIGTERM
WORKDIR /app
ENV NODE_ENV=production PORT=8080 TRACKR_DB=/data/trackr.db TRACKR_DATA_DIR=/data
COPY --from=server-deps /app /app
COPY server server
COPY --from=build /app/client/dist client/dist
COPY --from=cobord-client /app/cobord/client/dist cobord/client/dist
COPY --from=cobord-server /app/cobord/server/package.json cobord/server/package.json
COPY --from=cobord-server /app/cobord/server/node_modules cobord/server/node_modules
COPY --from=cobord-server /app/cobord/server/dist cobord/server/dist
COPY --from=sparkytc-service /app.jar sparkytc/app.jar
COPY --from=sparkytc-client /app/sparkytc/client/package.json sparkytc/client/package.json
COPY --from=sparkytc-client /app/sparkytc/client/node_modules sparkytc/client/node_modules
COPY --from=sparkytc-client /app/sparkytc/client/build sparkytc/client/build
COPY --from=sparkstock-service /app.jar sparkstock/app.jar
COPY --from=sparkstock-client /app/sparkstock/client/package.json sparkstock/client/package.json
COPY --from=sparkstock-client /app/sparkstock/client/node_modules sparkstock/client/node_modules
COPY --from=sparkstock-client /app/sparkstock/client/build sparkstock/client/build
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://localhost:8080/rest/api/2/serverInfo').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "--no-warnings=ExperimentalWarning", "server/src/index.js"]
