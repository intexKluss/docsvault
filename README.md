# docsvault

docsvault stellt Markdown Doku per MCP bereit und bringt einen Web Chat mit, der darauf antwortet. Jeder Unterordner im Vaults Verzeichnis ist ein Vault mit vier Tools: `<prefix>_overview`, `<prefix>_search`, `<prefix>_read` und `<prefix>_list`. Dazu prüft `docsvault_check` JavaScript Code gegen eingebundene Typings. Gesucht wird in einem BM25 Index auf Abschnittsebene über Markdown Seiten und PDFs. Den Chat beantwortet ein dauerhaft laufender `codex app-server`, jeder Chat bleibt gespeichert und hat einen eigenen Arbeitsordner für Dateien. Doku und Typings liegen nicht im Image, sondern werden als Volume eingehängt.

## Lokal starten

Braucht Node 22.13 oder neuer.

```bash
npm ci
npm run dev
```

Der Server liest die Vaults aus `vaults/` im Repo oder aus `VAULTS_ROOT` und läuft auf `http://localhost:3000`. Damit der Chat antwortet, braucht Codex einen Login. Lokal am besten in einem eigenen `CODEX_HOME`, sonst lädt der Chat deine eigene Codex Konfiguration mit und seine Chats landen in deinem Codex Verlauf: `CODEX_HOME=~/.docsvaultCodex npx codex login`, danach `npm run dev` mit derselben Variable (Details in [docs/architecture.md](docs/architecture.md) unter "Chat Backend"). Chats landen in `data/` im Repo oder in `DATA_DIR`. Für `docsvault_check` zeigt `TYPINGS_DIR` auf einen Ordner mit Typings (`*.d.ts`). Steht in deiner `~/.codex/config.toml` ein docsvault Eintrag, sieht der lokale Chat die Tools doppelt, also raus damit.

Ohne eigene Doku probierst du es mit der Beispieldoku unter `examples/intex/` aus, deren Inhalte erfunden sind: `VAULTS_ROOT=examples/intex/vaults TYPINGS_DIR=examples/intex/typings npm run dev`. Eigene Skills für den Chat hängst du per `SKILLS_DIR` ein.

## Mit Docker

```bash
docker build -t docsvault .
docker run -d --name docsvault --restart unless-stopped -p 3000:3000 \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -v /srv/docsvault/typings:/app/typings:ro \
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
