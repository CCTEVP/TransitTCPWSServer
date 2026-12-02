# Transit server image: the Cloud Run ingress container.
# Build from the repository root:  docker build -f server/Dockerfile -t transit-server .
FROM node:20-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Native build requirements for zeromq when prebuilt binaries are unavailable.
RUN apt-get update && apt-get install -y --no-install-recommends \
  python3 \
  make \
  g++ \
  pkg-config \
  libzmq3-dev \
  && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --omit=dev

# Only what the transit server needs (tools/ for feed capture inside the image).
COPY server/ ./server/
COPY shared/ ./shared/
COPY tools/ ./tools/

EXPOSE 8282
CMD ["npm", "start"]
