# docsvault: Architektur

Web Chat UI für deine Markdown Dokumentation. Der Bot läuft über das OpenAI Codex SDK. Die MCP Tools (search, read, list, overview, status) stecken direkt im Server drin, kein externer Tool Server nötig (`src/tools/`).

## Dateistruktur

```
src/
  server.js              Express + WebSocket Server
  session-manager.js     Session-Lifecycle, Rate Limiting, Validierung
  codex-bridge.js        Bridge zu OpenAI Codex SDK (@openai/codex-sdk)
  codex-model.js         Account und verfügbare Modelle über Codex app-server prüfen
  codex-usage.js         KI-Kontingent aus den Codex Rollouts lesen
  api-routes.js          REST API für externe MCP-Clients
  mcp-handler.js         MCP SSE + Streamable HTTP Endpoints (createMcpServer, version 0.2.0)
  mcp-stdio.js           MCP stdio-Transport (lokaler Start ohne HTTP-Server, z.B. für CLI-Clients)
  vault-registry.js      Vault-Discovery, _meta.json, toolPrefix, describeVaults(), walkMarkdownTree()
  change-tracker.js      Änderungshistorie der Vaults (Snapshot, Diffs, History in DATA_DIR)
  line-diff.js           Zeilen-Diff und Hunks für die Änderungsansicht
  auth.js                Optionale Token Auth (API_TOKEN)
  env.js                 Integer Env Variablen mit Fallback
  log-buffer.js          Letzte Logzeilen für Bug Reports
  system-prompt.js       System-Prompt mit Safety- + Behavior-Rules
  tools/                 Internalisierte Tool-Handler (vault, search, read, list, overview, status)
  tools/search-index.js  BM25-Index auf Abschnittsebene (MiniSearch), Tokenizer + Umlaut-Folding
  tools/vault-cache.js   Pro-Vault-Cache (Manifest, Sections, Titel-Index, Suchindex), mtime-invalidiert
public/
  index.html             Landing + Chat UI
  app.js                 WebSocket Client, UI-Logik, Typewriter, Tool-Anzeige
  changes.html/.js/.css  Änderungsansicht der Vaults
  style.css              Dark Mode Styling
  logo.png               Intex Logo
  help/                  Installationshilfe
```

Transporte für die MCP Tools: SSE (`/sse` + `/messages`), Streamable HTTP (`/mcp`) und stdio (`src/mcp-stdio.js`, für lokal gestartete MCP Clients ohne laufenden HTTP Server).

## Architektur Überblick

```
Browser (app.js)
    | WebSocket (JSON)
    v
server.js (Express + ws)
    |-- SessionManager (1 Session pro Client)
    |-- Message Queue + Rate Limiting
    v
codex-bridge.js
    | thread.runStreamed()
    v
MCP Streamable HTTP (/mcp auf PORT, derselbe Prozess)
    |
    v
src/tools/ (search, read, list, overview, status)
    |
    v
vaults/
  ├── docs/         (via Volume-Mount, _meta.json; Seitenzahl via <prefix>_status)
  ├── team-notes/   (via Volume-Mount, _meta.json)
  └── ...
```

## Codex Backend

`npm run dev` startet den Server mit dem OpenAI Codex SDK. `npm run dev:codex` ist ein Alias für denselben Startbefehl.

Die Bridge hält einen Codex Thread pro Session. Vor der ersten Session prüft `codex-model.js` den Account und die paginierte Modellliste über den lokalen Codex App Server. Beide Chat Modi bevorzugen `CODEX_MODEL` oder `gpt-5.6-luna`. Ist das Modell nicht verfügbar, wird das empfohlene sichtbare Textmodell gewählt, sonst das erste passende. Die Reasoning Stufe wird mit dem Modellkatalog abgeglichen. Erfolgreiche Prüfungen werden pro Bridge geteilt, fehlgeschlagene bei der nächsten Session wiederholt. Der Modus steuert den Prompt Prefix pro Nachricht.

`createSession()` liefert `{ warmUp(), send(content, mode), destroy(), ready, destroyed }`.

## WebSocket Protokoll

### Server → Client

```js
{ type: 'session_init' }                                     // Session wird erstellt
{ type: 'vaults', list: [{ toolPrefix, name, description }] } // verfügbare Vaults (direkt nach Connect)
{ type: 'session_ready', toolPrefix: 'docs' }                 // Warm-up fertig, Input frei (mit gewähltem Vault)
{ type: 'chunk', content: '...' }                            // Text-Stream
{ type: 'tool_use', tool: 'docs_search', status: 'running' }  // Tool gestartet
{ type: 'tool_use', tool: 'docs_search', status: 'done' }     // Tool fertig
{ type: 'done' }                                             // Antwort komplett
{ type: 'error', message: '...' }                            // Fehler
{ type: 'error', source: 'report', message: '...' }          // Fehler zum Bug-Report (Validierung, Rate Limit, Speichern)
{ type: 'report_saved' }                                     // Bug-Report gespeichert
```

### Client → Server

```js
{ type: 'select_vault', toolPrefix: 'docs' }                 // Vault wählen (vor erster Nachricht)
{ type: 'message', content: '...', mode: 'fast'|'thorough' } // Chat-Nachricht
{ type: 'report', description: '...', chatContext: [...] }    // Bug-Report
```

## Session Lifecycle

1. **Connect**: Client öffnet WebSocket, Server schickt `session_init` und direkt danach `vaults` (Liste aller verfügbaren Vaults)
2. **Vault Auswahl**: Bei genau 1 Vault wärmt der Server automatisch auf. Bei 2+ Vaults wartet er auf `select_vault` vom Client (das Frontend schickt den Default gleich mit). Sobald die erste `message` durch ist, ist der Vault gelockt, ein späteres `select_vault` wird einfach ignoriert.
3. **Warm Up**: Bridge erstellt die Session, schickt eine Init Query, Server antwortet mit `session_ready` (inkl. `toolPrefix` des gewählten Vaults)
4. **Chat**: Client schickt `message`, Server streamt `tool_use`/`chunk`/`done`
5. **Disconnect**: WebSocket schließt, Session wird sofort destroyed

Kein Reconnect, kein Session Persist. Jeder Page Load ist eine frische Session.

## MCP Integration

Die Tools liegen in `src/tools/` und sind über diese Schnittstellen erreichbar:
1. **MCP Streamable HTTP** (`/mcp`): Hauptweg für externe MCP Clients (Codex CLI, Claude Code) und für den Web Chat.
2. **MCP stdio** (`src/mcp-stdio.js`): Für lokal gestartete MCP Clients ohne laufenden HTTP Server.
3. **MCP SSE** (`/sse` + `/messages`): Legacy Transport für Clients ohne Streamable HTTP (Gemini CLI, ältere Clients).
4. **REST API** (`/api/*`): Für simple HTTP Clients.

### MCP im Web Chat

Das Codex SDK startet für jede Frage einen neuen `codex exec` Prozess. Die Bridge gibt jedem Prozess per SDK Option `config` den MCP Server `docsvault_chat` mit: `http://127.0.0.1:<PORT>/mcp`, `required = true` und bei gesetztem `API_TOKEN` zusätzlich `bearer_token_env_var = "API_TOKEN"`. `127.0.0.1` und `localhost` stehen dabei immer in `NO_PROXY`, damit ein gesetzter `HTTP_PROXY` den Aufruf nicht samt Token umleitet.

Nur `docsvault_chat` hängt am Prozess. Andere Einträge unter `[mcp_servers]` in `config.toml` lädt Codex zusätzlich. Das Docker Entrypoint Script entfernt deshalb beim Start einen `[mcp_servers.docsvault]` Block, wie ihn ältere Versionen als stdio Server eingetragen haben. Wer den Chat lokal mit `npm run dev` startet, sollte in der eigenen `~/.codex/config.toml` keinen docsvault Eintrag haben, sonst sieht der Chat die Tools doppelt.

Gründe für diesen Weg:
- Der Index liegt im Server schon im Speicher. Ein eigener stdio Server pro Frage hat ihn jedes Mal neu gebaut, gemessen rund 10 Sekunden und 100 MB pro Codex Prozess.
- `required = true` lässt eine Frage scheitern, wenn der Server nicht erreichbar ist. Sonst antwortet das Modell ohne Doku Tools. Scheitert schon der Warm-up, zeigt die Startseite die Fehlermeldung und sperrt die Eingabe.

Erreicht Codex die KI selbst nicht ("waiting for network"), bricht die Bridge die Frage ab und meldet das. Gezählte Wiederholungen wie `Reconnecting... 1/2` gelten nicht als Fehler.

| Tool | Zweck |
|---|---|
| `<prefix>_search` | Dokumentation durchsuchen |
| `<prefix>_technical_search` | Optionaler Suchpfad für die konfigurierte technische Section |
| `<prefix>_read` | Dokument lesen |
| `<prefix>_list` | Verzeichnis durchsuchen |
| `<prefix>_overview` | Übersicht laden |
| `<prefix>_status` | Status prüfen |

Pro Vault werden fünf Tools mit dem `toolPrefix` aus `_meta.json` registriert. Fehlt das Feld, wird der Prefix aus dem Ordnernamen abgeleitet. Setzt `_meta.json` eine existierende, kanonische `technicalSection` innerhalb des Vaults, kommt `<prefix>_technical_search` hinzu. Ohne Feld wird nur das vorhandene Standardverzeichnis `Scripting/TERAS API` erkannt. Die Toolmenge wird damit vollständig aus den Vault Daten abgeleitet.

Die Tool Beschreibungen sind bewusst ein bis zwei Sätze lang: sie liegen dauerhaft im Kontext, einmal pro Vault. Die Recherche Methodik und der `searchHint` aus `_meta.json` stehen stattdessen einmal pro Server in den `instructions` der `initialize`-Response.

### Suche

`searchDocs()` läuft gegen den BM25 Index aus `tools/search-index.js`. Indexiert wird auf Abschnittsebene: ein Eintrag für den Introbereich und je Überschrift von `##` bis `######` mit den Feldern `title`, `heading`, `path`, `body`. Überschriften in Backtick- und Tilde Fences werden ignoriert. Jedes Segment erhält außerdem einen opaken Locator im Format `L<startLine>`, den `read` exakt auf dieselben Segmentgrenzen auflöst. Die bisherigen Heading Strings bleiben erhalten.

Gerankt wird in zwei Stufen:
1. **Abschnitt**: BM25 Score, gewichtet mit der IDF Masse die dieser Abschnitt selbst abdeckt, plus Boost wenn die Überschrift komplett aus Query Tokens besteht (`## hasInvoicePlugin`).
2. **Datei**: bester Abschnitt mal der quadrierten IDF Abdeckung der ganzen Datei. Damit schlägt eine Datei die den seltenen Token trifft eine Datei die nur häufige Tokens oft trifft.

Die Registry sortiert Vaults nach `toolPrefix`. Der HTTP Startup baut deren Indizes anschließend nacheinander mit `warmSearchIndex()` auf, bevor die Bridge verbunden wird. Damit hängt die erste Suche im Web Chat nicht von einem Lazy Aufbau ab. Der stdio Startup verbindet sich sofort und überlässt den Aufbau der ersten Suche, damit der Handshake nicht vom Indexaufbau abhängt. Als Seite zählt überall dasselbe: Dateien mit kleiner Endung `.md`, ohne übersprungene Ordner (`isSkippedDir`) und ohne Symlinks. Registry, Suchindex, Titel Cache, Änderungskennung, `list`, `overview`, `status` und Change Tracker nutzen dafür denselben `walkMarkdownTree` aus `vault-registry.js`. Unlesbare Unterordner überspringt er mit einer einmaligen Warnung im Log, nur ein unlesbarer Startordner ist ein Fehler. Sections und Subfolder von `search`, `list` und `overview` sowie die `technicalSection` prüft `isVaultFolder` nach denselben Regeln, mit exakter Groß- und Kleinschreibung. `read` öffnet einen genau angegebenen Pfad direkt und lehnt dabei Pfade durch übersprungene Ordner ab. Symlinks im Pfad und die Schreibweise der Endung prüft `read` nicht, dafür bräuchte jeder Lesezugriff den Index. Der Cache invalidiert über mtime und Größe von `_manifest.json`. Ohne Manifest verwendet er eine rekursive Änderungskennung aus Pfad, mtime und Größe aller Markdown Dateien. Diese teure Prüfung läuft höchstens einmal pro Sekunde; Änderungen in manifestlosen Vaults werden daher mit maximal einer Sekunde Verzögerung erkannt. Ein gemessener Vault mit etwa 1800 Seiten benötigt ungefähr 2 bis 8 Sekunden und 100 MB Heap.

### Antwortbudgets und REST Kompatibilität

| Pfad | Default | Grenzen und Format |
|---|---|---|
| MCP `search` | 5 Treffer, `concise` | `max_results` 1 bis 100, `max_tokens` 50 bis 50000 |
| REST `search` | 10 Treffer, `detailed` | Gleiche Parameter, bewusst kompatibel zum bisherigen REST Verhalten |
| MCP `read` | 8000 Zeichen | `max_length` effektiv 200 bis 25000 |
| REST `read` | 8000 Zeichen | `max_length` effektiv 200 bis 200000 |
| MCP `list` | 50 Seiten | `max_results` 1 bis 500 |
| REST `list` | ungekürzt | Gibt weiterhin das vollständige Array zurück |

`max_tokens` wird bei `search` und `read` als `max_tokens * 4` Zeichen angenähert. Die MCP Read Schicht begrenzt damit den finalen Text einschließlich Titel und Quelle. Beim REST Read gilt das Budget für den Dokumentinhalt; der JSON Umschlag kann größer sein.

Codex Bridge: nutzt MCP über die Codex CLI Config.

## Environment Variables

| Variable | Default | Beschreibung |
|---|---|---|
| `PORT` | `3000` | Server Port |
| `VAULTS_ROOT` | `./vaults` | Wurzel Verzeichnis der Vaults (Volume Mount). Docker Image setzt `/app/vaults`. (`VAULT_PATH` ist deprecated) |
| `MAX_SESSIONS` | `50` | Max gleichzeitige Sessions |
| `RATE_LIMIT_PER_MIN` | `10` | Max WebSocket Messages pro Minute/IP |
| `MAX_MESSAGE_LENGTH` | `2000` | Max Zeichen pro Nachricht |
| `TRUST_PROXY` | kein | Express trust proxy (für Reverse Proxy) |
| `ALLOW_NO_ORIGIN` | `false` | WebSocket ohne Origin Header erlauben (für REST/MCP Clients nötig) |
| `ALLOWED_ORIGINS` | kein | Komma separierte erlaubte WebSocket Origins |
| `CODEX_PATH` | kein | Pfad zur Codex CLI |
| `CODEX_MODEL` | `gpt-5.6-luna` | Bevorzugtes Modell, mit automatischem Fallback auf ein verfügbares Modell |
| `CODEX_REASONING_EFFORT` | `low` | Bevorzugte Reasoning Stufe, mit Fallback auf eine unterstützte Stufe |
| `API_RATE_LIMIT_PER_MIN` | `60` | Max REST API Requests pro Minute/IP |
| `API_TOKEN` | kein | Wenn gesetzt: erzwingt Bearer Token Auth (`Authorization: Bearer <TOKEN>`) auf `/api`, `/sse`, `/messages`, `/mcp` und dem WebSocket. Unset = offen (Default) |

Zahlen müssen ganze Zahlen ab 1 sein (`1e3` gilt als 1000). Ist ein Wert ungültig (zum Beispiel `MAX_SESSIONS=abc`, `50abc`, `1.5` oder `0`), gilt der Default, und der Server schreibt eine Warnung ins Log.

## Frontend (app.js)

### Features
- **Typewriter Effekt**: Chunks werden zeichenweise gerendert (3 chars/12ms)
- **Tool Block**: Klappbarer Fortschrittsblock ("Doku wird durchsucht..." → "X Quellen durchsucht")
- **Auto Scroll**: Stoppt sobald man manuell hochscrollt (wheel/touch), plus Scroll to Bottom Button
- **Speed Toggle**: Schnell (Lightning) / Gründlich (Search), schickt `mode` mit
- **Bug Report**: Overlay Modal, sammelt die letzten 10 Chat Messages als Kontext
- **Session Status**: "Wird vorbereitet..." → "Bereit" mit Fade Out
- **Markdown**: marked.js + highlight.js + DOMPurify (XSS Schutz)

### Cancel Mechanismus
1. Client schließt den WebSocket (`ws.onmessage = null, ws.close()`)
2. Server merkt `ws.readyState !== 1` und bricht den Generator ab
3. Bridge: `AbortController.abort()` killt die laufende SDK Query
4. Client öffnet einen neuen WebSocket, frische Session

## Sicherheit

- **Prompt Injection**: System Prompt mit strikten Regeln, Social Engineering Abwehr
- **Tool Zugriff**: Der System Prompt beschränkt die Recherche auf die Vault Tools. Die Codex Sandbox ist `read-only`, Web Search ist deaktiviert; Built in Tools sind damit nicht pauschal gesperrt.
- **Rate Limiting**: IP basiert, proxy aware via `trust proxy` (WebSocket + REST)
- **WebSocket**: Origin Validierung, 16KB Payload Limit, Heartbeat. Nachrichten, die kein Objekt mit String `type` sind, bekommen `Ungültiges JSON` zurück, ein Fehler bei einer Nachricht stoppt weder die Warteschlange noch den Prozess
- **XSS**: DOMPurify auf allen Markdown Outputs, `CSS.escape` in Selektoren
- **Error Filtering**: generische Messages an den Client, keine Internals
- **Bug Reports**: JSONL append only (keine Race Condition), chatContext sanitized
- **Auth (opt in)**: `API_TOKEN` schaltet Bearer Token Auth auf `/api`, `/sse`, `/messages`, `/mcp` und dem WebSocket frei. Ohne `API_TOKEN` sind diese Endpoints offen. Der Token Vergleich läuft über SHA-256 Hashes in konstanter Zeit, auch bei unterschiedlicher Länge.

> **Wichtig, mach dir keine Illusionen:** Die Origin Validierung schützt **nur den WebSocket**. REST (`/api`) und MCP (`/sse`, `/messages`, `/mcp`) haben **keinen Origin Check** und ohne gesetztes `API_TOKEN` auch **keine Auth**. Wer den Port erreicht, kann den Vault lesen. Rate Limiting bremst Missbrauch, ist aber keine Zugriffskontrolle. Für öffentliche Deployments also `API_TOKEN` setzen oder den Port hinter Reverse Proxy / VPN dichtmachen.

## Dependencies

| Package | Zweck |
|---|---|
| `express` | HTTP Server |
| `ws` | WebSocket Server |
| `@openai/codex-sdk` | Codex Bridge |
| `minisearch` | BM25 Volltextindex auf Abschnittsebene |

Frontend (CDN): `marked.js`, `highlight.js`, `dompurify.js`
