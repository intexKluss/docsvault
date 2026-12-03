# docsvault: Architektur

Web Chat UI für deine Markdown Dokumentation. Der Bot läuft über das OpenAI Codex SDK. Die MCP Tools (overview, search, read, list) stecken direkt im Server drin, kein externer Tool Server nötig (`src/tools/`).

## Dateistruktur

```
src/
  server.js              Express + WebSocket Server
  session-manager.js     Session-Lifecycle, Rate Limiting, Validierung
  codex-bridge.js        Bridge zu OpenAI Codex SDK (@openai/codex-sdk)
  codex-usage.js         KI-Kontingent aus den Codex Rollouts lesen
  api-routes.js          /api/health, /api/vaults und Änderungsverlauf pro Vault
  mcp-handler.js         MCP SSE + Streamable HTTP Endpoints (createMcpServer, version 0.2.0)
  vault-registry.js      Vault-Discovery, _meta.json, toolPrefix, describeVaults(), walkMarkdownTree()
  change-tracker.js      Änderungshistorie der Vaults (Snapshot, Diffs, History in DATA_DIR)
  line-diff.js           Zeilen-Diff und Hunks für die Änderungsansicht
  auth.js                Optionale Token Auth (API_TOKEN)
  env.js                 Integer Env Variablen mit Fallback
  log-buffer.js          Letzte Logzeilen für Bug Reports
  system-prompt.js       System-Prompt mit Safety- + Behavior-Rules
  tools/                 Tool Handler (vault, overview, search, read, list)
  tools/search-index.js  BM25 Index auf Abschnittsebene (MiniSearch) für Markdown und PDF Seiten, Tokenizer, Umlaut Folding
  tools/pdfText.js       PDF Text pro Seite (pdfjs-dist), Cache in DATA_DIR
  tools/vault-cache.js   Cache pro Vault (Sections, Titelindex, Suchindex), gilt bis zum Neustart
public/
  index.html             Landing + Chat UI
  app.js                 WebSocket Client, UI-Logik, Typewriter, Tool-Anzeige
  typewriter.js          Tempo des Typewriters
  markdown-renderer.js   Markdown zu HTML (marked + DOMPurify)
  changes.html/.js/.css  Änderungsansicht der Vaults
  style.css              Dark Mode Styling
  logo.png               Intex Logo
  help/                  Installationshilfe
scripts/
  searchEval.js          Suchprüfung mit den Fragen aus eval/searchQueries.json (npm run eval)
  update-dependencies.js Dependency Update mit Prüfung (npm run deps:update)
```

Transporte für die MCP Tools: SSE (`/sse` + `/messages`) und Streamable HTTP (`/mcp`).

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
src/tools/ (overview, search, read, list)
    |
    v
vaults/
  ├── docs/         (via Volume Mount, _meta.json)
  ├── team-notes/   (via Volume-Mount, _meta.json)
  └── ...
```

## Codex Backend

`npm run dev` startet den Server mit dem OpenAI Codex SDK. `npm run dev:codex` ist ein Alias für denselben Startbefehl.

Die Bridge hält einen Codex Thread pro Session mit `CODEX_MODEL` (Standard `gpt-5.6-luna`) und `CODEX_REASONING_EFFORT` (Standard `low`). Der Modus steuert den Prompt Prefix pro Nachricht.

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

Kein Session Persist. Bricht die Verbindung ab, verbindet der Client bis zu fünfmal mit wachsendem Abstand neu und bekommt jedes Mal eine frische Session.

## MCP Integration

Die Tools liegen in `src/tools/` und sind über diese Schnittstellen erreichbar:
1. **MCP Streamable HTTP** (`/mcp`): Hauptweg für externe MCP Clients (Codex CLI, Claude Code) und für den Web Chat.
2. **MCP SSE** (`/sse` + `/messages`): Legacy Transport für Clients ohne Streamable HTTP (Gemini CLI, ältere Clients).

### MCP im Web Chat

Das Codex SDK startet für jede Frage einen neuen `codex exec` Prozess. Die Bridge gibt jedem Prozess per SDK Option `config` den MCP Server `docsvault_chat` mit: `http://127.0.0.1:<PORT>/mcp`, `required = true` und bei gesetztem `API_TOKEN` zusätzlich `bearer_token_env_var = "API_TOKEN"`. `127.0.0.1` und `localhost` stehen dabei immer in `NO_PROXY`, damit ein gesetzter `HTTP_PROXY` den Aufruf nicht samt Token umleitet. Das Shell Tool von Codex ist abgeschaltet (`features.shell_tool = false`), der Agent liest also nur über die docsvault MCP Tools.

Nur `docsvault_chat` hängt am Prozess. Andere Einträge unter `[mcp_servers]` in `config.toml` lädt Codex zusätzlich. Das Docker Entrypoint Script entfernt deshalb beim Start einen `[mcp_servers.docsvault]` Block aus der `config.toml`. Wer den Chat lokal mit `npm run dev` startet, sollte in der eigenen `~/.codex/config.toml` keinen docsvault Eintrag haben, sonst sieht der Chat die Tools doppelt.

Gründe für diesen Weg:
- Der Index liegt im Server schon im Speicher. Ein eigener MCP Prozess pro Frage müsste ihn jedes Mal neu bauen.
- `required = true` lässt eine Frage scheitern, wenn der Server nicht erreichbar ist. Sonst antwortet das Modell ohne Doku Tools. Scheitert schon der Warm-up, zeigt die Startseite die Fehlermeldung und sperrt die Eingabe.

Erreicht Codex die KI selbst nicht ("waiting for network"), bricht die Bridge die Frage ab und meldet das. Gezählte Wiederholungen wie `Reconnecting... 1/2` gelten nicht als Fehler.

| Tool | Zweck |
|---|---|
| `<prefix>_overview` | Bereiche des Vaults, mit `section` deren Unterordner |
| `<prefix>_search` | Abschnitte finden |
| `<prefix>_read` | Seite oder Abschnitt lesen |
| `<prefix>_list` | Seiten eines Bereichs auflisten |

Pro Vault werden diese vier Tools mit dem `toolPrefix` aus `_meta.json` registriert. Fehlt das Feld, wird der Prefix aus dem Ordnernamen abgeleitet.

Die Tool Beschreibungen sind bewusst ein bis zwei Sätze lang: sie liegen dauerhaft im Kontext, einmal pro Vault. Die Recherche Methodik und der `searchHint` aus `_meta.json` stehen stattdessen einmal pro Server in den `instructions` der `initialize`-Response.

### Suche

`searchDocs()` läuft gegen den BM25 Index aus `tools/search-index.js`. Indexiert wird auf Abschnittsebene: ein Eintrag für den Introbereich und je Überschrift von `##` bis `######` mit den Feldern `title`, `heading`, `path`, `body`. Überschriften in Backtick- und Tilde Fences werden ignoriert. Jedes Segment erhält außerdem einen opaken Locator im Format `L<startLine>`, den `read` exakt auf dieselben Segmentgrenzen auflöst.

Gerankt wird in zwei Stufen:
1. **Abschnitt**: BM25 Score, gewichtet mit der IDF Masse die dieser Abschnitt selbst abdeckt, plus Boost wenn die Überschrift komplett aus Query Tokens besteht (`## hasInvoicePlugin`).
2. **Datei**: bester Abschnitt mal der quadrierten IDF Abdeckung der ganzen Datei. Damit schlägt eine Datei die den seltenen Token trifft eine Datei die nur häufige Tokens oft trifft.

Die Registry sortiert Vaults nach `toolPrefix`. Der HTTP Startup liest danach pro Vault die PDF Texte, baut den Index mit `warmSearchIndex()` und schreibt den Änderungsverlauf, alles bevor der Server Anfragen annimmt. Damit hängt die erste Suche im Web Chat nicht von einem Lazy Aufbau ab. Als Seite zählt überall dasselbe: Dateien mit kleiner Endung `.md`, ohne übersprungene Ordner (`isSkippedDir`) und ohne Symlinks. PDFs sammelt derselbe Lauf mit. Registry, Suchindex, Titel Cache, PDF Texte, `list`, `overview` und Change Tracker nutzen dafür denselben `walkMarkdownTree` aus `vault-registry.js`. Unlesbare Unterordner überspringt er mit einer einmaligen Warnung im Log, nur ein unlesbarer Startordner ist ein Fehler. Sections und Subfolder von `search`, `list` und `overview` prüft `isVaultFolder` nach denselben Regeln, mit exakter Groß- und Kleinschreibung. `read` öffnet einen genau angegebenen Pfad direkt und lehnt dabei Pfade durch übersprungene Ordner ab. Symlinks im Pfad und die Schreibweise der Endung prüft `read` nicht, dafür bräuchte jeder Lesezugriff den Index. Index und Caches gelten bis zum Neustart, neue oder geänderte Doku braucht also einen Neustart. Ein gemessener Vault mit etwa 1800 Seiten benötigt ungefähr 2 bis 8 Sekunden und 100 MB Heap.

### PDFs

`tools/pdfText.js` liest beim Start den Textlayer jedes PDFs mit pdfjs-dist und legt ihn pro Seite als `pdfText.<Vaultordner>.<pdfjs Version>.json` in `DATA_DIR` ab. Spätere Starts lesen nur neue oder geänderte PDFs (Größe oder mtime) neu, ohne `DATA_DIR` liest jeder Start alle. Der erste Start auf dem otris Vault mit 208 PDFs braucht dafür etwa 15 s.

Jede PDF Seite mit mindestens 50 Zeichen Text wird ein Abschnitt mit Locator `S<n>`. Teilt ein PDF mindestens die Hälfte seiner Phrasen aus sechs Wörtern mit den Markdown Seiten des Vaults (ohne Linkziele), gilt es als Druckfassung: lesbar, aber nicht im Index. `read` mit `S<n>` liefert diese Seite. Ohne Locator kommt ein kleines PDF ganz, ein langes als Titel, Seitenzahl und Seitenliste.

### Antwortformat

| Tool | Default | Grenze |
|---|---|---|
| `search` | 5 Treffer | `max_results` 1 bis 100 |
| `read` | 4000 Zeichen | `max_length` 200 bis 25000, kleinere Werte werden auf 200 angehoben |
| `list` | 50 Pfade | `max_results` 1 bis 500 |

Alle Tools antworten mit Klartext. `search` schreibt pro Treffer zwei Zeilen: den Pfad und darunter Locator, Überschrift und einen einzeiligen Ausschnitt mit höchstens 160 Zeichen, Links nur als Text. `read` beginnt mit `Source: <url>`, wenn die Seite eine Quelle hat, und wiederholt den Titel nicht. Mit `locator` (oder `heading`) liefert es genau diesen Abschnitt. Ohne kommen kurze Seiten ganz und lange als Intro plus Abschnittsliste, jeder Eintrag mit Locator (`L12 Überschrift`). `list` schreibt eine Pfadzeile pro Seite und am Ende einen Hinweis, wenn es mehr gibt. `overview` zeigt nur Ordner mit Seiten oder PDFs, ein reiner `assets` Ordner taucht nicht auf.

## Environment Variables

| Variable | Default | Beschreibung |
|---|---|---|
| `PORT` | `3000` | Server Port |
| `VAULTS_ROOT` | `./vaults` | Wurzel Verzeichnis der Vaults (Volume Mount). Docker Image setzt `/app/vaults`. |
| `DATA_DIR` | kein | Änderungsverlauf und PDF Textcache. Docker Image setzt `/app/data`. Ohne Wert kein Änderungsverlauf und kein Cache |
| `MAX_SESSIONS` | `50` | Max gleichzeitige Sessions |
| `RATE_LIMIT_PER_MIN` | `10` | Max WebSocket Messages pro Minute/IP |
| `MAX_MESSAGE_LENGTH` | `2000` | Max Zeichen pro Nachricht |
| `TRUST_PROXY` | kein | Express trust proxy (für Reverse Proxy) |
| `ALLOW_NO_ORIGIN` | `false` | WebSocket ohne Origin Header erlauben (für Clients außerhalb des Browsers) |
| `ALLOWED_ORIGINS` | kein | Komma separierte erlaubte WebSocket Origins |
| `CODEX_PATH` | kein | Pfad zur Codex CLI |
| `CODEX_MODEL` | `gpt-5.6-luna` | Modell für den Chat |
| `CODEX_REASONING_EFFORT` | `low` | Reasoning Stufe für den Chat |
| `API_RATE_LIMIT_PER_MIN` | `60` | Max Requests auf `/api` pro Minute/IP |
| `API_TOKEN` | kein | Wenn gesetzt: erzwingt Token Auth (`Authorization: Bearer <TOKEN>` oder `?token=<TOKEN>`) auf `/api` außer `/api/health`, `/sse`, `/messages`, `/mcp` und dem WebSocket. Unset = offen (Default) |

Zahlen müssen ganze Zahlen ab 1 sein (`1e3` gilt als 1000). Ist ein Wert ungültig (zum Beispiel `MAX_SESSIONS=abc`, `50abc`, `1.5` oder `0`), gilt der Default, und der Server schreibt eine Warnung ins Log.

## Frontend (app.js)

### Features
- **Typewriter Effekt**: deckt den Text pro `requestAnimationFrame` auf. Das Tempo passt sich an, sodass die Anzeige nie mehr als etwa 1 s hinter dem empfangenen Text liegt. Markdown wird nur gerendert, wenn neuer Text sichtbar wird, das finale Rendern mit Syntax Highlighting passiert einmal am Ende. Mit `prefers-reduced-motion` erscheint der Text sofort.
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
- **Tool Zugriff**: Der System Prompt beschränkt die Recherche auf die Vault Tools. Die Codex Sandbox ist `read-only`, Web Search, Shell, Bildlesen, Subagenten und Goals sind aus (`features` mit `shell_tool`, `view_image`, `multi_agent`, `goals` auf `false`). Der Chat Agent liest nur über die docsvault MCP Tools.
- **Rate Limiting**: IP basiert, proxy aware via `trust proxy` (WebSocket und `/api`)
- **WebSocket**: Origin Validierung, 16KB Payload Limit, Heartbeat. Nachrichten, die kein Objekt mit String `type` sind, bekommen `Ungültiges JSON` zurück, ein Fehler bei einer Nachricht stoppt weder die Warteschlange noch den Prozess
- **XSS**: DOMPurify auf allen Markdown Outputs, `CSS.escape` in Selektoren
- **Error Filtering**: generische Messages an den Client, keine Internals
- **Bug Reports**: JSONL append only (keine Race Condition), chatContext sanitized
- **Auth (opt in)**: `API_TOKEN` schaltet Token Auth auf `/api` (außer `/api/health` für den Docker Health Check), `/sse`, `/messages`, `/mcp` und dem WebSocket frei. Ohne `API_TOKEN` sind diese Endpoints offen. Der Web Chat fragt bei einer 401 einmal nach dem Token, legt ihn im sessionStorage (`docsvaultToken`) ab, wie die Änderungsseite, und schickt ihn als `?token=` am WebSocket mit. Der Token Vergleich läuft über SHA-256 Hashes in konstanter Zeit, auch bei unterschiedlicher Länge.

> **Wichtig, mach dir keine Illusionen:** Die Origin Validierung schützt **nur den WebSocket**. `/api` und MCP (`/sse`, `/messages`, `/mcp`) haben **keinen Origin Check** und ohne gesetztes `API_TOKEN` auch **keine Auth**. Wer den Port erreicht, kann den Vault lesen. Rate Limiting bremst Missbrauch, ist aber keine Zugriffskontrolle. Für öffentliche Deployments also `API_TOKEN` setzen oder den Port hinter Reverse Proxy / VPN dichtmachen.

## Dependencies

| Package | Zweck |
|---|---|
| `express` | HTTP Server |
| `ws` | WebSocket Server |
| `@openai/codex-sdk` | Codex Bridge |
| `@modelcontextprotocol/sdk` | MCP Server und Transporte |
| `zod` | Parameter Schemas der Tools |
| `minisearch` | BM25 Volltextindex auf Abschnittsebene |
| `pdfjs-dist` | Textlayer der PDFs |

Frontend (CDN): `marked.js`, `highlight.js`, `dompurify.js`
