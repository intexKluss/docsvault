# docsvault: Architektur

Ein Node Prozess liefert Web Chat, MCP Server und die paar REST Endpunkte. Der Chat läuft über das OpenAI Codex SDK, und Codex liest die Doku über den MCP Endpunkt desselben Prozesses. Einen externen Tool Server gibt es nicht.

## Dateien

```
src/
  server.js                 Express und WebSocket Server, lädt beim Start alle Vaults
  http/
    apiRoutes.js            /api/health, /api/vaults und Änderungsverlauf pro Vault
    auth.js                 optionale Token Auth (API_TOKEN)
    env.js                  ganzzahlige Umgebungsvariablen mit Fallback
  chat/
    codexBridge.js          Anbindung ans Codex SDK, ein Thread pro Session
    codexUsage.js           KI Kontingent aus den Codex Rollouts
    sessionManager.js       Sessions, Rate Limiting, Validierung
    systemPrompt.js         System Prompt mit Regeln gegen Prompt Injection und fürs Antworten
    logBuffer.js            letzte Logzeilen für Bug Reports
  mcp/
    mcpHandler.js           MCP Server mit SSE und Streamable HTTP (createMcpServer, Version 0.2.0)
    overview.js             <prefix>_overview
    search.js               <prefix>_search
    read.js                 <prefix>_read
    list.js                 <prefix>_list
  vault/
    vaultRegistry.js        Vaults finden, _meta.json, toolPrefix, walkMarkdownTree()
    vault.js                Suchen, Lesen und Listen auf Dateiebene
    searchIndex.js          BM25 Index auf Abschnittsebene, Tokenizer, Umlaut Folding
    vaultCache.js           Bereiche, Titelindex und Suchindex pro Vault, gilt bis zum Neustart
    pdfText.js              PDF Text pro Seite (pdfjs-dist), Cache in DATA_DIR
    changeTracker.js        Änderungsverlauf mit Snapshot und Diffs in DATA_DIR
    lineDiff.js             Zeilendiff und Hunks für die Änderungsansicht
public/
  index.html                Startseite und Chat
  chat/app.js               WebSocket Client und Chat Oberfläche
  chat/typewriter.js        Tempo der Schreibmaschine
  chat/markdownRenderer.js  Markdown zu HTML (marked und DOMPurify)
  changes.html              Änderungsansicht, Code in changes/
  help/                     Hilfe zum Verbinden der Coding Agents, Kapitel in help/chapters/
  style.css                 gemeinsames Styling, hell und dunkel
scripts/
  searchEval.js             Suchprüfung (npm run eval)
  searchQueries.json        Fragen für die Suchprüfung
  updateDependencies.js     Dependency Update mit Prüfung (npm run deps:update)
test/                       Tests für node --test, gegliedert wie src/
docs/                       Anleitungen für Betrieb, MCP Clients und Vaults
dockerEntrypoint.sh         räumt die Codex config.toml auf und startet den Server
```

## Ablauf

```
Browser (public/chat/app.js)
    | WebSocket, JSON
    v
src/server.js
    |-- SessionManager, eine Session pro Verbindung
    |-- Warteschlange und Rate Limiting
    v
src/chat/codexBridge.js
    | thread.runStreamed()
    v
codex exec mit dem MCP Server docsvault_chat
    | Streamable HTTP auf 127.0.0.1:<PORT>/mcp, derselbe Prozess
    v
src/mcp/ (overview, search, read, list)
    |
    v
vaults/
  ├── docs/        per Volume, mit _meta.json
  ├── teamNotes/
  └── ...
```

Externe MCP Clients gehen direkt auf `/mcp` oder auf `/sse` und `/messages`.

## Start

`src/server.js` lädt die Vault Registry, nach `toolPrefix` sortiert, und arbeitet die Vaults nacheinander ab: PDF Texte lesen, Suchindex bauen, Änderungsverlauf schreiben. Erst danach nimmt der HTTP Server Anfragen an, die erste Suche wartet also nie auf einen Indexaufbau. Ein gemessener Vault mit etwa 1800 Seiten braucht dafür 2 bis 8 Sekunden und rund 100 MB Heap. Index und Caches gelten bis zum Neustart, neue oder geänderte Doku sieht der Server erst danach.

Als Seite zählt überall dasselbe: Dateien mit kleiner Endung `.md`, keine Symlinks, nicht in übersprungenen Ordnern (`isSkippedDir`: Name beginnt mit `.` oder `_`, oder heißt `crawl` oder `node_modules`). PDFs sammelt derselbe Lauf mit. Registry, Suchindex, Titelindex, PDF Texte, `list`, `overview` und Änderungsverlauf nutzen dafür alle `walkMarkdownTree` aus `src/vault/vaultRegistry.js`. Unlesbare Unterordner überspringt er mit einer einmaligen Warnung im Log, nur ein unlesbarer Startordner ist ein Fehler.

## Chat Backend

`npm run dev` startet den Server mit `node --watch`, im Container startet ihn `dockerEntrypoint.sh`.

`CodexBridge` legt pro Session einen Codex Thread an, mit `CODEX_MODEL` (Standard `gpt-5.6-luna`), `CODEX_REASONING_EFFORT` (Standard `low`), Sandbox `read-only` und ohne Websuche. `createSession(toolPrefix)` liefert `{ id, warmUp(), send(content, mode), destroy(), ready, destroyed }`. Der Warm up schickt den System Prompt einmal vorab. Jede Frage bekommt ihn erneut mit, dazu einen Präfix für den Modus: `fast` für zügige Antworten, alles andere gilt als gründlich.

Das SDK startet für jede Frage einen eigenen `codex exec` Prozess. Die Antwort kommt am Ende des Turns als ein `chunk`, die Schreibmaschine im Browser verteilt sie über die Zeit.

Erreicht Codex die KI nicht ("waiting for network"), bricht die Bridge die Frage ab und meldet das. Gezählte Wiederholungen wie `Reconnecting... 1/2` gelten nicht als Fehler. Ist das Kontingent erschöpft, kommt ein `error` mit `kind: 'limit'` und, falls Codex sie nennt, der Uhrzeit, ab der es wieder geht.

### MCP im Web Chat

Die Bridge gibt jedem `codex exec` per SDK Option `config` genau einen MCP Server mit: `docsvault_chat` auf `http://127.0.0.1:<PORT>/mcp` mit `required = true`, bei gesetztem `API_TOKEN` zusätzlich `bearer_token_env_var = "API_TOKEN"`. `127.0.0.1` und `localhost` stehen immer in `NO_PROXY`, damit ein gesetzter `HTTP_PROXY` den Aufruf samt Token nicht umleitet. Shell, Bildlesen, Subagenten und Goals sind aus (`features` mit `shell_tool`, `view_image`, `multi_agent` und `goals` auf `false`), der Agent liest also nur über die docsvault Tools.

Weitere Einträge unter `[mcp_servers]` in der `config.toml` lädt Codex zusätzlich. `dockerEntrypoint.sh` entfernt deshalb beim Start jeden `[mcp_servers.docsvault]` Block aus `/home/node/.codex/config.toml`. Wer lokal mit `npm run dev` startet, sollte in `~/.codex/config.toml` keinen docsvault Eintrag haben, sonst sieht der Chat die Tools doppelt.

Warum über HTTP im selben Prozess:
- Der Index liegt schon im Speicher. Ein eigener MCP Prozess pro Frage müsste ihn jedes Mal neu bauen.
- `required = true` lässt eine Frage scheitern, wenn der Server nicht erreichbar ist, statt ohne Doku zu antworten. Scheitert schon der Warm up, zeigt die Startseite die Meldung und sperrt die Eingabe.

## WebSocket Protokoll

### Server an Client

```js
{ type: 'session_init' }                                      // Session wird angelegt
{ type: 'vaults', list: [{ toolPrefix, name, description }] } // direkt nach dem Connect
{ type: 'session_ready', toolPrefix: 'docs' }                 // Warm up fertig, Eingabe frei
{ type: 'tool_use', tool: 'docs_search', status: 'running' }  // Tool läuft, danach status 'done'
{ type: 'chunk', content: '...' }                             // Antworttext
{ type: 'done' }                                              // Antwort komplett
{ type: 'burn_rate', primary, secondary, binding, planType, capturedAt } // KI Kontingent
{ type: 'error', message: '...' }                             // Fehler, bei leerem Kontingent mit kind: 'limit'
{ type: 'error', source: 'report', message: '...' }           // Fehler beim Bug Report
{ type: 'report_saved' }                                      // Bug Report gespeichert
```

`burn_rate` kommt nach `session_ready`, nach jeder Antwort und jede Minute an alle Clients, sofern Codex Rollouts mit Kontingentdaten unter `~/.codex/sessions` liegen.

### Client an Server

```js
{ type: 'select_vault', toolPrefix: 'docs' }                  // Vault wählen, vor der ersten Nachricht
{ type: 'message', content: '...', mode: 'fast' }             // Frage, mode 'fast' oder 'thorough'
{ type: 'report', description: '...', chatContext: [...], clientLog: [...] } // Bug Report
```

Nachrichten, die kein Objekt mit String `type` sind, bekommen `Ungültiges JSON` zurück, andere Typen ignoriert der Server. Pro Verbindung warten höchstens 20 Nachrichten.

## Session Ablauf

1. **Connect**: Der Server schickt `session_init` und direkt danach `vaults`.
2. **Vault wählen**: Bei genau einem Vault wärmt der Server sofort auf. Bei mehreren wartet er auf `select_vault`, das Frontend schickt den Default gleich mit. Nach der ersten `message` steht der Vault fest, ein späteres `select_vault` ignoriert der Server.
3. **Warm up**: Die Bridge legt die Session an und schickt die Init Anfrage, danach kommt `session_ready` mit dem gewählten `toolPrefix`.
4. **Chat**: `message` rein, `tool_use`, `chunk` und `done` raus.
5. **Disconnect**: Die Session wird sofort zerstört, eine laufende Frage abgebrochen.

Sessions überleben keinen Verbindungsabbruch. Der Client verbindet sich bis zu fünfmal mit wachsendem Abstand neu und bekommt jedes Mal eine frische Session, danach bittet er, die Seite neu zu laden.

Abbrechen funktioniert genauso: Der Client schließt den WebSocket und öffnet sofort einen neuen. Der Server entfernt die alte Session, und die Bridge stoppt die laufende SDK Anfrage per `AbortController`.

## Arbeitsordner und docsvault_check

`src/http/workspaceRoutes.js` prüft für jede Route unter `/api/chats/:chatId` zuerst den Browser Schlüssel und sucht den Arbeitsordner über `chatStore.workspaceDir`. Erst danach liest `express.raw` einen Body. Alle Dateizugriffe laufen über `src/workspace/workspace.js`. Deren Fehler mit `.status` gehen mit Status und Meldung als `{ error }` raus, alles andere als 500 mit Logzeile. Bilder und PDFs bekommen ihren Content Type nach der Endung, gültiger Text immer `text/plain`, auch HTML und SVG. Nach Speichern, Hochladen und Löschen meldet die Route die Änderung per `chatService.notifyFileChange(keyHash, chatId, change, 'user')`. Uploads zählen wie jeder Aufruf unter `/api` gegen `API_RATE_LIMIT_PER_MIN`.

`handleChatMcpPost` nimmt eine Anfrage nur an, wenn Socket Adresse und `req.ip` beide Loopback sind. Mit `TRUST_PROXY` hinter einem Proxy auf demselben Host bleibt eine weitergeleitete Anfrage so draußen, obwohl ihr Socket auf `127.0.0.1` zeigt. Der Token führt über den Index des `ChatStore` zum Chat. Die Registry schrumpft auf den Vault, dessen `toolPrefix` in `meta.vault` steht. Schreiben und Löschen per MCP meldet der Endpunkt mit `source 'agent'`.

Die `workspace_*` Tools und `docsvault_check` werfen bei einem Fehler. Das MCP SDK macht daraus eine Toolantwort mit `isError` und der deutschen Meldung. `workspace_read` liest PDFs mit `extractPdfPages` aus `src/vault/pdfText.js`, derselben Funktion, die beim Start die PDFs der Vaults liest.

`docsvault_check` liegt in `src/mcp/scriptCheck.js` und baut pro Prüfung ein neues TypeScript Programm aus allen `*.d.ts` in `TYPINGS_DIR` und dem Code als virtuelle Datei. Lib und Typings liest ein eigener `CompilerHost` einmal pro `TYPINGS_DIR` und behält die `SourceFile`s bis zum Neustart. Neue Typings brauchen also einen Neustart. Ohne Typings, auch bei leerem Ordner, antwortet das Tool mit „Keine DOCUMENTS Typings eingebunden (TYPINGS_DIR fehlt).“

Die Optionen entsprechen `jsconfig.json`, dazu kommen ausdrücklich `strict: false` und `noResolve: true`. TypeScript 6 schaltet `strict` sonst ein, und auf 60 echten Scripts kamen damit rund 380 zusätzliche Funde wie implizite `any` Parameter und `unknown` in `catch`. `noResolve` hält `/// <reference path>` und `require` auf Dateien draußen, sonst könnte geprüfter Code beliebige `.d.ts`, `.js` oder `.json` Dateien des Servers laden und deren Typen in den Fehlermeldungen zeigen. `declare module` aus den Typings, etwa `toolbox8.Configuration`, funktioniert weiter. Ignoriert werden zwei Codes:
- 1108: `return` auf oberster Ebene, in PortalScripts erlaubt
- 2307: `require` auf Scriptmodule, die es nur auf dem Server gibt, etwa `gadgetAPI.module.gadgetAPI`, `aiToolkit` oder `toolbox/lib/toolbox8.Configuration`

Fehlende Namen aus `//#import` Scripts und Scriptparametern sowie Mappenfelder, die `fileTypes.d.ts` nicht kennt, meldet die Prüfung weiter. Dahinter kann ein echter Tippfehler stecken. Browsercode meldet fehlende DOM Globals wie `document`, weil das Profil wie `jsconfig.json` ohne DOM Lib prüft.

Mit den echten Typings (49 Dateien, 2,3 MB) braucht die erste Prüfung etwa 300 ms, jede weitere 10 bis 20 ms. 60 echte Scripts brauchten im Schnitt 13 ms und höchstens 93 ms, 500000 Zeichen etwa 560 ms. Die Prüfung läuft deshalb synchron im Hauptprozess. Ein Worker lohnt sich erst, wenn Folgeprüfungen über 1 s brauchen.

## MCP

Die Tools liegen in `src/mcp/` und sind auf zwei Wegen erreichbar:
1. **Streamable HTTP** (`/mcp`): Standard für externe Clients wie Codex CLI und Claude Code und für den Web Chat. Zustandslos, jeder POST bekommt einen frischen MCP Server. `GET` und `DELETE` auf `/mcp` liefern 405.
2. **SSE** (`/sse` und `/messages`): alter Transport für Clients ohne Streamable HTTP. Höchstens `MAX_SSE_SESSIONS` Verbindungen gleichzeitig (Standard 100), darüber gibt es 503.

| Tool | Zweck |
|---|---|
| `<prefix>_overview` | Bereiche des Vaults, mit `section` deren Unterordner |
| `<prefix>_search` | Abschnitte finden |
| `<prefix>_read` | Seite oder Abschnitt lesen |
| `<prefix>_list` | Seiten eines Bereichs auflisten |

Pro Vault registriert der Server diese vier Tools mit dem `toolPrefix` aus `_meta.json`. Fehlt das Feld, kommt der Präfix aus dem Ordnernamen. Alle tragen `readOnlyHint: true`. Ohne den Hinweis schiebt die Codex CLI die Aufrufe aus der read only Sandbox in eine Freigabe und bricht sie ab, weil niemand zustimmen kann.

Die Tool Beschreibungen sind absichtlich nur ein bis zwei Sätze lang, weil sie dauerhaft im Kontext liegen, einmal pro Vault. Die Rechercheregeln und der `searchHint` aus `_meta.json` stehen stattdessen einmal pro Server in den `instructions` der `initialize` Antwort.

### Suche

`searchDocs()` in `src/vault/vault.js` sucht im BM25 Index aus `src/vault/searchIndex.js` ([MiniSearch](https://github.com/lucaong/minisearch)). Ein Indexeintrag ist ein Abschnitt: der Introbereich und jede Überschrift von `##` bis `######`, mit den Feldern `title`, `heading`, `path` und `body`. Überschriften in Backtick und Tilde Fences zählen nicht. Jeder Abschnitt bekommt einen Locator `L<Startzeile>`, den `read` exakt auf dieselben Grenzen auflöst. Umlaute faltet der Index in Text und Query gleich (`ü` und `ue`, `ä` und `ae`, `ß` und `ss`).

Gerankt wird in zwei Stufen:
1. **Abschnitt**: BM25 Score mal dem Anteil der IDF Masse der Query, den der Abschnitt selbst abdeckt. Besteht die Überschrift nur aus Wörtern der Query (`## hasInvoicePlugin`), gibt es einen Boost.
2. **Datei**: bester Abschnitt mal dem Quadrat der IDF Abdeckung der ganzen Datei. So schlägt eine Datei mit dem seltenen Begriff eine Datei, die nur die häufigen Wörter oft enthält.

Wörter, die im Index fehlen, sucht ein zweiter Lauf unscharf und per Präfix. Ein Titel, der genau der Query entspricht, zählt doppelt, Seiten in Ordnern namens `sample`, `samples` oder `archiv` zählen halb. Die Query ist auf 300 Zeichen begrenzt.

`read` öffnet einen genannten Pfad direkt und liest nichts aus übersprungenen Ordnern. Symlinks im Pfad und die Schreibweise der Endung prüft `read` nicht, dafür bräuchte jeder Zugriff den Index. Gibt es den Pfad nicht, sucht `read` im Titelindex nach Seiten mit passendem Namen oder Titel: Ein Treffer wird direkt gelesen, mehrere kommen als Vorschläge zurück. Bereiche und Unterordner von `search`, `list` und `overview` prüft `isVaultFolder` nach denselben Regeln wie der Index und unterscheidet dabei Groß und Kleinschreibung.

### PDFs

`src/vault/pdfText.js` liest beim Start die Textschicht jedes PDFs mit pdfjs-dist und legt sie pro Seite als `pdfText.<Vaultordner>.<pdfjs Version>.json` in `DATA_DIR` ab. Spätere Starts lesen nur neue oder geänderte PDFs (Größe oder mtime), ohne `DATA_DIR` liest jeder Start alle. Der erste Start auf dem otris Vault mit 208 PDFs braucht dafür etwa 15 s.

Jede PDF Seite mit mindestens 50 Zeichen Text wird ein Abschnitt mit Locator `S<n>`. Teilt ein PDF mindestens die Hälfte seiner Folgen aus sechs Wörtern mit den Markdown Seiten des Vaults, Linkziele nicht mitgezählt, gilt es als Druckfassung: lesbar, aber nicht im Index. `read` mit `S<n>` liefert diese Seite. Ohne Locator kommt ein kurzes PDF ganz, ein langes als Titel, Seitenzahl und Seitenliste.

### Antwortformat

| Tool | Default | Grenze |
|---|---|---|
| `search` | 5 Treffer | `max_results` 1 bis 100 |
| `read` | 4000 Zeichen | `max_length` 200 bis 25000, kleinere Werte werden auf 200 angehoben |
| `list` | 50 Pfade | `max_results` 1 bis 500 |

Alle Tools antworten mit Klartext. `search` schreibt pro Treffer zwei Zeilen: den Pfad, darunter Locator, Überschrift und einen einzeiligen Ausschnitt von höchstens 160 Zeichen, Links nur als Text. `read` beginnt mit `Source: <url>`, wenn die Seite im Frontmatter eine Quelle hat, und wiederholt den Titel nicht. Mit `locator` oder `heading` kommt genau dieser Abschnitt. Ohne kommen kurze Seiten ganz, lange gekürzt mit einer Abschnittsliste, jeder Eintrag mit Locator (`L12 Überschrift`). Ab fünf Unterüberschriften steht über der Liste nur das Intro. `list` schreibt eine Pfadzeile pro Seite und am Ende einen Hinweis, wenn es mehr gibt. `overview` zeigt nur Ordner mit Seiten oder PDFs, ein reiner `assets` Ordner taucht nicht auf.

## Änderungsverlauf

Mit `DATA_DIR` vergleicht `src/vault/changeTracker.js` bei jedem Start die Markdown Seiten jedes Vaults mit dem Snapshot vom letzten Start und speichert neue, geänderte und entfernte Seiten samt Diffs unter `DATA_DIR/changes/<prefix>/`. Es bleiben die letzten 30 Einträge. `/changes.html` zeigt sie über `/api/<prefix>/changes`.

## Frontend

`public/chat/app.js` kann:
- **Schreibmaschine**: deckt den Text pro `requestAnimationFrame` auf. Das Tempo aus `public/chat/typewriter.js` passt sich an, die Anzeige liegt nie mehr als etwa 1 s hinter dem empfangenen Text. Markdown wird nur gerendert, wenn neuer Text sichtbar wird, das Endrendern mit Syntax Highlighting passiert einmal am Schluss. Mit `prefers-reduced-motion` erscheint der Text sofort.
- **Tool Block**: aufklappbarer Fortschritt, erst "Doku wird durchsucht...", am Ende "X Quellen durchsucht"
- **Auto Scroll**: stoppt, sobald man per Mausrad oder Touch hochscrollt, ein Button springt wieder ans Ende
- **Modus**: Schnell oder Gründlich, geht als `mode` mit
- **KI Kontingent**: Balken mit dem Rest aus `burn_rate`
- **Bug Report**: Overlay, schickt die letzten 10 Chat Nachrichten und das Client Log mit. Der Server hängt passende Serverlogzeilen an und schreibt alles als eine JSON Zeile nach `REPORTS_PATH`.
- **Session Status**: wechselnde Ladetexte bis "Bereit", dann blendet er sich aus
- **Antwort Timeout**: kommt 120 s lang nichts, gibt der Chat die Eingabe mit einer Fehlermeldung wieder frei
- **Markdown**: marked, highlight.js und DOMPurify

## Sicherheit

- **Prompt Injection**: System Prompt mit festen Regeln und Abwehr von Social Engineering
- **Tool Zugriff**: Codex Sandbox `read-only`, Websuche, Shell, Bildlesen, Subagenten und Goals aus. Der Agent liest nur über die docsvault Tools.
- **Rate Limiting**: pro IP für WebSocket und `/api`. Die IP aus `x-forwarded-for` zählt nur mit gesetztem `TRUST_PROXY`.
- **WebSocket**: Origin Prüfung, 16 KB Payload Limit, Heartbeat alle 30 s. Ein Fehler bei einer Nachricht stoppt weder die Warteschlange noch den Prozess.
- **XSS**: DOMPurify auf jeder Markdown Ausgabe, rohes HTML im Markdown wird escaped, `CSS.escape` in Selektoren
- **Fehler**: generische Meldungen an den Client, Details nur im Log
- **Bug Reports**: JSONL, nur angehängt, Kontext gekürzt und bereinigt
- **Auth**: optional per `API_TOKEN`. Der Vergleich läuft über SHA-256 Hashes in konstanter Zeit, auch bei unterschiedlicher Länge. Was ohne Token offen ist und wie Clients ihn schicken, steht in [installServer.md](installServer.md#sicherheit-und-auth).

Alle Umgebungsvariablen stehen in [installServer.md](installServer.md#umgebungsvariablen).

## Abhängigkeiten

| Paket | Zweck |
|---|---|
| `express` | HTTP Server |
| `ws` | WebSocket Server |
| `@openai/codex-sdk` | Codex Bridge |
| `@modelcontextprotocol/sdk` | MCP Server und Transporte |
| `zod` | Parameterschemas der Tools |
| `minisearch` | BM25 Volltextindex auf Abschnittsebene |
| `pdfjs-dist` | Textschicht der PDFs |

Im Browser laufen `marked` 12.0.2, `highlight.js` 11.9.0 und `DOMPurify` 3.2.4 aus `public/vendor/`. Die Seiten laden nichts von fremden Hosts, die CSP erlaubt nur `'self'`. Nach außen spricht allein Codex.

## Entwickeln

Lokal startest du den Server wie im [README](../README.md#lokal-starten).

```bash
npm test
npm run eval -- <Vault Ordner>
npm run deps:update -- @openai/codex-sdk zod
```

`npm test` startet `node --test`.

`npm run eval` stellt die Fragen aus `scripts/searchQueries.json` an die Suche und zeigt Platz 1, Top 3, Fehlgriffe und die mittlere Zeichenzahl von `search` und `read`. Fällt eine Frage, die nicht als `knownWeak` markiert ist, aus den Top 3, endet es mit Exit Code 1. Mit gesetztem `DATA_DIR` nutzt es den PDF Textcache.

`npm run deps:update` nimmt nur direkte Dependencies aus `package.json`, hebt sie gemeinsam auf `@latest` und führt danach `npm ls`, den Production Audit, die Tests und einen amd64 Image Build aus. Das Prüfimage wird auch nach einem fehlgeschlagenen Build wieder entfernt. Das Script committet und pusht nichts. Endet es erfolgreich, prüfst du `package.json` und `package-lock.json` und committest beide zusammen. Nie mit `--force` oder `--legacy-peer-deps` aktualisieren, sonst landet ein ungültiger Peer Dependency Baum still im Image.
