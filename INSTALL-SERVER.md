# Server Einrichtung (Docker)

## Voraussetzungen

- Docker
- Git

## Installation

### 1. Repo klonen

```bash
git clone https://github.com/intexKluss/docsvault.git
cd docsvault
```

### 2. Docker Image bauen

```bash
docker build -t docsvault .
```

Das Image ist schlank. Der Vault wird nicht mehr mitgebaut, sondern per Volume gemountet. Der Build dauert unter 30 Sekunden (plus Download beim ersten Mal).

### 3. Vaults vorbereiten

**Das Konzept:** Der Container selbst enthält keinen Vault. Er liest sie zur Laufzeit aus einem Verzeichnis auf dem **Host**, das per `-v` in den Container Pfad `/app/vaults` gemountet wird.

- **Der Host Pfad ist frei wählbar.** Auf Linux Servern ist `/srv/docsvault/vaults` Konvention. Auf einem Windows Dev Rechner kann es z.B. `C:\docsvault-test\vaults` sein. Wichtig ist nur: derselbe Pfad muss in Schritt 4 beim `docker run -v <HOSTPFAD>:/app/vaults` auftauchen.
- **Kein `mkdir`, kein `cd` nötig.** `git clone URL TARGET-PFAD` legt alle Parent Ordner automatisch an.
- **`/app/vaults` existiert nur im Container.** Vom Dockerfile angelegt, nicht auf deinem Host.

**Empfehlung:** einen Ordner nach oben gehen (raus aus `docsvault/`) und die Vaults als Sibling anlegen. Dann liegen Server Code und Vaults sauber nebeneinander:

```bash
cd ..
```

```bash
git clone https://github.com/<dein-org>/<dein-vault-repo>.git vaults/docs
```

Ergibt folgende Struktur:

```
<dein-arbeitsordner>/
├── docsvault/      <- der gerade geklonte Server-Code
└── vaults/
    └── docs/            <- der Vault mit _meta.json + den Markdown-Seiten
```

> **Server Setup (Linux Konvention):** Vaults oft unter `/srv/docsvault/vaults/`, ausführbar aus beliebigem Arbeitsverzeichnis:
> ```bash
> git clone https://github.com/<dein-org>/<dein-vault-repo>.git /srv/docsvault/vaults/docs
> ```
> Falls `/srv/` root gehört: `sudo git clone ...` oder ein anderes Verzeichnis wählen (z.B. `/home/<user>/docsvault-vaults/docs`).
>
> **Windows Variante** (PowerShell):
> ```powershell
> git clone https://github.com/<dein-org>/<dein-vault-repo>.git C:\docsvault-test\vaults\docs
> ```
> Im `docker run -v` in Schritt 4 dann `C:/docsvault-test/vaults:/app/vaults` (Forward Slashes).

**Weitere Vaults hinzufügen**, manuell, z.B.:

```bash
mkdir -p /srv/docsvault/vaults/team-notes
```

```bash
cat > /srv/docsvault/vaults/team-notes/_meta.json <<'EOF'
{
  "name": "Team Notes",
  "description": "Interne Richtlinien und Team-Konventionen.",
  "toolPrefix": "team_notes"
}
EOF
```

Markdown Dateien ins Verzeichnis legen. Details zum `_meta.json`-Format siehe [README.md](README.md#vault-format-_metajson).

### 4. Container starten

**Linux/Mac:**

```bash
docker run -d \
  --name docsvault \
  --restart unless-stopped \
  -p 3000:3000 \
  -e ALLOW_NO_ORIGIN=true \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -v docsvault-codex:/home/node/.codex \
  docsvault
```

**Windows (PowerShell)**, absolute Pfade, Forward Slashes für Docker:

```powershell
docker run -d --name docsvault --restart unless-stopped -p 3000:3000 -e ALLOW_NO_ORIGIN=true -v "C:/dein/pfad/zu/vaults:/app/vaults:ro" -v docsvault-codex:/home/node/.codex docsvault
```

**Dieser Platzhalter muss im `docker run` ersetzt werden:**
- `/srv/docsvault/vaults` (Linux) bzw. `C:/dein/pfad/zu/vaults` (Windows): dein Host Pfad aus Schritt 3, also wohin du den Vault geklont hast

Ein `ALLOWED_ORIGINS` brauchst du **nicht**: der Web Chat verbindet immer same origin, und same origin lässt der Server automatisch durch, egal über welche IP, Domain oder welchen Port die Seite aufgerufen wird. `ALLOWED_ORIGINS` braucht man nur, wenn das Frontend von einer **anderen** Origin aus zugreift (z.B. Reverse Proxy, der den `Host`-Header umschreibt).

**Zum Volume Format `-v ...`:** Docker erwartet drei Teile getrennt mit `:`, also `HOSTPFAD:CONTAINERPFAD:OPTIONEN`.

```
-v "C:/docsvault web test/vaults : /app/vaults : ro"
      └─────────┬──────────┘   └────┬────┘  └┬┘
            Host-Pfad        Container-Pfad  read-only
      (dein Windows-Ordner)  (server liest   (optional)
                              hier die Vaults)
```

Der **Container Pfad `/app/vaults`** ist fix. Der Server sucht dort die Vaults, also nicht anfassen. Der **Host Pfad** ist dein frei wählbarer Ordner aus Schritt 3. Das `:ro` am Ende ist optional (read only, verhindert dass der Container in deinen Ordner schreibt).

Analog für das zweite Volume `-v docsvault-codex:/home/node/.codex`:
- `docsvault-codex`: named volume (Docker verwaltet das automatisch, keine Host Datei nötig)
- `/home/node/.codex`: Container Pfad wo Codex seine Auth speichert
- Keine Optionen (read write)

> **Bug Reports persistent machen** (optional): Standardmäßig landen Bug Reports in `/app/reports.json` **im Container**, verschwinden also beim `docker rm`. Wenn du sie über Container Rebuilds hinweg behalten willst, mounte eine Host Datei drauf:
> - Host Datei vorher anlegen: Linux `touch /srv/docsvault/reports.json` bzw. Windows `New-Item -ItemType File "C:\pfad\reports.json" -Force`
> - Beim `docker run` ergänzen: `-v /srv/docsvault/reports.json:/app/reports.json` (Linux) bzw. `-v "C:/pfad/reports.json:/app/reports.json"` (Windows)
> - **Wichtig (Linux):** Der Container läuft als User `node` (uid 1000). Die gemountete Host Datei muss diesem User gehören, sonst kann der Server nicht reinschreiben: `chown 1000:1000 /srv/docsvault/reports.json`. Sonst landen Reports nur im Container Log als Fehler.

Die Volumes sorgen dafür, dass Vaults, Codex Auth und Bug Reports bei Container Rebuilds erhalten bleiben.

### 5. Codex Login (einmalig)

Der Web Chat nutzt die Codex CLI mit ChatGPT Account (kein API Key nötig). Login per Device Auth:

```bash
docker exec -it docsvault codex login --device-auth
```

So läufts:
1. Es erscheint ein Link: `https://auth.openai.com/codex/device`
2. Diesen Link im Browser öffnen (von jedem Rechner aus, nicht nur vom Server)
3. Den angezeigten Code eingeben (z.B. `G794-T9AN6`, läuft nach 15 Minuten ab)
4. Mit dem OpenAI/ChatGPT Account einloggen
5. Organisation auswählen falls gefragt
6. In der PowerShell/Terminal erscheint "Login successful"

Der Token wird im Volume `docsvault-codex` gespeichert und überlebt Container Restarts und Rebuilds. Erneut einloggen musst du nur, wenn der Token abläuft.

**Erneut einloggen** (z.B. nach Token Ablauf):

```bash
docker exec -it docsvault codex login --device-auth
```

Gleicher Befehl wie beim ersten Mal.

**Hinweis:** Ohne Login startet der Server, MCP Tools und REST API funktionieren, aber der Web Chat kann keine Antworten generieren.

Die Modellwahl kannst du nach dem Login prüfen:

```bash
docker exec docsvault node src/codex-model.js
```

Der Chat prüft beim ersten Session Start mit demselben Account. Ein Modellwechsel wird im Log angezeigt.

### 6. Testen

```bash
# Health Check (zeigt Status + Anzahl Vaults)
curl http://localhost:3000/api/health

# Liste der konfigurierten Vaults
curl http://localhost:3000/api/vaults

# Vault-Status des docs-Vaults (Seitenanzahl, Sektionen, Aktualität)
curl http://localhost:3000/api/docs/status

# Suche testen (Pfad = /api/<toolPrefix>/search)
curl "http://localhost:3000/api/docs/search?query=Installation&max_results=3"

# Web UI im Browser öffnen
open http://localhost:3000

# MCP SSE Endpoint (Ctrl+C zum Beenden)
curl -N http://localhost:3000/sse

# Docker Health Status
docker inspect --format='{{.State.Health.Status}}' docsvault
```

### 7. Entwickler verbinden

Entwickler verbinden Codex per MCP:

```bash
codex mcp add docsvault --url http://SERVER-IP:3000/mcp
```

Claude Code als MCP Client verbinden:

```bash
claude mcp add --transport http --scope user docsvault http://SERVER-IP:3000/mcp
```

Weitere Clients stehen in [INSTALL-DEVELOPER.md](INSTALL-DEVELOPER.md).

## Umgebungsvariablen

| Variable | Default | Beschreibung |
|----------|---------|--------------|
| `PORT` | `3000` | Server Port |
| `VAULTS_ROOT` | `/app/vaults` (Image) | Wurzel Verzeichnis der Vaults im Container (Volume Mount). Außerhalb von Docker: `./vaults` |
| `ALLOWED_ORIGINS` | kein | Zusätzlich erlaubte Origins für den WebSocket (kommasepariert). Same origin ist immer erlaubt, nur nötig wenn das Frontend von einer anderen Origin zugreift (z.B. Reverse Proxy mit Host Rewrite) |
| `CODEX_MODEL` | `gpt-5.6-luna` | Bevorzugtes Modell; falls nicht verfügbar, wird automatisch ein passendes gewählt |
| `CODEX_REASONING_EFFORT` | `low` | Bevorzugte Reasoning Stufe; falls nicht unterstützt, wird eine passende gewählt |
| `ALLOW_NO_ORIGIN` | `false` | Verbindungen ohne Origin Header erlauben (für REST API/MCP Clients nötig) |
| `MAX_SESSIONS` | `50` | Max gleichzeitige Chat Sessions |
| `RATE_LIMIT_PER_MIN` | `10` | WebSocket Nachrichten pro Minute pro IP |
| `API_RATE_LIMIT_PER_MIN` | `60` | REST API Requests pro Minute pro IP |
| `TRUST_PROXY` | kein | Proxy Konfiguration (`loopback`, IP, etc.) |
| `MAX_MESSAGE_LENGTH` | `2000` | Max Zeichen pro Chat Nachricht |
| `API_TOKEN` | kein | Wenn gesetzt: erzwingt Bearer Token Auth auf `/api`, `/sse`, `/messages`, `/mcp` und dem WebSocket. Unset = offen (Default Verhalten) |

Zahlen müssen ganze Zahlen ab 1 sein (`1e3` gilt als 1000). Ist ein Wert ungültig (zum Beispiel `MAX_SESSIONS=abc`, `50abc`, `1.5` oder `0`), gilt der Default, und der Server schreibt eine Warnung ins Log.

## Endpoints

| Pfad | Typ | Beschreibung |
|------|-----|--------------|
| `/` | Web UI | Chat Oberfläche |
| `/help/` | Web UI | Installationshilfe für Entwickler |
| `/api/health` | REST | Health Check + Vault Anzahl |
| `/api/vaults` | REST | Liste aller konfigurierten Vaults |
| `/api/<prefix>/status` | REST | Vault Status |
| `/api/<prefix>/search?query=...` | REST | Volltextsuche im Vault |
| `/api/<prefix>/read?path=...` | REST | Dokument lesen |
| `/api/<prefix>/list?section=...` | REST | Dateien auflisten |
| `/api/<prefix>/overview` | REST | Übersicht aller Sektionen |
| `/sse` | MCP | SSE Transport für MCP Clients |
| `/mcp` | MCP | Streamable HTTP Transport |

`<prefix>` ist der `toolPrefix` aus der `_meta.json` des jeweiligen Vaults (Beispiel oben: `docs`).

Eine unbekannte Section beantworten `search`, `list` und `overview` mit 400 und `Section "x" not found. Valid sections: a, b, c. Use the overview tool for subfolders.` Groß- und Kleinschreibung zählt, Leerzeichen und ein `/` am Ende werden ignoriert. Verschachtelte Sections wie `Scripting/TERAS API` nehmen alle drei an. Einen `subfolder`, den es in der Section nicht gibt, beantwortet `list` mit 400 und `Subfolder "x" not found in section "y". Use the overview tool for subfolders.` Das gilt auch für übersprungene Ordner, Symlinks und `..`. Unter `/api/<prefix>/` müssen alle Query Parameter einfache Strings sein, ein wiederholter Parameter wie `?section=a&section=b` gibt 400 mit `section parameter must be a string`.

## Sicherheit

- Container läuft als non root User (`node`, uid 1000)
- Built in Health Check (alle 30s)
- Rate Limiting für WebSocket und REST API
- Origin Validierung **nur** für WebSocket Verbindungen
- CSP Header auf allen Responses

**Ehrlich, damit keine falschen Annahmen entstehen:** REST API (`/api`) und MCP (`/sse`, `/messages`, `/mcp`) haben **keinen Origin Check** und sind **standardmäßig ohne Authentifizierung** erreichbar. Origin Validierung schützt nur den WebSocket (Web Chat). Rate Limiting bremst Missbrauch, ist aber keine Zugriffskontrolle.

**Auth aktivieren (`API_TOKEN`):** Setzt du die ENV Variable `API_TOKEN` (z.B. `-e API_TOKEN=<geheim>` im `docker run`), verlangen `/api`, `/sse`, `/messages`, `/mcp` und der WebSocket einen Bearer Token (`Authorization: Bearer <TOKEN>`). Ohne gesetztes `API_TOKEN` bleiben alle Endpoints offen. Für öffentlich erreichbare Deployments unbedingt `API_TOKEN` setzen oder den Port hinter Reverse Proxy / VPN dichtmachen.

## Update

### Vault aktualisieren (neue Doku Version)

Dein Vault liegt in seinem eigenen Repo. Update Workflow auf dem Server:

```bash
cd /srv/docsvault/vaults/docs
```

```bash
git pull
```

```bash
docker restart docsvault
```

Details zum Aktualisieren und Pushen des Vault Repos: [UPDATE-VAULT.md](UPDATE-VAULT.md).

Kein Rebuild nötig, die Vaults liegen außerhalb des Images.

### Code Update / Rebuild

```bash
cd docsvault
git pull
docker build -t docsvault .
docker stop docsvault && docker rm docsvault
docker run -d \
  --name docsvault \
  --restart unless-stopped \
  -p 3000:3000 \
  -e ALLOW_NO_ORIGIN=true \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -v docsvault-codex:/home/node/.codex \
  docsvault
```

Die Codex Auth bleibt im Named Volume `docsvault-codex` erhalten, kein erneutes Login nötig. Die Vaults bleiben ebenfalls erhalten, sie liegen auf dem Host.

## Troubleshooting

### Container startet, aber Health Check schlägt fehl

```bash
docker logs docsvault
```

Der Server sollte `Server läuft auf http://localhost:3000` loggen. Wenn nicht, prüf ob Port 3000 frei ist.

### WebSocket verbindet nicht (Web Chat tot, Browser Konsole zeigt "WebSocket connection failed")

Zuerst in die Container Logs schauen, der Server loggt jede abgelehnte Verbindung mit Grund:

```bash
docker logs docsvault 2>&1 | grep "ws rejected"
```

- `Origin "..." passt nicht zu Host "..."`: die Seite läuft hinter einem Proxy, der den `Host`-Header umschreibt. Die im Log gezeigte Origin in `ALLOWED_ORIGINS` eintragen (exakter String inkl. Protokoll und Port), oder den Proxy den originalen `Host`-Header durchreichen lassen (nginx: `proxy_set_header Host $host;`).
- `kein Origin-Header`: REST API / MCP Clients brauchen `ALLOW_NO_ORIGIN=true`.

Same origin Zugriffe (Seite direkt über `http://SERVER:3000` aufgerufen) laufen ohne Konfiguration. Wenn es da hängt, liegt es nicht an Origins, sondern an Firewall/Port Mapping.

### Chat antwortet nicht / Fehler bei Verarbeitung

Der Server startet, aber Chat Anfragen schlagen fehl:
- Prüf ob Codex eingeloggt ist: `docker exec docsvault codex login status`
- Neu einloggen: `docker exec -it docsvault codex login --device-auth`
- Container Logs prüfen: `docker logs docsvault`
- Die REST API (Suche, Lesen) funktioniert auch ohne Login, nur der Chat braucht ihn.

### MCP Client verbindet nicht

1. Prüf ob der Server erreichbar ist: `curl http://SERVER-IP:3000/api/health`
2. Prüf ob SSE funktioniert: `curl -N http://SERVER-IP:3000/sse`
3. Firewall Regeln prüfen (Port 3000 muss offen sein)
