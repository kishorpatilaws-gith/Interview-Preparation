# Build from the repository root (the server uses packages/llm):
#   docker build -f apps/server/Dockerfile -t interview-assistance-server .
#   docker run -p 8787:8787 -v ia-data:/data --env-file apps/server/.env interview-assistance-server

FROM node:24-slim AS build
WORKDIR /repo
# Manifests first, so dependencies are cached until they change. The desktop manifest is only there for the lockfile.
COPY package.json package-lock.json ./
COPY packages/llm/package.json packages/llm/
COPY apps/server/package.json apps/server/
COPY apps/desktop/package.json apps/desktop/
RUN npm ci --workspace apps/server --ignore-scripts
COPY packages/llm packages/llm
COPY apps/server apps/server
RUN npm run build --workspace apps/server

# The bundle needs nothing but Node.
FROM node:24-slim
WORKDIR /app
COPY --from=build /repo/apps/server/dist ./dist
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production PORT=8787 DATABASE_PATH=/data/server.db UPDATES_DIR=/data/updates
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "dist/server.js"]
