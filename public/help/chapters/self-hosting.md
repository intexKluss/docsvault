# Selbst hosten & Quellcode

docsvault ist quelloffen. Der komplette Server liegt unter [github.com/intexKluss/docsvault](https://github.com/intexKluss/docsvault): Web Chat, MCP Server, Codex Anbindung und Dockerfile.

Inhalte bringt docsvault keine mit. Deine Doku liegt in einem eigenen Repo oder einfach in einem Ordner mit Markdown Dateien, und du hängst beliebig viele solcher Vaults ein.

## Schnellstart mit Docker

```bash
# 1. Server klonen
git clone https://github.com/intexKluss/docsvault.git
cd docsvault

# 2. Vault als Unterordner ablegen, eigenes Repo oder Ordner mit Markdown Dateien
git clone https://github.com/<org>/<repo>.git vaults/docs

# 3. Image bauen und starten
docker build -t docsvault .
docker run -d --name docsvault -p 3000:3000 \
  -v "$(pwd)/vaults:/app/vaults:ro" \
  -v docsvault-codex:/home/node/.codex \
  -v docsvaultData:/app/data \
  docsvault
```

Danach läuft die Oberfläche unter `http://localhost:3000`.

## KI Login nicht vergessen

Der Server startet auch ohne Login, die KI antwortet aber erst danach. Einmal im laufenden Container anmelden:

```bash
docker exec -it docsvault codex login --device-auth
```

Damit der Login einen Neustart übersteht, muss `/home/node/.codex` in einem Volume liegen, siehe `-v docsvault-codex:...` oben. Welche Modelle dein Account nutzen darf, hängt vom Plan ab.

## Ausführliche Anleitungen

Im Repo unter `docs/`:

- **`docs/installServer.md`**: Server mit Docker betreiben, Volumes, Umgebungsvariablen, Auth und Fehlersuche
- **`docs/installDeveloper.md`**: Coding Agents per MCP verbinden
- **`docs/updateVault.md`**: Vaults anlegen und aktualisieren
- **`docs/architecture.md`**: Aufbau des Servers, Tests und Dependency Updates
