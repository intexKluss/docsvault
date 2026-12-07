FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

RUN printf '#!/bin/sh\nexec node /app/node_modules/@openai/codex/bin/codex.js "$@"\n' > /usr/local/bin/codex && chmod +x /usr/local/bin/codex

RUN mkdir -p /home/node/.codex && chown node:node /home/node/.codex

COPY src/ ./src/
COPY public/ ./public/
COPY codexSkills/ ./codexSkills/
COPY dockerEntrypoint.sh ./
RUN sed -i 's/\r$//' dockerEntrypoint.sh && chmod +x dockerEntrypoint.sh
RUN mkdir -p /app/vaults /app/data /app/typings && chown node:node /app/vaults /app/data

RUN touch /app/reports.json && chown node:node /app/reports.json

USER node

EXPOSE 3000

ENV NODE_ENV=production
ENV VAULTS_ROOT=/app/vaults
ENV DATA_DIR=/app/data
ENV TYPINGS_DIR=/app/typings

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health').then(function(r){if(!r.ok)throw 1}).catch(function(){process.exit(1)})"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["./dockerEntrypoint.sh"]
