# Client pages image: the Cloud Run sidecar next to the transit server.
# Build from the repository root:  docker build -f clients/Dockerfile -t transit-clients .
# No npm dependencies: clients/server.js uses Node built-ins only.
FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    CLIENT_PORT=8484
WORKDIR /app

COPY clients/ ./clients/
COPY shared/ ./shared/

USER node
EXPOSE 8484
CMD ["node", "clients/server.js"]
