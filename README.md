# docsvault

Web Chat UI und MCP Server für deine Markdown Dokumentation. Als AI Backend läuft das OpenAI Codex SDK. Die Dokumentation selbst liegt in einem separaten Vault Repo (oder einfach einem Ordner mit Markdown Dateien) und wird zur Laufzeit als Volume gemountet, also nicht ins Docker Image gebacken.

## Features

- **Web Chat**: Landing Page + Chat UI mit Typewriter Effekt, Tool Fortschrittsanzeige, Speed Toggle
- **MCP Endpoints**: Streamable HTTP (`/mcp`) und als Legacy SSE (`/sse`) für externe MCP Clients
- **REST**: nur `/api/health`, `/api/vaults` und der Änderungsverlauf unter `/api/<prefix>/changes`. Suchen und Lesen laufen über MCP.
- **Codex Backend**: Das OpenAI Codex SDK übernimmt die Chat Sessions.
- **Volltextsuche**: BM25 Index auf Abschnittsebene über Markdown Seiten und PDFs, beim Start im Speicher aufgebaut
- **Sicherheit**: Rate Limiting, DOMPurify, Codex Sandbox und Regeln gegen Prompt Injection. Die Origin Validierung schützt allerdings nur den WebSocket. Optionale Bearer Token Auth für `/api`, MCP und WebSocket per `API_TOKEN` (siehe unten)

## Volltextsuche

`<prefix>_search` läuft gegen einen **BM25 Index** ([MiniSearch](https://github.com/lucaong/minisearch)), der pro Vault beim Start im Speicher gebaut wird. Indexiert wird auf **Abschnittsebene**: ein Eintrag für den Introbereich und je Überschrift von `##` bis `######`, nicht pro Datei. Ein Treffer besteht aus zwei Zeilen: dem Pfad und darunter Locator, Überschrift und einem einzeiligen Ausschnitt. Ein `read` mit diesem Pfad und Locator holt auch bei doppelten Überschriften exakt den gefundenen Abschnitt. `heading` geht als Alternative.

PDFs im Vault werden mit durchsucht: jede PDF Seite mit Text ist ein Abschnitt mit Locator `S<n>`. Ein PDF, das größtenteils die Markdown Seiten seines Buchordners wiederholt, gilt als Druckfassung. Es bleibt lesbar, taucht aber nicht in der Suche auf.

Gerankt wird primär nach der abgedeckten **IDF Masse** der Query, nicht nach der rohen BM25 Summe. Eine Seite die den seltenen Begriff trifft schlägt damit eine Seite die nur die häufigen Wörter der Query oft enthält. Umlaute werden symmetrisch gefaltet (`ue`/`ü`, `ae`/`ä`, `ss`/`ß`).

Der Startup ist deterministisch: Die Vault Registry ist nach `toolPrefix` sortiert, danach werden die Indizes nacheinander und vollständig aufgebaut, bevor der HTTP Server bereit ist. Ein gemessener Vault mit etwa 1800 Seiten braucht für den Aufbau ungefähr 2 bis 8 Sekunden und 100 MB Heap. Neue oder geänderte Doku sieht der Server erst nach einem Neustart.

### Antwortgröße im Griff behalten

- `search` liefert standardmäßig 5 Treffer, `max_results` geht von 1 bis 100. Der Ausschnitt ist höchstens 160 Zeichen lang, Links stehen nur als Text drin.
- `read` liefert standardmäßig 4000 Zeichen, `max_length` geht bis 25000, Werte unter 200 werden auf 200 angehoben. Mit `locator` kommt genau dieser Abschnitt. Ohne Locator kommen kurze Seiten ganz, lange als Intro plus Abschnittsliste, in der jeder Eintrag seinen Locator trägt (`L12 Überschrift`).
- `list` liefert eine Pfadzeile pro Seite, standardmäßig 50 und höchstens 500.

## Quick Start

Braucht Node 22.13 oder neuer.

```bash
npm ci
npm run dev
```

Der Startbefehl funktioniert auch unter PowerShell. Der Web Chat bringt seinen MCP Server selbst mit. Ein docsvault Eintrag in der eigenen `~/.codex/config.toml` lädt zusätzlich und doppelt die Tools, für den lokalen Chat also besser entfernen.

## Abhängigkeiten aktualisieren

Dependencies immer ohne `--force` oder `--legacy-peer-deps` aktualisieren. So wird ein ungültiger Peer Dependency Baum nicht still in ein Container Image übernommen. Das Script nimmt nur direkte Dependencies aus `package.json` an, aktualisiert sie gemeinsam und führt danach npm Prüfung, Production Audit, Tests und amd64 Image Build aus. Das temporäre Prüfimage wird auch nach einem fehlgeschlagenen Build entfernt:

```bash
npm run deps:update -- @openai/codex-sdk zod
```

Erst wenn das Script erfolgreich endet, prüfst du `package.json` und `package-lock.json` und commitest beide zusammen. Das Script erstellt keinen Commit und pusht nichts.

### Codex Modell

Der Chat nutzt `CODEX_MODEL` (Standard `gpt-5.6-luna`) mit `CODEX_REASONING_EFFORT` (Standard `low`). Es gibt keine automatische Auswahl: Ein Name, den der Account nicht kennt, lässt den Warm up scheitern und steht dann im Log.

## Deployment (Docker)

Image bauen:

```bash
docker build -t docsvault .
```

Vault aufs Host System klonen (dein eigenes Repo mit der Dokumentation):

```bash
git clone https://github.com/<dein-org>/<dein-vault-repo>.git /srv/docsvault/vaults/docs
```

Git legt `vaults/` automatisch mit an.

Container starten:

```bash
docker run -d \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -p 3000:3000 \
  --name docsvault \
  docsvault
```

Details stehen in [INSTALL-SERVER.md](INSTALL-SERVER.md).

## Vault Format: `_meta.json`

Jeder Vault Ordner kann (und sollte!) eine `_meta.json` im Root haben. Der Server liest sie beim Start und nutzt die Werte für Tool Namen und Beschreibungen:

```json
{
  "name": "Anzeigename",
  "description": "Worum geht's im Vault? Landet in der Tool-Description die der LLM sieht.",
  "toolPrefix": "mein_vault"
}
```

| Feld | Pflicht | Default | Effekt |
|---|---|---|---|
| `name` | nein | Ordnername | Anzeigename im System Prompt und `/api/vaults` |
| `description` | nein, aber empfohlen | `"Documentation vault '<name>'"` | **Geht in die Tool Description.** Davon hängt ab ob der LLM den Vault richtig auswählt |
| `toolPrefix` | nein | `slugify(Ordnername)` | Prefix für Tool Namen (`<prefix>_search` etc.), muss `/^[a-z][a-z0-9_]*$/` matchen |
| `searchHint` | nein | kein | Rechercheregel für diesen Vault, steht einmal in den MCP `instructions` |

Ohne `_meta.json` läuft der Vault trotzdem, kriegt aber nur generische Defaults. Der LLM weiß dann nicht worum's im Vault geht. Also immer dranbauen.

Bringt dein Vault Repo schon eine `_meta.json` mit, musst du selbst nichts anlegen.

## Weitere Vaults hinzufügen

Jeder Unterordner unter dem gemounteten Vaults Verzeichnis wird zu einem eigenen Vault mit eigenen MCP Tools (`<prefix>_overview`, `<prefix>_search`, `<prefix>_read`, `<prefix>_list`).

Verzeichnis anlegen:

```bash
mkdir -p /srv/docsvault/vaults/team-notes
```

`_meta.json` anlegen (Linux / bash):

```bash
cat > /srv/docsvault/vaults/team-notes/_meta.json <<'EOF'
{
  "name": "Team Notes",
  "description": "Interne Richtlinien und Team-Konventionen.",
  "toolPrefix": "team_notes"
}
EOF
```

Markdown Dateien reinkopieren, dann Container neustarten:

```bash
docker restart docsvault
```

## Für Entwickler (MCP Client)

Verbinde Codex per MCP mit dem Server:

```bash
codex mcp add docsvault --url http://SERVER-IP:3000/mcp
```

Codex verwendet Streamable HTTP. Der Endpunkt `/mcp` braucht keine dauerhaft offene SSE Verbindung.
Claude Code als MCP Client verbinden:

```bash
claude mcp add --transport http --scope user docsvault http://SERVER-IP:3000/mcp
```

Alle Optionen findest du in [INSTALL-DEVELOPER.md](INSTALL-DEVELOPER.md).

## Sicherheit & Auth

Ehrlich gesagt, damit niemand falsche Annahmen trifft:

- **`/api` und MCP (`/sse`, `/messages`, `/mcp`) sind standardmäßig ohne Authentifizierung erreichbar.** Es gibt dort weder Origin Check noch (ohne Token) eine Zugriffskontrolle. Wer den Port erreicht, kann lesen.
- **Origin Validierung greift nur für den WebSocket** (Web Chat), nicht für `/api` und MCP.
- **Rate Limiting** (`RATE_LIMIT_PER_MIN` für WebSocket, `API_RATE_LIMIT_PER_MIN` für `/api`) bremst Missbrauch, ist aber keine Auth.

**Opt in Auth via `API_TOKEN`:** Setzt du die ENV Variable `API_TOKEN`, verlangen `/api` (außer `/api/health`), `/sse`, `/messages`, `/mcp` und der WebSocket einen Token, als `Authorization: Bearer <TOKEN>` oder als `?token=<TOKEN>`. Der Web Chat fragt einmal danach, merkt ihn sich im sessionStorage (`docsvaultToken`) und schickt ihn als `?token=` am WebSocket mit. Ist `API_TOKEN` nicht gesetzt, bleiben alle Endpoints offen (aktuelles Default Verhalten). Für öffentlich erreichbare Deployments solltest du das dringend setzen oder den Port hinter einem Reverse Proxy / VPN dichtmachen.

## Nützliche Befehle

### Container

```bash
docker logs docsvault                    # Logs anzeigen
docker logs docsvault --tail 50          # Letzte 50 Zeilen
docker logs docsvault -f                 # Logs live verfolgen
docker restart docsvault                 # Neustart
docker stop docsvault                    # Stoppen
docker start docsvault                   # Starten
docker inspect --format='{{.State.Health.Status}}' docsvault   # Health Status
```

### Codex Auth

```bash
docker exec -it docsvault codex login --device-auth        # Einloggen / Token erneuern
docker exec docsvault codex login status                    # Auth-Status prüfen
docker logs docsvault 2>&1 | grep "tool-calls"             # Tool Aufrufe pro Frage prüfen
```

### Bug Reports auslesen

```bash
docker exec docsvault cat /app/reports.json                # Alle Reports anzeigen
docker exec docsvault tail -5 /app/reports.json            # Letzte 5 Reports
docker exec docsvault wc -l /app/reports.json              # Anzahl Reports
```

### Server testen

```bash
curl http://SERVER-IP:3000/api/health                       # Health Check + Vault Anzahl
curl http://SERVER-IP:3000/api/vaults                       # Konfigurierte Vaults auflisten
```

### Komplett neu bauen

```bash
docker stop docsvault; docker rm docsvault
git pull
docker build -t docsvault .
docker run -d --name docsvault --restart unless-stopped \
  -p 3000:3000 \
  -e ALLOW_NO_ORIGIN=true \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -v docsvault-codex:/home/node/.codex \
  docsvault
```

Die Codex Auth bleibt im Volume `docsvault-codex` erhalten. Die Vaults liegen auf dem Host (siehe `-v /srv/docsvault/vaults`).

## Vault aktualisieren

docsvault selbst hat keinen Crawler. Der Content wird in einem separaten Vault Repo gepflegt. Wie du den aktualisierst, hängt von diesem Repo ab (z.B. eigener Generator, manuelles Editieren, oder ein Crawler falls dein Repo einen mitbringt).

Den kompletten Deployment Flow (Pull im Vault Repo, dann Container Neustart) findest du in [UPDATE-VAULT.md](UPDATE-VAULT.md).

## Tests

```bash
npm test
npm run eval -- <Vault Ordner>
```

`eval` stellt die Fragen aus `eval/searchQueries.json` an die Suche und zeigt Platz 1, Top 3, Fehlgriffe und die mittlere Zeichenzahl von `search` und `read`. Fällt eine Frage, die nicht als `knownWeak` markiert ist, aus den Top 3, endet es mit Exit Code 1. Mit gesetztem `DATA_DIR` nutzt es den PDF Textcache mit.

## Architektur

Siehe [ARCHITECTURE.md](ARCHITECTURE.md).
