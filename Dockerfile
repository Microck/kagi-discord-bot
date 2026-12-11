# Debian 13 (trixie), not bookworm: the kagi binary is built against glibc
# 2.39 and bookworm ships 2.36, so `kagi` fails at load time there.
FROM node:22-trixie-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY bot.js kagi.js ./

# Downloads the native binary for the build arch into the image, so the
# container never fetches it at runtime.
RUN npm install -g kagi-cli@0.24.3

USER node

# No ports: the bot dials out to Discord's gateway.
CMD ["node", "bot.js"]
