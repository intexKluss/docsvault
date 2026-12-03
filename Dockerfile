FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

# tini als init für korrektes zombie-reaping (node als PID 1 räumt
# verwaiste codex-grandchildren nicht ab)
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

# codex CLI global verfügbar machen. KEIN symlink: der npm-shim sucht
# seinen launcher relativ zu $0 (ohne readlink), über den symlink also unter
# /usr/local/@openai/... -> MODULE_NOT_FOUND. wrapper ruft den launcher direkt
RUN printf '#!/bin/sh\nexec node /app/node_modules/@openai/codex/bin/codex.js "$@"\n' > /usr/local/bin/codex && chmod +x /usr/local/bin/codex

# codex config dir für auth volume
RUN mkdir -p /home/node/.codex && chown node:node /home/node/.codex

COPY src/ ./src/
COPY public/ ./public/
COPY docker-entrypoint.sh ./
RUN sed -i 's/\r$//' docker-entrypoint.sh && chmod +x docker-entrypoint.sh
RUN mkdir -p /app/vaults /app/data && chown node:node /app/vaults /app/data

# reports.json als leere JSONL-Datei anlegen, wird beim Betrieb gefüllt
RUN touch /app/reports.json && chown node:node /app/reports.json

USER node

EXPOSE 3000

ENV NODE_ENV=production
ENV VAULTS_ROOT=/app/vaults
ENV DATA_DIR=/app/data

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health').then(r=>{if(!r.ok)throw 1}).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["./docker-entrypoint.sh"]
