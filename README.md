# docsvault

docsvault stellt Markdown Doku per MCP bereit und bringt einen Web Chat mit, der darauf antwortet. Jeder Unterordner im Vaults Verzeichnis ist ein Vault mit vier Tools: `<prefix>_overview`, `<prefix>_search`, `<prefix>_read` und `<prefix>_list`. Gesucht wird in einem BM25 Index auf Abschnittsebene über Markdown Seiten und PDFs, den Chat beantwortet das OpenAI Codex SDK. Die Doku liegt nicht im Image, sondern wird als Volume eingehängt.

## Lokal starten

Braucht Node 22.13 oder neuer.

```bash
npm ci
npm run dev
```

Der Server liest die Vaults aus `vaults/` im Repo oder aus `VAULTS_ROOT` und läuft auf `http://localhost:3000`. Damit der Chat antwortet, braucht Codex einen Login (`npx codex login`). Steht in deiner `~/.codex/config.toml` ein docsvault Eintrag, sieht der lokale Chat die Tools doppelt, also raus damit.

## Mit Docker

```bash
docker build -t docsvault .
docker run -d --name docsvault --restart unless-stopped -p 3000:3000 \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -v docsvault-codex:/home/node/.codex \
  -v docsvaultData:/app/data \
  docsvault
docker exec -it docsvault codex login --device-auth
```

Ohne `API_TOKEN` sind `/api` und MCP für jeden offen, der den Port erreicht.

## Doku

- [docs/installServer.md](docs/installServer.md): Server mit Docker, Umgebungsvariablen, Auth und Fehlersuche
- [docs/installDeveloper.md](docs/installDeveloper.md): Coding Agent per MCP verbinden
- [docs/updateVault.md](docs/updateVault.md): Vaults anlegen, `_meta.json` und Inhalte aktualisieren
- [docs/architecture.md](docs/architecture.md): Aufbau, Suche, Protokoll, Tests und Dependency Updates
