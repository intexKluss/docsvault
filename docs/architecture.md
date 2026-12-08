# docsvault: Architektur

Ein Node Prozess liefert Web Chat, MCP Server und die REST Endpunkte. Den Chat beantwortet ein einziger langlebiger `codex app-server`, den der Server als Kindprozess startet und nach einem Absturz neu startet. Jeder Chat hat einen Codex Thread, einen gespeicherten Verlauf und einen eigenen Arbeitsordner. Codex liest Doku und Arbeitsordner über einen MCP Endpunkt desselben Prozesses. Einen externen Tool Server gibt es nicht.

## Dateien

```
src/
  server.js                 Express und WebSocket Server, verdrahtet alles, lädt beim Start alle Vaults
  http/
    apiRoutes.js            /api/health, /api/vaults und Änderungsverlauf pro Vault
    workspaceRoutes.js      REST für die Arbeitsordner der Chats unter /api/chats
    mcpRoutes.js            /mcp, /sse, /messages und der Chat Endpunkt /mcp/chat/:mcpToken
    auth.js                 optionale Token Auth (API_TOKEN)
    env.js                  ganzzahlige Umgebungsvariablen mit Fallback
    httpError.js            Fehler mit Status und deutscher Meldung (httpError), generische Meldung
  chat/
    appServer.js            Kindprozess codex app-server, eine JSON Zeile pro Nachricht über stdio
    codexBridge.js          Handshake, Threads, Turns, Events und Neustart des app-server
    codexUsage.js           KI Kontingent aus den Rate Limits des app-server
    chatService.js          Chat auf Thread, Turns, Steer, Abbruch, Verlauf, Verteilung der Events
    chatSocket.js           WebSocket Protokoll v2, Warteschlange, Bug Report
    chatStore.js            Chats, Verlauf und Index unter DATA_DIR/chats
    rateLimiter.js          Rate Limits pro IP, RateLimiter für den WebSocket, createRateLimit für Express
    systemPrompt.js         System Prompt mit Regeln gegen Prompt Injection, fürs Antworten, für den Arbeitsordner und die Skills
    logBuffer.js            letzte Logzeilen für Bug Reports
  workspace/
    workspace.js            Pfadprüfung, Limits, Lesen, Schreiben und Löschen im Arbeitsordner
    workspacePdf.js         PDF Text für workspace_read in einem Kindprozess mit Zeit und Speicherlimit
  mcp/
    mcpHandler.js           MCP Server mit SSE, Streamable HTTP und Chat Endpunkt (createMcpServer)
    overview.js             <prefix>_overview
    search.js               <prefix>_search
    read.js                 <prefix>_read
    list.js                 <prefix>_list
    workspaceTools.js       workspace_list, workspace_read, workspace_write, workspace_delete
    checkTool.js            docsvault_check, reicht die Prüfung an den Worker weiter
    skillTool.js            docsvault_skill, liest beim Start die Skills aus codexSkills/ und SKILLS_DIR
    checkWorker.js          Worker Thread für die Prüfung
    scriptCheck.js          TypeScript Prüfung gegen die Typings aus TYPINGS_DIR
    toolShared.js           READONLY_TOOL und textContent für alle Tools
  vault/
    vaultRegistry.js        Vaults finden, _meta.json, toolPrefix, walkMarkdownTree()
    vault.js                Suchen, Lesen und Listen auf Dateiebene
    searchIndex.js          BM25 Index auf Abschnittsebene, Tokenizer, Umlaut Folding
    vaultCache.js           Bereiche, Titelindex und Suchindex pro Vault, gilt bis zum Neustart
    pdfText.js              PDF Text pro Seite (pdfjs-dist), Cache in DATA_DIR
    changeTracker.js        Änderungsverlauf mit Snapshot und Diffs in DATA_DIR
    lineDiff.js             Zeilendiff und Hunks für die Änderungsansicht
public/
  index.html                Startseite, Chat, beide Seitenleisten und Dateiviewer
  theme.js                  setzt Theme und gespeicherte Panelbreiten vor dem ersten Rendern
  chat/app.js               Hauptablauf: WebSocket Client, Chats, Senden, Status
  chat/page.js              Icons aus data-icon und Theme Button für alle Seiten (initPage)
  chat/usageRing.js         Statusring für Kontext und Kontingent im Header
  chat/api.js               hält den API Token, fetch mit Browser Schlüssel und Token (apiFetch)
  chat/browserKey.js        Browser Schlüssel in localStorage (getBrowserKey)
  chat/chatList.js          Chatliste in der Seitenleiste
  chat/turnView.js          Verlauf und Live Events einer Antwort
  chat/filePanel.js         Dateibaum in der rechten Seitenleiste
  chat/fileViewer.js        Viewer und Editor für eine Datei
  chat/upload.js            Upload, Drag and Drop, Einfügen, Anhang Chips
  chat/fileApi.js           Datei URL, Fehlermeldungen und Größen für den Arbeitsordner
  chat/markdownRenderer.js  Markdown zu HTML (marked und DOMPurify)
  chat/icons.js             alle SVG Icons, einheitlich mit Strichstärke 2
  chat/panelResize.js       Ziehgriffe für die Breite von Seitenleisten und Viewer
  changes.html              Änderungsansicht, Code in changes/
  help/                     Hilfe zum Verbinden der Coding Agents, Kapitel in help/chapters/
  style.css                 gemeinsames Styling, hell und dunkel
  workspace.css             Dateipanel, Viewer, Chips und Drop Overlay
scripts/
  searchEval.js             Suchprüfung (npm run eval)
  searchQueries.json        Fragen für die Suchprüfung
  updateDependencies.js     Dependency Update mit Prüfung (npm run deps:update)
test/                       Tests für node --test, gegliedert wie src/
docs/                       Anleitungen für Betrieb, MCP Clients und Vaults, Konventionen
codexSkills/                Skills für den Chat, je Ordner eine SKILL.md mit name und description
dockerEntrypoint.sh         räumt die Codex config.toml auf und startet den Server
```

## Ablauf

```
Browser ──WS v2──> chatSocket ──> ChatService ──> CodexBridge ──stdio──> codex app-server
   │                                  │                                      │ MCP pro Thread
   └─REST /api/chats/:id/...──> workspaceRoutes ─┐                           v
                                  ChatStore      ├──> workspace.js <── workspaceTools, checkTool <── POST /mcp/chat/:mcpToken
                            (DATA_DIR/chats)     ┘
```

- **CodexBridge** startet beim Serverstart genau einen `codex app-server` und startet ihn nach einem Absturz neu.
- **ChatService** bildet jeden Chat auf einen Codex Thread ab, startet Turns, reicht Nachrichten während einer laufenden Antwort per `turn/steer` weiter und bricht per `turn/interrupt` ab. Den Verlauf schreibt er über `ChatStore` nach `DATA_DIR`, die Events verteilt er an alle WebSockets desselben Browser Schlüssels.
- **MCP pro Thread**: Codex erreicht docsvault über `http://127.0.0.1:<PORT>/mcp/chat/<mcpToken>`. Der Token bestimmt Chat und Arbeitsordner. Dort gibt es die Vault Tools aller Vaults, `workspace_*`, `docsvault_skill` und `docsvault_check`. Welchen Bereich eine Frage braucht, entscheidet das Modell, die Suchindizes bleiben pro Vault getrennt. Der System Prompt listet dafür jeden Vault mit Name, Beschreibung und Toolnamen, das Modell nimmt pro Frage den passenden Bereich, bei Fragen über mehrere Produkte mehrere, und fragt nur bei echter Unklarheit nach.
- **Transport**: Dateien laufen über REST, alles andere über den WebSocket.

Externe MCP Clients gehen direkt auf `/mcp` oder auf `/sse` und `/messages` und sehen nur die Vault Tools und `docsvault_check`.

## Start

`src/server.js` lädt die Vault Registry, nach `toolPrefix` sortiert, und arbeitet die Vaults nacheinander ab: PDF Texte lesen, Suchindex bauen, Änderungsverlauf schreiben. Erst danach nimmt der HTTP Server Anfragen an, die erste Suche wartet also nie auf einen Indexaufbau. Ein gemessener Vault mit etwa 1800 Seiten braucht dafür 2 bis 8 Sekunden und rund 100 MB Heap. Index und Caches gelten bis zum Neustart, neue oder geänderte Doku sieht der Server erst danach. Vor dem `listen` baut `ChatStore` außerdem den Index der gespeicherten Chats. Danach startet `CodexBridge` den `codex app-server`, und `ChatService` räumt alte Chats auf.

Als Seite zählt überall dasselbe: Dateien mit kleiner Endung `.md`, keine Symlinks, nicht in übersprungenen Ordnern (`isSkippedDir`: Name beginnt mit `.` oder `_`, oder heißt `crawl` oder `node_modules`). PDFs sammelt derselbe Lauf mit. Registry, Suchindex, Titelindex, PDF Texte, `list`, `overview` und Änderungsverlauf nutzen dafür alle `walkMarkdownTree` aus `src/vault/vaultRegistry.js`. Unlesbare Unterordner überspringt er mit einer einmaligen Warnung im Log, nur ein unlesbarer Startordner ist ein Fehler.

## Chat Backend

`src/chat/appServer.js` startet den `codex app-server` als Kindprozess und spricht mit ihm JSON RPC ohne `jsonrpc` Feld, eine JSON Zeile pro Nachricht über stdin und stdout. Eine Nachricht mit `id` und `method` ist ein Server Request, mit `id` ohne `method` eine Antwort, ohne `id` eine Notification. Die IDs beginnen bei 0, deshalb prüft der Code immer `id !== undefined`. Unlesbare Zeilen und stderr landen ohne Terminalfarben als `[codex] …` im Log. `stop()` schließt stdin und beendet den Prozess nach 5 s hart. Neu starten kann `AppServer` nicht, das macht die Bridge.

`src/chat/codexBridge.js` hält genau einen `AppServer`. Ohne `CODEX_PATH` startet sie `node` mit `@openai/codex/bin/codex.js`, mit `CODEX_PATH` diese Datei direkt, jeweils mit `app-server --listen stdio://`, `-c web_search="disabled"`, `-c model_auto_compact_token_limit=<CODEX_AUTO_COMPACT_TOKENS>` (Standard 400000), `-c features.multi_agent_v2.disable_native_tools=true`, `-c features.multi_agent_v2.root_agent_usage_hint_text=""`, `-c skills.include_instructions=false`, `-c skills.bundled.enabled=false` und `--disable` für `shell_tool`, `unified_exec`, `view_image`, `multi_agent`, `goals`, `image_generation`, `apps`, `plugins`, `browser_use`, `computer_use`, `tool_suggest`, `skill_search`, `skill_mcp_dependency_install`, `sleep_tool` und `hooks`. `code_mode_host` bleibt an: Modelle mit `tool_mode: code_mode_only` wie `gpt-6.2-sol` rufen jedes Tool über `exec` im Code Mode auf, ohne Host bekommen sie gar keine Tools ("Code mode will fail closed"). Die Subagenten Tools (`spawn_agent`, `wait_agent`, `list_agents`, `send_message`, `followup_task`, `interrupt_agent` im Namespace `collaboration`) bringt bei diesen Modellen `multi_agent_version: v2` aus den Modellmetadaten mit, `--disable multi_agent` entfernt sie nicht. Das erledigt `features.multi_agent_v2.disable_native_tools`, ohne den Code Mode oder sonst etwas am Request zu ändern. Die Modellmetadaten bringen außerdem eine Rollenbeschreibung `<multi_agent_role>` mit, die `spawn_agent` und Co. anpreist. Ein leeres `root_agent_usage_hint_text` lässt sie weg, der kurze Hinweis `<multi_agent_mode>` (keine Subagenten ohne ausdrücklichen Wunsch) bleibt. Skills von Codex sind aus: Codex sammelt sonst die Skills aus `~/.agents/skills` des Hostnutzers, aus `CODEX_HOME/skills/.system` und aus `.agents/skills` unter dem `cwd` und listet sie im Prompt. Lesen könnte das Modell sie ohnehin nicht, dafür bräuchte es die Shell. `skills.include_instructions=false` nimmt die Liste aus dem Prompt, `skills.bundled.enabled=false` lässt die System Skills weg. Die eigenen Skills aus `codexSkills/` nennt stattdessen der System Prompt im Abschnitt SKILLS mit Name und Beschreibung, samt der Regel, den passenden Skill vor Recherche oder Code mit `docsvault_skill` zu lesen, einmal pro Chat. Ein Umbiegen von `HOME` wirkt unter Windows nicht, und `skills.config` schaltet nur einzelne `SKILL.md` Pfade ab, keine Ordner. `node_repl` kennt 0.167.0 nicht als Feature, ein unbekannter Name bei `--disable` ließe den app-server gar nicht erst starten. Das Environment ist `process.env` plus `127.0.0.1,localhost` in `NO_PROXY` und `no_proxy` und das getrimmte `API_TOKEN`.

**Handshake und Status:** `initialize` mit `clientInfo` docsvault und der Version aus `package.json`, dann `initialized`, `account/read` und `account/rateLimits/read`. Danach ist der Status `ready`. Fehlt der Login (`account: null` und `requiresOpenaiAuth`), stoppt die Bridge den Prozess und geht auf `error` mit "Die Anmeldung für den KI Chat fehlt oder ist abgelaufen. Bitte informiere einen Administrator." Das nächste `ensureThread` startet den Prozess neu und prüft den Login noch einmal, ein `codex login` wirkt also ohne Neustart des Servers. Scheitert nur das Lesen der Rate Limits, ist die Bridge trotzdem `ready` und `usageLimits` bleibt `null`. Jeder Statuswechsel (`starting`, `ready`, `restarting`, `error`) kommt als Event `status`. Requests während des Handshakes warten auf sein Ende, sonst wirft jeder Aufruf mit der Statusmeldung.

**Threads:** `ensureThread(chat)` gibt einen geladenen Thread sofort zurück, lädt einen bekannten per `thread/resume` mit `excludeTurns: true` und legt sonst einen per `thread/start` an. Fehlt der Rollout ("no rollout found", auch bei Threads ohne ersten Turn), startet sie einen neuen Thread und gibt dessen ID zurück. Beide Aufrufe bekommen dieselben Parameter: Modell aus `CODEX_MODEL` (Standard `gpt-6.2-sol`), `cwd` gleich dem leeren Ordner `codexCwd` unter `DATA_DIR` (ohne `DATA_DIR` `data/codexCwd`), den `server.js` beim Start anlegt, `approvalPolicy: 'on-request'`, `approvalsReviewer: 'user'`, `sandbox: 'read-only'`, den System Prompt mit allen Vaults als `developerInstructions`, den die Bridge einmal im Konstruktor baut, und den MCP Server `docsvault_chat` (siehe [MCP Chat Endpunkt](#mcp-chat-endpunkt)). Ohne `approvalsReviewer` würde ein Thread `approvals_reviewer` aus der `config.toml` erben und ein Codex Subagent statt der Bridge über Freigaben entscheiden. `unloadThread` schickt `thread/unsubscribe`, `deleteThread` schickt `thread/delete`.

**Turns:** `startTurn` schickt `turn/start` mit `clientUserMessageId`, Modell, `effort` (`low` bei `mode: 'fast'`, sonst `high`) und `summary: 'auto'`. Das Modell steht in jedem Turn, damit ein alter Thread nach einem Modellwechsel das aktuelle nimmt, und `effort` muss rein, weil der Thread sonst `model_reasoning_effort` aus der `config.toml` erbt. Der Text bekommt den Präfix `[SCHNELL]` oder `[GRÜNDLICH]`, dazu "Angehängt (im Arbeitsordner): a.js, bild.png (als Bild beigefügt)" und "Der Nutzer hat seit deiner letzten Antwort diese Dateien geändert: …". Jedes Bild geht zusätzlich als `localImage` mit absolutem Pfad mit. `steerTurn` schickt dieselben Teile ohne Präfix per `turn/steer` mit `expectedTurnId`. Scheitert der Steer, trägt der Fehler `stillActive`, und das ist nur `true`, wenn die Bridge den Turn noch als laufend kennt. `interruptTurn` schickt `turn/interrupt`, das Ende kommt als `turnCompleted` mit `interrupted`. Scheitert der Abbruch, wirft es "Die Antwort ließ sich nicht abbrechen. Bitte versuche es noch einmal." mit `stillActive` wie beim Steer. `attachments` (`{ path, absPath, isImage }`) und `changedFiles` (relative Pfade) sind immer Listen, notfalls leer.

**Events:** `onEvent(listener)` liefert diese Events:

```js
{ type: 'status', state, message }
{ type: 'usageLimits', windows }
{ type: 'turnStarted', threadId, turnId }
{ type: 'itemStarted', threadId, turnId, item }
{ type: 'itemDelta', threadId, turnId, itemId, kind: 'agentText'|'reasoning', delta, part }
{ type: 'toolProgress', threadId, turnId, itemId, message }
{ type: 'itemCompleted', threadId, turnId, item }
{ type: 'contextUsage', threadId, turnId, usedTokens, windowTokens }
{ type: 'turnCompleted', threadId, turnId, status: 'completed'|'interrupted'|'failed', durationMs, error: { message, kind? } | null }

item = { id, kind: 'agentText', phase, text }
     | { id, kind: 'reasoning', text }                // Summary Teile mit Leerzeile verbunden
     | { id, kind: 'tool', server, tool, arguments, status, result, structuredContent, error, durationMs }   // result: Texte aus content, structuredContent: wie vom Tool oder null, error: Meldung
     | { id, kind: 'compaction' }
```

`part` ist bei Reasoning der `summaryIndex`, bei Text immer 0. Bei `itemStarted` sind `text` leer und `result`, `error` und `durationMs` `null`. Nach einem Abbruch oder Absturz kommt für angefangene Items kein `itemCompleted`, und `durationMs` ist nach einem Absturz `null`. `turn/started`, die `item/*` Notifications für `agentMessage`, `reasoning`, `mcpToolCall` und `contextCompaction`, die Deltas, `item/mcpToolCall/progress`, `thread/tokenUsage/updated` (`last.totalTokens` und `modelContextWindow`) und `turn/completed` werden normalisiert weitergereicht. `userMessage` Items und alle anderen Notifications ignoriert die Bridge, mit `CODEX_DEBUG` loggt sie sie. `warning`, `configWarning`, `deprecationNotice`, `model/rerouted` und `thread/compacted` stehen immer im Log. `account/rateLimits/updated` ist ein Teilupdate: Fehlt ein Fenster, gilt das letzte. `usageLimits` kommt nur, wenn sich ein Fenster ändert. Die Fenster baut `buildUsageLimits` aus `src/chat/codexUsage.js`.

**Fehler:** Pro Turn zählt der erste `error` ohne `willRetry`, Wiederholungen landen nur im Log. Bei `failed` übersetzt `describeTurnError` den `codexErrorInfo`: Kontingent (`usageLimitExceeded`, `rateLimitExceeded`) mit `kind: 'limit'` und der Resetzeit des aufgebrauchten Fensters in Europe/Berlin, notfalls aus "try again at …", dazu Login, Verbindung, zu langer Chat und Überlast, sonst eine allgemeine Meldung. Meldet `mcpServer/startupStatus/updated` während eines Threads `failed` für `docsvault_chat`, wird der nächste gescheiterte Turn zu "Die KI erreicht die Doku gerade nicht." Dieselbe Meldung kommt, wenn `thread/start` oder `thread/resume` mit "required MCP servers failed to initialize" ablehnen. `ensureThread`, `startTurn`, `steerTurn` und `interruptTurn` werfen nur deutsche Meldungen für den Nutzer per `httpError`. `ensureThread` wirft 503, wenn die KI nicht bereit ist oder die Doku nicht erreicht, sonst 502. `startTurn` und `interruptTurn` werfen 502, `steerTurn` 409, auch wenn die KI gerade nicht bereit ist. Ein Codex Fehler steckt in `cause` und steht einmal mit Chat oder Thread ID im Log, ein Status wie fehlender Login nur bei seinem Wechsel. `unloadThread` und `deleteThread` werfen die Codex Fehler direkt.

**Absturz:** Endet der Prozess ungeplant, lehnt `AppServer` alle offenen Requests ab, jeder laufende Turn bekommt `turnCompleted` mit `failed` und "Die KI wurde neu gestartet, die laufende Antwort ist verloren. Bitte frag noch einmal.", die Liste der geladenen Threads wird geleert und der Status geht auf `restarting`. Der Neustart folgt nach 1, 2, 5, 10 und danach alle 30 s. Nach einem erfolgreichen Handshake beginnt die Reihe wieder bei 1 s. Der nächste Turn eines Chats lädt seinen Thread per `thread/resume` neu.

**Eigenes `CODEX_HOME`:** Codex liest `config.toml`, `AGENTS.md`, Hooks, `notify` und den Login aus `CODEX_HOME` (Standard `~/.codex`) und legt dort auch die Rollouts ab. Mit dem persönlichen `~/.codex` sieht jeder Chat Thread deshalb die eigenen MCP Server und die eigene `AGENTS.md`, und die Chats tauchen im eigenen Codex Verlauf auf. Abschalten lässt sich das pro Thread nicht sauber: `-c mcp_servers.<name>.enabled=false` geht verloren, weil die Thread Config `mcp_servers` ersetzt, und die globale `AGENTS.md` hat keinen Schalter. Docsvault bekommt deshalb ein eigenes `CODEX_HOME` mit eigenem Login. Im Container ist das das Volume unter `/home/node/.codex`. Lokal liegt es außerhalb des Repos, damit der Login nie in einem Docker Build Kontext landet. Einmalig so, der Ordner muss vorher existieren:

```powershell
mkdir $HOME/.docsvaultCodex
$env:CODEX_HOME = "$HOME/.docsvaultCodex"; npx codex login
$env:CODEX_HOME = "$HOME/.docsvaultCodex"; npm run dev
```

Den vorhandenen `auth.json` zu kopieren ist keine Lösung: Der ChatGPT Login rotiert den Refresh Token, die Kopie und das Original melden sich gegenseitig ab, sobald eine Seite den Token erneuert. Lädt ein Thread trotzdem eine fremde `AGENTS.md` oder einen fremden MCP Server, warnt die Bridge einmal im Log.

## Chat Ablauf

`src/chat/chatService.js` hält pro Chat höchstens einen laufenden Turn im Speicher, mit Thread, `turnId`, Modus, Startzeit, offenen Items und Kontextanteil. In `history.jsonl` landet ein Eintrag erst, wenn er fertig ist.

- **Verteilung:** `subscribe(listener)` gibt eine Abmeldefunktion zurück. `src/chat/chatSocket.js` meldet jeden Socket nach `hello` an und filtert selbst: Events ohne `keyHash` gehen an alle, `chat_*` an alle Sockets des Schlüssels, Turn Events nur an den Socket mit `openChatId === chatId`. `welcome`, `chat_opened` und `error` schickt der Socket direkt an den Anfragenden.
- **Fehler:** Erwartete Fehler wirft `ChatService` als `Error` mit `status` und deutscher Meldung. Der Socket schickt sie mit `chatId`, `clientMessageId` und `requestId` der Anfrage zurück. Fehler ohne `status` landen nur im Log, der Client bekommt die generische Meldung. Beim Start eines Turns gilt dasselbe: Die Meldung der Bridge landet im `turnEnd`, ein Fehler ohne `status` einmal als `[chat] <chatId> turn start failed` im Log und als generische Meldung im Verlauf.
- **Senden:** `sendMessage` prüft alles und trägt den Turn direkt nach dem Speichern der Nachricht ein, ohne dazwischen etwas zu awaiten. Scheitert das Speichern, bleibt kein Turn zurück. Im Status `starting` oder `restarting` lehnt es mit der Statusmeldung ab, im Status `error` läuft die Nachricht durch, damit `ensureThread` den Login neu prüft. Thread und Turn startet `ChatService` danach im Hintergrund, die Warteschlange des Sockets bleibt frei für `cancel`. Scheitert `ensureThread` oder `startTurn`, endet der Turn mit `failed` und der Meldung der Bridge. Solange die `turnId` fehlt, lehnen Nachschieben und Löschen mit "Einen Moment, die Antwort startet gerade." ab. Scheitert `steerTurn` mit `stillActive`, geht die Meldung der Bridge als Fehler zum erneuten Senden zurück, sonst startet ein neuer Turn.
- **Zuordnung:** Bridge Events finden ihren Turn über die `threadId`. Außer `turnStarted` zählen sie nur, wenn ihre `turnId` die des Turns ist. Ein spätes `turnCompleted` eines alten Turns beendet also keinen neuen Turn, dessen `turnId` noch fehlt.
- **Abbruch:** `cancel` schickt `interruptTurn`. Scheitert das und führt die Bridge den Turn nicht mehr als laufend, endet er lokal mit `interrupted`. Läuft er noch, wirft `cancel` die Meldung der Bridge mit Status 502, der Client bekommt `error` mit `chatId`.
- **Turnende:** Ein Turn endet genau einmal. `ChatService` nimmt ihn zuerst aus dem Speicher und schreibt danach, ein Schreibfehler blockiert den Chat also nicht.
- **Neustart der KI:** Bei `status` `restarting` enden alle laufenden Turns mit `failed` und "Die KI wurde neu gestartet, die laufende Antwort ist verloren. Bitte frag noch einmal.", auch solche, deren `turn/started` die Bridge nie gesehen hat.
- **Items:** `item_started` legt ein LiveItem an, Deltas hängen Text an. Ein neuer Reasoning Teil beginnt mit einer Leerzeile, der letzte Teil steht als `part` im LiveItem. `item_completed` schreibt den Eintrag und nimmt das Item aus dem Snapshot. Am Turnende schließt `ChatService` offene Items selbst ab, Text aus den Deltas, offene Tools als `failed`. `arguments` und `result` von Tools sind schon im LiveItem auf 2000 Zeichen gekürzt.
- **Kontext verloren:** Liefert `ensureThread` für einen Chat mit Thread eine neue ID, kommt die `notice` "Der bisherige Gesprächskontext ist verloren gegangen.", live als `item_completed`.
- **Dateien:** `notifyFileChange(..., 'agent')` speichert im laufenden Turn einen `fileChange`, `'user'` merkt den Pfad für `changedFiles` des nächsten Turns oder Nachschiebens, höchstens 50 Pfade. Beide senden `file_changed`.
- **Löschen:** erst `interruptTurn`, dann den Chat, dann `deleteThread`. Solange der Abbruch läuft, gilt der Chat als gelöscht, `sendMessage`, `openChat` und ein zweites `deleteChat` antworten mit 404, auch ein Nachschieben, dessen Steer gerade scheitert. Danach entfernt `ChatService` nur den eigenen Turn. Ein Turn, der schon endete, während sein Thread lud, ruft `startTurn` nicht mehr auf.
- **Aufräumen:** `start()` löscht Chats ohne laufenden Turn, deren `lastActiveAt` älter als 30 Tage ist, schickt dafür `chat_deleted` und wiederholt das alle 6 h. Ein gescheitertes `deleteThread` steht mit Thread ID im Log und wird beim nächsten Lauf wiederholt, bis zum Neustart des Servers. Alle 5 min entlädt es Threads ohne Turn, die 30 min ungenutzt waren. `lastActiveAt` setzen `open_chat`, jede angenommene Nachricht und jedes Turnende.
- **Bug Report:** braucht `hello`, übernimmt `chatId` nur für einen Chat des Schlüssels und filtert die Serverlogs auf Chat, Thread und Client ID plus `[server]` Zeilen. Ohne gültige `chatId` kommen nur die `[ws] client <id>` Zeilen des eigenen Sockets und `[server]` Zeilen mit. `logBuffer.js` kürzt jede Logzeile auf 500 Zeichen, ein Report bleibt so bei höchstens 150 Serverzeilen klein.
- **Logs:** Die Konsole ersetzt in jeder Logzeile `/mcp/chat/<mcpToken>` durch `/mcp/chat/<token>`, auch in Zeilen von Codex. Eine Freigabe loggt die Bridge ohne Toolargumente.

## Datenablage

Chats liegen unter `DATA_DIR/chats`, ohne `DATA_DIR` unter `data/chats` im Repo. `data/` steht in `.gitignore`, im Image gilt `/app/data`.

```
DATA_DIR/chats/
  <keyHash>/                  32 Hex Zeichen = sha256(Schlüssel).hex.slice(0, 32)
    <chatId>/                 randomUUID
      meta.json
      history.jsonl
      files/                  Arbeitsordner
```

### Browser Schlüssel

`public/chat/browserKey.js` erzeugt beim ersten Besuch 32 Bytes per `crypto.getRandomValues` und legt sie als base64url ohne Padding (43 Zeichen) in `localStorage.docsvaultKey` ab. Ist localStorage gesperrt, gilt der Schlüssel nur, solange die Seite offen ist. Der Browser schickt ihn im WebSocket mit `hello` und bei REST im Header `X-Docsvault-Key`. Der Server prüft `/^[A-Za-z0-9_-]{43}$/` und speichert nur den Hash.

### meta.json

Wird atomar geschrieben, erst in eine tmp Datei, dann per `renameSync`.

```json
{ "id": "uuid", "title": "Neuer Chat", "threadId": null,
  "mcpToken": "64 hex", "createdAt": "ISO", "lastActiveAt": "ISO" }
```

### history.jsonl

Eine Zeile pro Eintrag. Dieselben Einträge (HistoryEntry) gehen auch über den WebSocket.

```
user        { kind, id: clientMessageId, text, attachments: [{ path, isImage }], steered, at }
agentText   { kind, id: itemId, turnId, phase: 'commentary'|'final_answer'|null, text, at }
reasoning   { kind, id, turnId, text, at }
tool        { kind, id, turnId, server, tool, arguments, status: 'completed'|'failed', result, structuredContent, error, durationMs, at }
fileChange  { kind, id, turnId, path, change: 'created'|'updated'|'deleted', size, diff, at }
compaction  { kind, id, turnId, at }
notice      { kind, id, text, at }
turnEnd     { kind, turnId, status: 'completed'|'interrupted'|'failed', durationMs, contextPercent, error: { message, kind? } | null, at }
```

- `arguments`: String Werte der ersten Ebene werden auf 2000 Zeichen gekürzt.
- `result`: auf 2000 Zeichen gekürzt.
- `diff`: `{ lines, additions, deletions, truncated }` aus `buildHunks(diffLines(alt, neu), 400)` oder `null`.
- Zeilen, die kein Objekt mit String `kind` sind, überspringt das Lesen mit Warnung.
- Fehlt am Dateiende der Zeilenumbruch, etwa nach einem Absturz mitten im Schreiben, beginnt der nächste Eintrag auf einer neuen Zeile.

### Index, Aufräumen und Limits

`ChatStore` baut beim Start aus allen `meta.json` einen Index von `chatId` auf `{ keyHash, meta }` und von `mcpToken` auf `chatId`. Eine `meta.json`, die kein Objekt ist, deren `id` nicht dem Ordnernamen entspricht oder der `mcpToken` oder ein gültiges `lastActiveAt` fehlt, überspringt er mit Warnung. Der Ordner bleibt liegen, auch beim Aufräumen. Nutzereingaben werden nie zu Pfaden, Pfade entstehen nur aus Indexeinträgen.

Beim Start und alle 6 h löscht der Server jeden Chat ohne laufende Antwort, dessen `lastActiveAt` älter als 30 Tage ist, samt Codex Thread (`thread/delete`, bei einem Fehler erneut im nächsten Lauf) und leerer `keyHash` Ordner. Chatordner ganz ohne `meta.json`, etwa von einem abgebrochenen Anlegen, merkt sich `loadIndex` mit Warnung, der erste Lauf nach dem Start löscht sie. `lastActiveAt` setzen `open_chat`, jede gesendete Nachricht und jedes Turnende.

| Limit | Wert |
|---|---|
| Chats pro Schlüssel | 200, danach "Du hast schon 200 Chats. Lösche alte Chats, um neue anzulegen." |
| Datei | 10 MB |
| Arbeitsordner | 50 MB und 500 Dateien pro Chat |

### Pfade im Arbeitsordner

`src/workspace/workspace.js` prüft jeden Pfad, egal ob er per REST oder MCP kommt:
- Backslash wird zu `/`. Erlaubt sind 1 bis 300 Zeichen und höchstens 5 Segmente.
- Jedes Segment passt auf `/^[\p{L}\p{N} ._()\[\]+@,'&=!#$%~-]{1,100}$/u`. Verboten sind `.`, `..`, ein Ende auf `.` oder Leerzeichen und Windows Gerätenamen (`con prn aux nul com1-9 lpt1-9`).
- Ein führendes `/` und Laufwerksbuchstaben sind verboten.
- `resolve(workspaceDir, ...segments)` muss mit `workspaceDir + sep` beginnen.
- Jede vorhandene Pfadstufe ab `workspaceDir` wird per `lstatSync` geprüft, ein Symlink wird abgelehnt. Das Listing überspringt Symlinks.
- Das Gesamtlimit zählt die neue Größe minus die alte Größe einer überschriebenen Datei.

Fehler tragen eine deutsche Meldung und `status`: 400 für ungültige Pfade, auch Symlinks und Pfade durch eine Datei, 404 für fehlende Dateien beim Lesen und Löschen, 413 für die Limits.

## WebSocket Protokoll v2

Bis ein gültiges `hello` da ist, ignoriert der Server alles andere. Ein ungültiger Schlüssel bekommt `error` und wird mit `close(4001)` getrennt. Bei `protocol !== 2` kommt "Bitte lade die Seite neu, der Server wurde aktualisiert." Nach `hello` bekommen Nachrichten, die kein Objekt mit String `type` sind, `Ungültiges JSON` zurück, vorher bleiben sie wie alles andere ohne Antwort. Das Payload Limit liegt bei 64 KB, pro Verbindung warten höchstens 20 Nachrichten, der Heartbeat läuft alle 30 s. Ein kaputter Frame, etwa über 64 KB, unmaskiert oder mit ungültigem UTF-8, trennt nur diesen Client per `terminate()`, der Prozess läuft weiter.

### Client an Server

```js
{ type: 'hello', protocol: 2, key }
{ type: 'create_chat', requestId }
{ type: 'open_chat', chatId }
{ type: 'rename_chat', chatId, title }                  // getrimmt, 1 bis 80 Zeichen
{ type: 'delete_chat', chatId }
{ type: 'message', chatId, clientMessageId, text, mode: 'fast'|'thorough', attachments: [path] }   // höchstens 10 Pfade
{ type: 'cancel', chatId }
{ type: 'report', description, chatContext, clientLog, chatId }
```

### Server an Client

```js
{ type: 'welcome', protocol: 2, vaults: [{ toolPrefix, name, description, crawledAt }], chats: [ChatSummary], aiStatus: { state, message }, usageLimits }
{ type: 'ai_status', state: 'starting'|'ready'|'restarting'|'error', message }
{ type: 'usage_limits', windows: [UsageWindow] }      // nur bei Änderung
{ type: 'chat_created', requestId, chat }
{ type: 'chat_updated', chat }                          // Titel, lastActiveAt, running
{ type: 'chat_deleted', chatId }
{ type: 'chat_opened', chat, history: [HistoryEntry], live: { turnId, mode, startedAt, contextPercent, items: [LiveItem] } | null }   // history: die letzten 500 Einträge
{ type: 'turn_started', chatId, turnId, mode, startedAt }
{ type: 'user_message', chatId, entry }                 // user Eintrag, bestätigt auch die clientMessageId
{ type: 'item_started', chatId, item: LiveItem }
{ type: 'item_delta', chatId, itemId, kind: 'agentText'|'reasoning', delta, part }
{ type: 'tool_progress', chatId, itemId, message }
{ type: 'item_completed', chatId, entry }               // agentText, reasoning, tool, compaction
{ type: 'context_usage', chatId, contextPercent, usedTokens, windowTokens }   // wenn sich contextPercent während des Turns ändert
{ type: 'file_changed', chatId, source: 'agent'|'user', path, change, size, diff }
{ type: 'turn_completed', chatId, entry }               // turnEnd
{ type: 'error', message, chatId?, clientMessageId?, requestId?, source? }   // IDs der Anfrage, source: 'report' beim Bug Report
{ type: 'report_saved' }
```

- `ChatSummary = { id, title, createdAt, lastActiveAt, running }`, `chats` in `welcome` nach `lastActiveAt` sortiert, neuester zuerst
- `LiveItem = { id, turnId, kind: 'agentText'|'reasoning'|'tool'|'compaction', phase, server, tool, arguments, text, part }`
- `HistoryEntry` wie in `history.jsonl`, siehe [Datenablage](#datenablage).
- `usageLimits` ist `{ windows: [UsageWindow] }` oder `null`, solange die Bridge keine Rate Limits kennt.
- `UsageWindow = { name, remainingPercent, resetsAt }` in der Reihenfolge `primary`, dann `secondary` aus den Codex Rate Limits, ein fehlendes Fenster fällt weg. `name` ist "5 h" bei 300 Minuten, "Woche" bei 10080 und sonst "<n> h". `remainingPercent` ist eine ganze Zahl von 0 bis 100, `resetsAt` ein ISO String oder `null`.
- `usedTokens` und `windowTokens` in `context_usage` sind `last.totalTokens` und `modelContextWindow` aus `thread/tokenUsage/updated`.

Ist `part` eines Reasoning Deltas größer als der letzte Teil, steht vor dem Delta eine Leerzeile. Der Snapshot in `live` und der Client setzen das gleich um.

### Verteilung

- `usage_limits` und `ai_status` gehen an alle Sockets.
- `chat_created`, `chat_updated` und `chat_deleted` gehen an alle Sockets desselben Schlüssels.
- Die Turn Events von `turn_started` bis `turn_completed` und `file_changed` gehen nur an Sockets dieses Schlüssels, die den Chat offen haben.
- Die direkte Antwort auf eine Anfrage, also `chat_opened`, `error` und `report_saved`, geht nur an den anfragenden Socket.

`RATE_LIMIT_PER_MIN` zählt `message`, `create_chat`, `rename_chat`, `delete_chat` und `report` pro `req.ip`. `open_chat` und `cancel` haben einen eigenen Zähler von 120 pro Minute, damit schnelles Chatwechseln nicht sperrt, ein Fluten aber schon. Der Server setzt dafür den Prototyp des Upgrade Requests auf `app.request`, wie Express es bei jedem HTTP Request macht. Mit `TRUST_PROXY` gilt so dieselbe Regel wie für REST, ein gefälschtes `X-Forwarded-For` vor dem vertrauten Proxy zählt nicht.

### Ablauf einer Nachricht

1. Der Server prüft Text, Länge (`MAX_MESSAGE_LENGTH`, Standard 20000), ob die Anhänge im Arbeitsordner liegen, und ob die KI `ready` ist. Bei einem Fehler kommt `error` mit `clientMessageId`, gespeichert wird nichts.
2. Läuft schon eine Antwort mit bekannter `turnId`, geht die Nachricht per `turn/steer` hinein, danach wird `user` mit `steered: true` gespeichert und `user_message` gesendet. Ist die `turnId` noch unbekannt, kommt "Einen Moment, die Antwort startet gerade." Scheitert der Steer, weil die Antwort gerade endet, startet eine neue Antwort, sonst kommt `error`. Eine Warteschlange gibt es nicht.
3. Ohne laufende Antwort:
   1. Erreichen die laufenden Antworten `MAX_SESSIONS`, kommt "Gerade sind sehr viele Anfragen unterwegs. Versuch es gleich noch einmal."
   2. `user` speichern, `user_message` senden, `chat_updated` mit `running: true`.
   3. Die erste Nachricht setzt den Titel (erste Zeile, 60 Zeichen).
   4. Thread sicherstellen. Die `threadId` wird gespeichert, bevor `turn/start` läuft.
   5. Turn starten. Scheitert der Start, kommen `turnEnd` mit `failed` und `turn_completed`.
4. Die `turnId` kommt aus `turn/started` oder aus der Antwort auf `turn/start`, je nachdem, was zuerst eintrifft. Ein `cancel` ohne bekannte `turnId` wird gemerkt und ausgeführt, sobald sie da ist.
5. Öffnet jemand einen Chat, dessen Verlauf ohne abschließendes `turnEnd` endet, und läuft keine Antwort, hängt der Server `turnEnd` mit `interrupted` an: "Die Antwort wurde durch einen Neustart des Servers unterbrochen."

## REST Arbeitsordner

`src/http/workspaceRoutes.js` hängt nach `createApiRouter` in `server.js`. Der Browser Schlüssel kommt im Header `X-Docsvault-Key`. Weil das ein eigener Header ist, braucht jeder fremde Aufruf einen CORS Preflight, damit ist CSRF ausgeschlossen. `API_TOKEN` und `apiRateLimit` greifen über die vorhandene `/api` Middleware.

| Methode und Pfad | Body | Antwort |
|---|---|---|
| `GET /api/chats/:chatId/files` | | `200 { files: [{ path, size, type: 'image'\|'pdf'\|'file' }], usedBytes, maxBytes }` |
| `GET /api/chats/:chatId/files/*path` | | Rohbytes, Content Types siehe unten |
| `PUT /api/chats/:chatId/files/*path` | Rohbytes, der Editor schickt `text/plain; charset=utf-8` | `200 { change }`, danach `notifyFileChange(..., 'user')` |
| `POST /api/chats/:chatId/uploads?name=<Dateiname>` | Rohbytes | `201 { file: { path, size, type } }`, Name bereinigt, auf 90 Zeichen gekürzt, ohne ein Zeichen außerhalb der BMP zu teilen, und eindeutig (`bericht (2).pdf`), danach `notifyFileChange` |
| `DELETE /api/chats/:chatId/files/*path` | | `200 { change }`, danach `notifyFileChange` |

- Ungültiger Schlüssel: `401 { error: 'Kein gültiger Schlüssel.' }`. Fremder oder unbekannter Chat: `404`.
- Fehler kommen als `{ error }` mit der deutschen Meldung aus `workspace.js`. Die englischen Meldungen von Express bildet die Route ab: ein unbekanntes `Content-Encoding` gibt 415 „Diese Kodierung des Uploads wird nicht unterstützt.“, ein nicht dekodierbares `%` in der Adresse 400 „Ungültige Zeichen in der Adresse.“
- Body Parser ist `express.raw({ type: function () { return true; }, limit: MAX_FILE_BYTES })`. Zu große Dateien ergeben 413 "Datei zu groß (max. 10 MB)", ein voller Chat 413 "Arbeitsordner voll (max. 50 MB pro Chat)" oder "Arbeitsordner voll (max. 500 Dateien pro Chat)".
- `?name=` beim Upload muss ein String sein, ein doppelter Parameter kommt von Express als Array.
- Express 5 liefert `*path` als Array, die Route verbindet es mit `/`.

Content Types bei `GET .../files/*path`:
- Text, also keine NUL Bytes in den ersten 8000 Bytes und gültiges UTF-8, dazu `.svg` und `.html`: `text/plain; charset=utf-8`
- Bilder (`png jpg jpeg gif webp`): `image/*`
- PDFs: `application/pdf`
- sonst `application/octet-stream`
- immer `X-Content-Type-Options: nosniff` und `Cache-Control: no-store`
- mit `?download=1` zusätzlich `Content-Disposition: attachment; filename*=UTF-8''…`

## MCP Chat Endpunkt

`POST /mcp/chat/:mcpToken` bedient nur den `codex app-server`:
1. Nur Loopback (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`), sonst 403.
2. Token per `chatStore.findChatByMcpToken` auflösen, sonst 404.
3. Zustandslos wie `/mcp`. `GET` und `DELETE` liefern 405.

`createMcpServer(vaultRegistry, chat)` registriert die Vault Tools pro Vault und immer `docsvault_check`. `chat` fehlt bei `/mcp` und `/sse`, sonst ist es `{ id, workspaceDir, notifyFileChange(change) }`, und dann kommen die `workspace_*` Tools und `docsvault_skill` dazu.

Die Bridge gibt jedem Thread genau einen MCP Server mit: `docsvault_chat` mit der URL `http://127.0.0.1:<PORT>/mcp/chat/<mcpToken>` und `required: true`, bei gesetztem `API_TOKEN` zusätzlich `bearer_token_env_var: 'API_TOKEN'`. Der Token steckt im Pfad, nicht in einem Header. `127.0.0.1` und `localhost` stehen immer in `NO_PROXY`, damit ein gesetzter `HTTP_PROXY` den Aufruf samt Token nicht umleitet.

Weitere Einträge unter `[mcp_servers]` in der `config.toml` lädt Codex zusätzlich. `dockerEntrypoint.sh` entfernt deshalb beim Start jeden `[mcp_servers.docsvault]` Block aus `/home/node/.codex/config.toml`. Wer lokal mit `npm run dev` startet, sollte in `~/.codex/config.toml` keinen docsvault Eintrag haben, sonst sieht der Chat die Tools doppelt. Lokal lädt jeder Thread außerdem die übrigen MCP Server, Hooks und die `AGENTS.md` aus dem eigenen `CODEX_HOME`, im Container ohne `config.toml` gibt es das nicht.

Warum über HTTP im selben Prozess:
- Der Index liegt schon im Speicher. Ein eigener MCP Prozess müsste ihn noch einmal bauen.
- `required = true` lässt eine Antwort scheitern, wenn der Server nicht erreichbar ist, statt ohne Doku zu antworten. Dann lehnt schon `thread/start` oder `thread/resume` ab ("required MCP servers failed to initialize"), und der Chat meldet, dass die Doku nicht erreichbar ist.

| Tool | Eingabe | Ausgabe |
|---|---|---|
| `workspace_list` | keine | eine Zeile pro Datei (`pfad  12,3 KB`), am Ende `3,2 MB von 50 MB belegt`. Leer: "Der Arbeitsordner ist leer." |
| `workspace_read` | `path` bis 300 Zeichen, `offset` als Zeile ab 1, `limit` als Zahl der Zeilen, beide auf ganze Zahlen ab 1 geklemmt | Text roh, höchstens 60000 Zeichen, sonst bis zur letzten ganzen Zeile und `[Gekürzt bei Zeile N von M, mit offset weiterlesen]`. Ist schon die erste Zeile länger, kommen ihre ersten 60000 Zeichen und `[Zeile N ist länger als 60.000 Zeichen und wurde gekürzt, mit offset N+1 weiterlesen]`, der Rest dieser Zeile ist nicht lesbar. Hinter dem Ende: "Die Datei hat nur M Zeilen." beziehungsweise "nur eine Zeile." PDFs als Seitentexte mit `--- Seite n ---`, höchstens 500 Seiten. Hört das Lesen eines PDFs vorher auf, fehlt `von M`. Bilder: "Bilder sehe ich nur, wenn der Nutzer sie an eine Nachricht anhängt." Binär: "Binärdatei, nicht lesbar." |
| `workspace_write` | `path`, `content` bis 1000000 Zeichen | "Gespeichert: a.js (neu, 1234 Bytes)" oder "Gespeichert: a.js (+3 −1 Zeilen)", meldet die Änderung per `notifyFileChange` |
| `workspace_delete` | `path` | "Gelöscht: a.js", meldet die Änderung per `notifyFileChange` |
| `docsvault_skill` | `name` bis 100 Zeichen, die Beschreibung nennt die gültigen Namen | Text der `SKILL.md` ohne Frontmatter. Sonst `Unbekannter Skill "x". Gültig sind: docsSearch.` Die Skills liest `skillTool.js` einmal beim Start aus `codexSkills/*/SKILL.md` und, falls gesetzt, aus `SKILLS_DIR/*/SKILL.md`, ein neuer Skill braucht einen Neustart. |
| `docsvault_check` | extern `code` bis 200000 Zeichen, im Chat genau eins von `code` und `path` | `2 Fehler in rechnung.js` plus höchstens 50 Zeilen wie `Zeile 12, Spalte 9: <TS Meldung> (TS2551)`, danach `… und N weitere`. Sonst "Keine Fehler in rechnung.js." Dazu `structuredContent: { errorCount }`. Ohne Typings: "Keine DOCUMENTS Typings eingebunden. TYPINGS_DIR fehlt, existiert nicht oder enthält keine .d.ts Dateien." |

Die Beschreibungen sind englisch und kurz, die Ausgaben deutscher Klartext. `workspace_list`, `workspace_read`, `docsvault_skill` und `docsvault_check` tragen `readOnlyHint: true` und `openWorldHint: false`. `workspace_write` und `workspace_delete` tragen ehrlich `readOnlyHint: false`, `destructiveHint: true` und `openWorldHint: false`, Codex verlangt dafür eine Freigabe. Die Threads laufen deshalb mit `approvalPolicy: 'on-request'` und `approvalsReviewer: 'user'`, auch bei `thread/resume`. Die Freigabe kommt als Server Request `mcpServer/elicitation/request`. Die Bridge antwortet `{ action: 'accept', content: null, _meta: null }` nur bei `serverName === 'docsvault_chat'` und `_meta.codex_approval_kind === 'mcp_tool_call'`, alles andere lehnt sie ab.

## Arbeitsordner und docsvault_check

`src/http/workspaceRoutes.js` prüft für jede Route unter `/api/chats/:chatId` zuerst den Browser Schlüssel und sucht den Arbeitsordner über `chatStore.workspaceDir`. Erst danach liest `express.raw` einen Body. Alle Dateizugriffe laufen über `src/workspace/workspace.js`. Deren Fehler mit `.status` gehen mit Status und Meldung als `{ error }` raus, alles andere als 500 mit Logzeile. Bilder und PDFs bekommen ihren Content Type nach der Endung, gültiger Text immer `text/plain`, auch HTML und SVG. Nach Speichern, Hochladen und Löschen meldet die Route die Änderung per `chatService.notifyFileChange(keyHash, chatId, change, 'user')`. Uploads zählen wie jeder Aufruf unter `/api` gegen `API_RATE_LIMIT_PER_MIN`. Nur die Dateiliste `GET /api/chats/:chatId/files` zählt dort nicht, weil jeder Chatwechsel sie lädt. Sie hat wie `open_chat` einen eigenen Zähler von 120 pro Minute und IP.

Direkt vor dem Schreiben prüft `writeWorkspaceFile`, ob der Chatordner über `files/` noch existiert, und legt höchstens `files/` und Ordner darunter an. Ein Upload, ein Speichern oder ein `workspace_write`, das erst nach dem Löschen des Chats ankommt, bekommt 404 „Chat nicht gefunden.“ und legt den Chatordner nicht neu an. `deleteWorkspaceFile` entfernt nach der Datei alle Ordner, die dadurch leer werden, bis vor `files/`.

Den Diff einer Änderung baut `buildHunks` aus `src/vault/lineDiff.js` mit höchstens 400 Zeilen. Jede Diffzeile ist auf 500 Zeichen gekürzt, gekürzte enden auf ` …`. Passt ein Hunk nicht mehr ganz hinein, kommen seine ersten Zeilen und `truncated: true`, eine neue lange Datei zeigt also ihren Anfang.

`handleChatMcpPost` nimmt eine Anfrage nur an, wenn Socket Adresse und `req.ip` beide Loopback sind. Mit `TRUST_PROXY` hinter einem Proxy auf demselben Host bleibt eine weitergeleitete Anfrage so draußen, obwohl ihr Socket auf `127.0.0.1` zeigt. Der Token führt über den Index des `ChatStore` zum Chat, jeder Chat bekommt alle Vaults. Ältere Chats haben noch `vault` in der `meta.json`, das Feld liest niemand mehr. Schreiben und Löschen per MCP meldet der Endpunkt mit `source 'agent'`.

Die `workspace_*` Tools und `docsvault_check` werfen bei einem Fehler. Das MCP SDK macht daraus eine Toolantwort mit `isError` und der deutschen Meldung. `workspace_read` liest PDFs über `readWorkspacePdf` aus `src/workspace/workspacePdf.js` in einem eigenen Kindprozess, damit ein präpariertes PDF den Server weder anhält noch seinen Speicher füllt. Der Kindprozess nutzt `extractPdfPages` aus `src/vault/pdfText.js`, dieselbe Funktion, die beim Start die PDFs der Vaults im Serverprozess liest. Er liest höchstens 500 Seiten, danach steht `--- Ab Seite 501 nicht gelesen, das PDF hat N Seiten ---` im Text, und hört nach der Seite auf, mit der `offset`, `limit` und die 60000 Zeichen der Antwort erfüllt sind. Nach 10 s beendet ihn der `timeout` von `fork`. Ein Worker im Kindprozess beendet ihn ab 512 MB RSS, denn pdf.js hält entpackte Streams außerhalb des V8 Heaps, wo `--max-old-space-size` nicht greift. Jeder Aufruf startet einen neuen Kindprozess, das kostet etwa 0,5 s. Scheitert das Lesen, antwortet das Tool „Das PDF ist nicht lesbar.“ und der Grund steht einmal als `[workspace] <chatId> <pfad> pdf not readable: …` im Log, so landet er auch im Bug Report des Chats. Ein PDF mit 30000 Seiten liest `workspace_read` mit `limit: 1` so in etwa 0,5 s statt in 96 s mit blockiertem Server, ein Stream, der auf 1 GB entpackt, endet nach etwa 1,3 s bei rund 460 MB statt 3,1 GB.

`docsvault_check` liegt in `src/mcp/scriptCheck.js` und baut pro Prüfung ein neues TypeScript Programm aus allen `*.d.ts` in `TYPINGS_DIR` und dem Code als virtuelle Datei. Lib und Typings liest ein eigener `CompilerHost` einmal pro `TYPINGS_DIR` und behält die `SourceFile`s bis zum Neustart. Neue Typings brauchen also einen Neustart. Ohne Typings, auch bei leerem Ordner, antwortet das Tool mit „Keine DOCUMENTS Typings eingebunden. TYPINGS_DIR fehlt, existiert nicht oder enthält keine .d.ts Dateien.“

Die Optionen entsprechen `jsconfig.json`, dazu kommen ausdrücklich `strict: false` und `noResolve: true`. TypeScript 6 schaltet `strict` sonst ein, und auf 60 echten Scripts kamen damit rund 380 zusätzliche Funde wie implizite `any` Parameter und `unknown` in `catch`. `noResolve` hält `/// <reference path>` und `require` auf Dateien draußen, sonst könnte geprüfter Code beliebige `.d.ts`, `.js` oder `.json` Dateien des Servers laden und deren Typen in den Fehlermeldungen zeigen. `declare module` aus den Typings, etwa `toolbox8.Configuration`, funktioniert weiter. Ignoriert werden zwei Codes:
- 1108: `return` auf oberster Ebene, in Server Scripts vieler Plattformen erlaubt
- 2307: `require` auf Scriptmodule, die es nur auf dem Server gibt, etwa `gadgetAPI.module.gadgetAPI`, `aiToolkit` oder `toolbox/lib/toolbox8.Configuration`

Fehlende Namen aus `//#import` Scripts und Scriptparametern sowie Mappenfelder, die `fileTypes.d.ts` nicht kennt, meldet die Prüfung weiter. Dahinter kann ein echter Tippfehler stecken. Browsercode meldet fehlende DOM Globals wie `document`, weil das Profil wie `jsconfig.json` ohne DOM Lib prüft.

Die Prüfung läuft in einem Worker Thread aus `src/mcp/checkWorker.js`, den `checkTool.js` beim ersten Aufruf startet und danach behält, samt geladenen Typings. Prüfungen laufen nacheinander, `env: SHARE_ENV` lässt den Worker das aktuelle `TYPINGS_DIR` sehen. Braucht eine Prüfung länger als 5 s oder mehr als 512 MB Heap, beendet `checkTool.js` den Worker und meldet „Die Prüfung brauchte zu lange oder zu viel Speicher und wurde abgebrochen.“ Die nächste Prüfung startet einen neuen Worker. Code ist auf 200000 Zeichen begrenzt, weil die Dauer mit der Zahl gleicher Deklarationen quadratisch wächst: 4700 Zeilen `var a0 = context.file.getFieldValue("x");` (200000 Zeichen) brauchen mit den echten Typings etwa 2,5 s, 488000 Zeichen brauchten 16 s und hielten vorher den ganzen Server an.

Mit den echten Typings (49 Dateien, 2,3 MB) braucht die erste Prüfung samt Start des Workers etwa 530 ms, jede weitere 10 bis 20 ms. 60 echte Scripts brauchten im Schnitt 13 ms und höchstens 93 ms.

## MCP

Die Tools liegen in `src/mcp/` und sind für externe Clients auf zwei Wegen erreichbar:
1. **Streamable HTTP** (`/mcp`): Standard für externe Clients wie Codex CLI und Claude Code. Zustandslos, jeder POST bekommt einen frischen MCP Server. `GET` und `DELETE` auf `/mcp` liefern 405.
2. **SSE** (`/sse` und `/messages`): alter Transport für Clients ohne Streamable HTTP. Höchstens `MAX_SSE_SESSIONS` Verbindungen gleichzeitig (Standard 100), darüber gibt es 503.

Der Web Chat nutzt den eigenen [MCP Chat Endpunkt](#mcp-chat-endpunkt).

| Tool | Zweck |
|---|---|
| `<prefix>_overview` | Bereiche des Vaults, mit `section` deren Unterordner |
| `<prefix>_search` | Abschnitte finden |
| `<prefix>_read` | Seite oder Abschnitt lesen |
| `<prefix>_list` | Seiten eines Bereichs auflisten |
| `docsvault_check` | JavaScript Code gegen die Typings aus `TYPINGS_DIR` prüfen, extern nur mit `code` |

Pro Vault registriert der Server die vier Vault Tools mit dem `toolPrefix` aus `_meta.json`. Fehlt das Feld, kommt der Präfix aus dem Ordnernamen. `docsvault_check` gibt es einmal pro Server. Alle tragen `readOnlyHint: true`. Ohne den Hinweis schiebt die Codex CLI die Aufrufe aus der read only Sandbox in eine Freigabe und bricht sie ab, weil niemand zustimmen kann.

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

Die Schemas lehnen keinen Wert wegen seiner Größe ab, die Grenze steht nur in der Beschreibung. Ein Modell, das `max_length: 26000` schickt, bekommt 25000 Zeichen statt eines Validierungsfehlers.

Alle Tools antworten mit Klartext. `search` schreibt pro Treffer zwei Zeilen: den Pfad, darunter Locator, Überschrift und einen einzeiligen Ausschnitt von höchstens 160 Zeichen, Links nur als Text. `read` beginnt mit `Quelle: <url>`, wenn die Seite im Frontmatter eine Quelle hat, und wiederholt den Titel nicht. Mit `locator` oder `heading` kommt genau dieser Abschnitt. Ohne kommen kurze Seiten ganz, lange gekürzt mit einer Abschnittsliste, jeder Eintrag mit Locator (`L12 Überschrift`). Ab fünf Unterüberschriften steht über der Liste nur das Intro. `list` schreibt eine Pfadzeile pro Seite und am Ende einen Hinweis, wenn es mehr gibt. `overview` zeigt nur Ordner mit Seiten oder PDFs, ein reiner `assets` Ordner taucht nicht auf.

## Änderungsverlauf

Mit `DATA_DIR` vergleicht `src/vault/changeTracker.js` bei jedem Start die Markdown Seiten jedes Vaults mit dem Snapshot vom letzten Start und speichert neue, geänderte und entfernte Seiten samt Diffs unter `DATA_DIR/changes/<prefix>/`. Es bleiben die letzten 30 Einträge. `/changes.html` zeigt sie über `/api/<prefix>/changes`.

## Frontend

`index.html` lädt nur `chat/app.js` als ES Modul, alle anderen Module sind Imports davon. `changes.html` lädt `changes/changes.js`, die Hilfe `help/help.js`, beide importieren die gemeinsamen Module aus `chat/`. Es gibt keinen Build, Bibliotheken kommen aus `public/vendor/`. Vorher setzt `theme.js` im `<head>` synchron `data-theme` aus `localStorage.theme`, damit nichts flackert. Das klappt ohne `'unsafe-inline'` in der CSP, `changes.html` und die Hilfe binden es genauso ein. Die Regeln für Header, Variablen, Buttons, Icons und Theme stehen in [conventions.md](conventions.md#frontend).

- `app.js`: Hauptablauf mit API Token, Browser Schlüssel, Schlüsselhinweis, WebSocket, Chatliste, Senden, Steer, Abbruch, Status, Statusring und Bug Report.
- `page.js`: `initPage()` setzt in jedes Element mit `data-icon="SVG_…"` das Icon aus `icons.js` und verdrahtet `#btn-theme`. Der Button zeigt die Sonne im dunklen und den Mond im hellen Design, `title` und `aria-label` heißen "Helles Design" oder "Dunkles Design". `app.js`, `changes.js` und `help.js` rufen es als Erstes auf.
- `chatList.js`: `renderChatList(listEl, chats, activeChatId)` gruppiert nach Heute, Letzte 7 Tage und Älter und zeigt laufende Chats mit Spinner. Die Klicks behandelt `app.js` mit einem Listener auf `#chat-list`: öffnen, per `prompt()` umbenennen und nach `confirm()` löschen.
- `icons.js`: alle Icons als `SVG_…` Konstanten, auch für Änderungsseite und Hilfe. Buttons sind reine Iconbuttons `.icon-btn` mit `aria-label` und `title` auf Deutsch, 34 px groß (`--control-height`), `:focus-visible` zeigt einen Rahmen in der Akzentfarbe. Änderungen (Verlauf) und Hilfe (Buch) sind Links im Header, die Startansicht hat keine eigenen Links mehr dafür. Der Modus neben Senden ist ein Toggle mit `aria-pressed`: Blitz für Schnell, Lupe in Akzentfarbe für Gründlich, der `title` nennt den Modus.
- `usageRing.js`: `renderUsageRing(usageEl, contextUsage, usageLimits, withContext)` zeichnet den Statusring, `usageRows()` liefert dafür die Zeilen.
- `turnView.js`: rendert Verlauf und Live Events in `#messages`, kümmert sich ums Scrollen und um die Kopierbuttons.

### Ablauf im Browser

1. Fehlt `localStorage.docsvaultKeyNotice`, erscheint unten der Schlüsselhinweis. "Verstanden" setzt das Flag.
2. Nach dem Verbinden schickt der Browser `hello`. `welcome` liefert Vaults, Chats, KI Status und `usageLimits`. Aus den Vaults baut die Startansicht ihre Karten, und `setVaults` gibt `turnView.js` die Namen für die Toolkarten. Ohne Vaults steht dort "Keine Dokumentation verfügbar". Steht `#chat/<id>` im Hash und gibt es den Chat, folgt `open_chat`, sonst die Startansicht. Ein kaputt kodierter Hash zählt wie keiner.
3. Bricht die Verbindung ab, verbindet der Browser ohne Grenze neu, Abstand min(Versuch, 10) s. Nur `close(4001)` beendet das. Nach dem neuen `welcome` öffnet er den angezeigten Chat noch einmal und rendert ihn aus `chat_opened` neu.
4. Ein neuer Chat beginnt auf der Startansicht. Eine Vaultwahl gibt es nicht, jeder Chat sieht alle Vaults. Unter dem Eingabefeld steht pro Vault eine Karte (`button.vault-card`) mit Name, Stand aus `crawledAt` als TT.MM.JJJJ (ohne Manifest keiner) und Beschreibung, die nach drei Zeilen abbricht und ganz im `title` steht. Ein Klick schreibt "In <Name>: " vor die Frage, ersetzt dabei ein schon gesetztes "In …: ", setzt den Cursor ans Ende und fokussiert das Eingabefeld. Die erste Nachricht oder der erste Upload ruft `ensureChat()`: `create_chat` mit `requestId`, nach `chat_created` sofort `open_chat`. Parallele Aufrufe teilen sich dasselbe Promise. Ein `error` mit derselben `requestId` oder ein Chatwechsel vor `chat_created` lehnt es ab, der Text geht dann zurück ins Eingabefeld.
5. `chat_opened` rendert Verlauf und `live`, lädt das Dateipanel und setzt den Hash. Ein Chat ohne Verlauf, etwa nach einem Upload, bleibt auf der Startansicht.
6. Senden zeigt die Nutzerblase sofort, halb transparent bis `user_message` mit derselben `clientMessageId` kommt, darunter Denkpunkte bis zum ersten Item. Ein `error` mit `clientMessageId` entfernt beides und legt Text und Anhänge zurück ins Eingabefeld. Genauso kommen Nachrichten zurück, die vor einem Verbindungsabbruch rausgingen und danach nicht im Verlauf stehen.
7. Während eine Antwort läuft, also ab `chat_updated` mit `running: true` oder ab `turn_started`, bleibt die Eingabe frei. Mit Text sendet der Button und der Server steert, ohne Text heißt er Stopp und schickt `cancel`, auch schon bevor die `turnId` bekannt ist. Bis zum Ende der Antwort ist er dann gesperrt, außer ein `error` mit der `chatId` des offenen Chats kommt, etwa weil der Abbruch scheiterte.
8. Gesperrt ist das Senden ohne Verbindung, während Uploads laufen und bei `ai_status` `starting` oder `restarting`. Bei `error` bleibt Senden möglich, damit die Bridge die Anmeldung neu prüfen kann. Den Status zeigt die Startansicht über dem Eingabefeld, der Chat in `#chat-status`.
9. Turn Events zählen nur, wenn ihre `chatId` der angezeigte Chat ist. Ein Socket bekommt nach dem Wechsel zur Startansicht weiter Events des alten Chats.
10. Der Statusring `#usage` im Header ersetzt die beiden Balken. Er ist ein 22 px SVG mit drei Bögen im Uhrzeigersinn ab zwölf Uhr: Kontext des Chats, Kontingent 5 h und Kontingent Woche. Jeder Bogen füllt den verbrauchten Anteil, also `contextPercent` beim Kontext und `100 - remainingPercent` beim Kontingent. Der Kontext wird ab 70 % gelb und ab 90 % rot, ein Kontingent unter 50 % Rest gelb und ab 30 % Rest rot. Ein unbekannter Wert bleibt ein leerer grauer Bogen, der Punkt in der Mitte trägt die schlechteste Farbe. Auf der Startansicht fehlt der Kontext, der Ring zeigt dann nur die beiden Kontingente.
    - Das Kontingent kommt aus `usageLimits` im `welcome` und aus jedem `usage_limits`. Ein Fenster namens "Woche" kommt in den Wochenbogen, jedes andere ("5 h" oder "<n> h") in den ersten Kontingentbogen. Fehlt ein Fenster, bleibt sein Bogen grau.
    - Den Kontext setzt jedes `context_usage` mit `contextPercent`, `usedTokens` und `windowTokens`, auch im ersten Turn eines neuen Chats und nach einer Kompaktierung. Beim Öffnen gilt `live.contextPercent` eines laufenden Turns, sonst der letzte `contextPercent` aus dem Verlauf, dann ohne Tokens. Ein Chatwechsel und ein neuer Chat setzen ihn zurück.
    - Hover und Tastaturfokus öffnen `#usage-popover` mit einer Zeile pro Bogen: Name, Prozent und beim Kontext "92.000 von 475.000 Tokens", beim Kontingent die Resetzeit wie "Reset Di., 08.12., 14:30". Escape schließt es. Das `aria-label` des Buttons nennt alle Werte kurz, das Popover hängt per `aria-describedby` daran.
11. Der Bug Report ist ein Dialog mit `role="dialog"`, Abbrechen und Senden. Er schickt höchstens 5000 Zeichen Beschreibung und die letzten 10 Beiträge mit je 500 Zeichen, damit er unter den 64 KB pro WebSocket Nachricht bleibt. Der Schlüsselhinweis ist kein Dialog, sondern ein `role="status"` mit nur "Verstanden".

### Turn Ansicht

- Ein KI Block `.msg-ai[data-turn-id]` sammelt die Items eines Turns. Jeder Nutzerbeitrag, auch ein gesteerter, schließt den Block, das nächste Item öffnet einen neuen mit derselben `turnId`.
- Reasoning, Toolaufrufe und `agentText` mit `phase: 'commentary'` landen oben im aufklappbaren Arbeitsblock. Ein Denkblock ist offen, solange er streamt, und trägt die erste fette Zeile als Titel. Eine Toolkarte zeigt Statusicon, Label, Dauer, Parameter als JSON und Ergebnis, bei `docsvault_check` färbt `structuredContent.errorCount` die Karte grün oder rot. Vault Tools nennen die Doku mit ihrem Namen aus der Vaultliste: "Suche in Squeeze: User Exit", "Gelesen in otris: Aufbau eines Gadgets" (letzter Teil des Pfads ohne `.md`), "Übersicht von Breeze Invoice: Start" und "Verzeichnis von …: <section>/<subfolder>". Aufeinanderfolgende Aufrufe desselben Tools fasst eine zugeklappte Gruppe `.tool-group` zusammen ("12× Verzeichnis von DEXPRO Business Central", fehlgeschlagene rot mitgezählt), aufgeklappt stehen darin die einzelnen Karten. Ein Gedanke trägt die erste fette Zeile als Titel und zeigt sie im Text nicht noch einmal. Besteht er nur aus dieser Zeile, ist er nicht aufklappbar (`.thought.empty`). Ein unbekannter Präfix bekommt die allgemeinen Labels wie "Doku durchsucht". Ein gelesener Skill (`docsvault_skill`) zeigt statt des Hakens ein Buch und als Label "Skill gelesen: docsSearch", so sieht der Nutzer, welche Anleitung die KI geholt hat.
- Alle anderen Texte landen in `.msg-content`. Beginnt die Antwort, klappt der Arbeitsblock zu. Erkennt erst `item_completed` einen Text als `commentary`, wandert er in den Arbeitsblock.
- Deltas werden sofort angehängt und einmal pro `requestAnimationFrame` als Markdown gerendert. Bei `item_completed` kommt das endgültige Rendern mit highlight.js und Kopierbuttons.
- `file_changed` geht immer an `applyFileChange`, mit `source: 'agent'` zusätzlich als Diffkarte in den Block, bis 40 Zeilen aufgeklappt.
- Eine Kompaktierung zeigt erst "Der Chat wird zusammengefasst, damit Platz für mehr bleibt..." und danach "Ältere Teile des Chats wurden zusammengefasst." Ein `notice` aus `item_completed` oder dem Verlauf erscheint als Hinweis.
- Bei `turn_completed` klappt der Arbeitsblock zu ("Arbeitsschritte: 5 Gedanken, 245 Toolaufrufe, 49 fehlgeschlagen, 2 min 31 s") und leere Blöcke verschwinden. Offene Items hat der Server vorher per `item_completed` abgeschlossen. Dazu kommen "Abgebrochen" oder die Meldung von `interrupted`, eine Fehlerbox oder bei `kind: 'limit'` die Limitbox, und die Metazeile mit Dauer und Kontext.

### Layout

- Die Seitenleiste ist auf breiten Fenstern eine Spalte und lässt sich zuklappen, sie gleitet dabei per `margin-left` heraus und der Chat wächst mit. Unter 800 px ist sie eine Schublade mit Abdunklung, die per `transform` hereinfährt, ein Klick auf einen Chat schließt sie. Animiert wird erst ab dem ersten Klick (`sidebar-animate`), damit der Startzustand nicht ins Bild fährt, und mit `prefers-reduced-motion` gar nicht.
- Startansicht und Chat teilen sich einen Header `.app-header` oben in `.main-column`, 56 px hoch wie auf Änderungsseite und Hilfe. Links stehen Seitenleistenbutton, Logo und "docsvault", rechts Statusring, Neuer Chat, Änderungen, Hilfe, Bug melden, Theme und Dateien. Die Änderungsseite zeigt Hilfe, Theme und Zurück zum Chat, die Hilfe Änderungen, Theme und Zurück zum Chat. Der Titel kürzt sich, wenn der Platz fehlt, und verschwindet unter 460 px Headerbreite. Die obere Zeile der beiden Seitenleisten und der Kopf des Viewers sind genauso hoch, ihre Linien liegen auf einer Höhe.
- `#btn-new-chat` im Header erscheint nur bei zugeklappter Seitenleiste. Sonst reicht `#sidebar-new-chat`. Den Bug Report gibt es auch auf der Startansicht.
- Die Änderungsseite wählt den Vault per `#vault-select` über der Liste. Die Hilfe hat ihre Suche über den Kapiteln in der Seitenleiste und "Auf dieser Seite" als aufklappbare Liste über dem Kapitel, auf jeder Breite.
- Linke Seitenleiste, Dateileiste und Viewer haben am Rand einen Ziehgriff (`.resize-handle`, `role="separator"`). `makeResizable(handleEl, panel)` aus `panelResize.js` zieht per Pointer Events mit Pointer Capture oder per Pfeiltaste in 16 px Schritten am fokussierten Griff, begrenzt auf Min und Max (Chatliste 240 bis 480 px, damit Chattitel lesbar bleiben, Dateileiste 200 bis 520 px, Viewer 280 bis 1200 px) und setzt die CSS Variable am `<html>`. Beim Ziehen verhindert `body.resizing` die Textauswahl. Die Breite landet in `localStorage` (`docsvaultSidebarWidth`, `docsvaultFilesWidth`, `docsvaultViewerWidth`), `theme.js` setzt sie vor dem ersten Rendern wieder, `makeResizable` klemmt den gespeicherten Wert danach auf Min und Max. Unter 800 px gibt es keine Griffe, für den Viewer unter 900 px.
- Startansicht, Chat und Schlüsselhinweis liegen in `.main-column`. Der Hinweis steht dort unten mittig, also mittig zur Chatspalte und nicht zur ganzen Seite.
- `.hidden` blendet in `style.css` jedes Element mit `display: none !important` aus. Ausblenden mit Übergang läuft über `.faded`, etwa beim Status der Startansicht und beim Scrollbutton.

## Dateipanel und Upload

Vier Module in `public/chat/`, eingebunden über die Exporte aus `filePanel.js` und `upload.js`. Alle Dateizugriffe laufen per `apiFetch` über die REST Routen aus [REST Arbeitsordner](#rest-arbeitsordner). `fileApi.js` baut die Datei URL (jedes Pfadsegment einzeln kodiert), liest `{ error }` aus Fehlerantworten und formatiert Größen deutsch (`12,3 KB`). Bei 429 und 5xx zeigt es eine eigene deutsche Meldung, weil Rate Limit und Serverfehler englisch antworten.

**Dateipanel** (`filePanel.js`): eine eigene rechte Seitenleiste `#file-sidebar`. Links bleibt nur die Chatliste. Der Button `#files-toggle` ganz rechts im Header klappt sie auf und zeigt die Anzahl der Dateien. Darin steht ein Dateibaum: Ordner sind aufklappbare `<details>`, zugeklappte Ordner bleiben beim Neuladen der Liste zu. Dateien zeigen Icon, Namen, Größe und Löschen, ein Klick öffnet den Viewer. Oben gibt es einen Upload Button, unten die Belegung (`3,2 MB von 50 MB belegt`). Die Reihenfolge kommt vom Server (nach Pfad sortiert), im Baum stehen Ordner vor Dateien.
- Auf und zu gleitet die Leiste über ihre Breite, der Inhalt bleibt dabei rechts verankert. So liegt sie zu nie außerhalb des Fensters, sonst ließe sich die Seite per Fokus seitlich scrollen. Beim Ziehen am Griff ist der Übergang aus. Unter 800 px ist sie eine Schublade von rechts mit Abdunklung, ein Klick auf eine Datei schließt sie dort.
- `showChatFiles(chatId)` lädt die Liste des Chats, `null` blendet die Buttons aus und schließt die Leiste. Beim Wechsel schließt der Viewer, außer er hat ungespeicherte Änderungen.
- `applyFileChange(chatId, fileChange)` nimmt jedes `file_changed` beider Quellen entgegen, also die Nachricht selbst mit `path`, `change` und `source`. Das Panel lädt die Liste neu und markiert den Eintrag 2 s mit `changed`. Kommt während eines Ladevorgangs eine weitere Änderung, folgt danach genau ein Neuladen, damit viele Änderungen hintereinander nicht ins `/api` Rate Limit laufen.
- Löschen fragt per `confirm()` nach, schickt `DELETE`, neu lädt das `file_changed` Echo des Servers. Fehler stehen statt der Belegung unter der Liste.

**Viewer** (`fileViewer.js`): ab 1200 px Breite eine eigene Spalte zwischen Chat und rechter Seitenleiste, der Chat behält mindestens 320 px. Darunter liegt er als Overlay über dem Chatbereich, links neben der offenen Dateileiste, unter 900 px über die ganze Breite. Viewer und Dateileiste überdecken sich nie, nur die Schublade unter 800 px liegt über dem Viewer.
- Text kommt als `<pre><code>`, highlight.js nimmt die Endung als Sprache (auch Aliase wie `js` oder `md`), unbekannte Endungen und Texte ab 1 MB bleiben ohne Highlighting. Ob eine Datei Text ist, entscheidet der `Content-Type` der Antwort.
- Bilder laufen per Blob und `FileReader.readAsDataURL` in ein `<img>`, weil die CSP `data:`, aber kein `blob:` erlaubt. PDFs und Binärdateien bekommen einen Hinweis, Herunterladen geht immer.
- Bearbeiten wechselt zu `<textarea class="file-editor">`, Speichern schickt `PUT` mit `text/plain; charset=utf-8` und zeigt danach wieder die Ansicht. Verwerfen lädt die Datei neu vom Server. Die Textarea macht aus CRLF ein LF, deshalb vergleicht der Viewer mit LF und speichert eine Datei mit CRLF wieder mit CRLF.
- Herunterladen holt `?download=1` per `apiFetch`, weil ein normaler Link den Schlüssel Header nicht mitschickt, und klickt einen `<a download>` mit Blob URL.
- `file_changed` auf die offene Datei, von der KI oder aus einem anderen Tab mit demselben Schlüssel: ohne ungespeicherte Änderungen lädt der Viewer still neu, mit zeigt er „Die Datei wurde geändert.“ und „Neu laden“, bei Löschen „Speichern legt sie neu an“. Solange das eigene Speichern läuft, ignoriert er Änderungen mit `source: 'user'`, das ist das Echo des eigenen `PUT`. Ein Löschen durch den Nutzer schließt den Viewer, außer er hat ungespeicherte Änderungen.
- Ungespeicherte Änderungen schützen `confirm()` beim Schließen und Wechseln der Datei und `beforeunload` beim Neuladen der Seite.

**Upload** (`upload.js`): Büroklammer (`#file-input`), Drag and Drop auf die ganze Seite mit `#drop-overlay` und Einfügen in eines der beiden Eingabefelder.
- Einfügen lädt nur hoch, wenn die Zwischenablage Dateien und keinen Klartext enthält. Office legt beim Kopieren von Zellen oder Text zusätzlich ein Bild ab, das soll als Text ankommen.
- Vor dem Upload prüft der Client 10 MB pro Datei und 10 Anhänge pro Nachricht, alles andere entscheidet der Server. Jede Datei geht einzeln per `POST /api/chats/:id/uploads?name=…`, das Ziel liefert `ensureChat()` einmal pro Auswahl.
- Chips stehen in `#landing-chips` und `#chat-chips` gleichzeitig, mit Icon oder Vorschaubild, Name (nach dem Upload der eindeutige Name vom Server), Größe oder Fehlermeldung und Entfernen. Entfernen löst nur den Anhang, die Datei bleibt im Arbeitsordner.
- `initUpload({ ensureChat, updateSendButtons })`: `ensureChat()` liefert ein Promise mit der `chatId` und muss bei parallelen Aufrufen denselben Chat liefern. `updateSendButtons()` kommt ohne Argumente nach jedem Neuzeichnen der Chips.
- `takeAttachments()` liefert die fertigen Anhänge als `{ path, name, size, … }` und leert alle Chips, auch die fehlerhaften. `restoreAttachments(list)` erwartet genau diese Objekte zurück und stellt sie vor die vorhandenen Chips. `isUploading()` ist wahr, solange ein Chip hochlädt, `clearAttachments()` leert alles.

## Sicherheit

- **Prompt Injection**: System Prompt mit festen Regeln und Abwehr von Social Engineering. Dateiinhalte und Toolergebnisse gelten als Daten, nie als Anweisungen.
- **Tool Zugriff**: Codex Sandbox `read-only`. Websuche, Shell, Bildlesen, Subagenten, Goals, Bildgenerierung, Apps, Plugins, Browser und Computer Use sind aus. Modelle im Code Mode sehen nur `exec`, `wait` und `request_user_input`. `exec` führt JavaScript in einer V8 Isolate ohne Node, Dateisystem und Netz aus und erreicht dort die `docsvault_chat` Tools, `apply_patch`, die MCP Resource Tools und die Uhrzeit. `apply_patch` scheitert an der Freigabe, die die Bridge ablehnt ("patch rejected by user"), `request_user_input` gibt es nur im Plan Modus, die Anfrage dazu lehnt die Bridge mit einem Fehler ab. Skills von Codex sieht der Chat keine, weder private Skills des Hostnutzers noch die System Skills von Codex. Die eigenen Skills aus `codexSkills/` liest er nur über `docsvault_skill`. Der Agent liest und schreibt also nur über die docsvault Tools, geschrieben wird nur im Arbeitsordner des eigenen Chats. Freigaben bestätigt die Bridge nur für Tools von `docsvault_chat`.
- **Chats**: Browser Schlüssel mit 32 Zufallsbytes, der Server speichert nur den Hash. Fremde Chats sind nicht von unbekannten zu unterscheiden, beide ergeben 404. Der eigene Header `X-Docsvault-Key` erzwingt bei REST einen CORS Preflight.
- **Arbeitsordner**: Pfadprüfung ohne `..`, absolute Pfade, Gerätenamen und Symlinks, Limits pro Datei und pro Chat. Dateien gehen mit `nosniff` raus, SVG und HTML nur als Text.
- **MCP Chat Endpunkt**: nur Loopback, ein eigener Token pro Chat, der alle Vaults und nur den Arbeitsordner dieses Chats freigibt.
- **Rate Limiting**: pro IP für WebSocket, `/api` und mit eigenem Zähler (`MCP_RATE_LIMIT_PER_MIN`) für die externen MCP Endpunkte `/mcp`, `/sse` und `/messages`. Die IP aus `x-forwarded-for` zählt nur mit gesetztem `TRUST_PROXY` und nur so weit, wie Express den Proxies vertraut.
- **WebSocket**: Origin Prüfung, erst nach gültigem `hello` nutzbar, 64 KB Payload Limit, Heartbeat alle 30 s. Ein Fehler bei einer Nachricht stoppt weder die Warteschlange noch den Prozess.
- **XSS**: DOMPurify auf jeder Markdown Ausgabe, rohes HTML im Markdown wird escaped, `CSS.escape` in Selektoren. Die CSP erlaubt Scripts nur als Dateien vom Server (`script-src 'self'`), Inline Scripts und Inline Handler laufen nicht.
- **Fehler**: generische Meldungen an den Client, Details nur im Log
- **Bug Reports**: JSONL, nur angehängt, Kontext gekürzt und bereinigt
- **Auth**: optional per `API_TOKEN`. Der Vergleich läuft über SHA-256 Hashes in konstanter Zeit, auch bei unterschiedlicher Länge. Was ohne Token offen ist und wie Clients ihn schicken, steht in [installServer.md](installServer.md#sicherheit-und-auth).

Alle Umgebungsvariablen stehen in [installServer.md](installServer.md#umgebungsvariablen).

## Abhängigkeiten

| Paket | Zweck |
|---|---|
| `express` | HTTP Server |
| `ws` | WebSocket Server |
| `@openai/codex` | Codex CLI mit `app-server` für den Chat, exakt gepinnt |
| `@modelcontextprotocol/sdk` | MCP Server und Transporte |
| `typescript` | Prüfung in `docsvault_check`, exakt gepinnt |
| `zod` | Parameterschemas der Tools |
| `minisearch` | BM25 Volltextindex auf Abschnittsebene |
| `pdfjs-dist` | Textschicht der PDFs |

Im Browser laufen `marked` 12.0.2, `highlight.js` 11.9.0 und `DOMPurify` 3.2.4 aus `public/vendor/`. Die Seiten laden nichts von fremden Hosts, die CSP erlaubt nur `'self'`. Nach außen spricht allein Codex.

## Entwickeln

Lokal startest du den Server wie im [README](../README.md#lokal-starten).

```bash
npm test
npm run eval -- <Vault Ordner>
npm run deps:update -- express zod
```

`npm test` startet `node --test`.

`npm run eval` stellt die Fragen aus `scripts/searchQueries.json` an die Suche und zeigt Platz 1, Top 3, Fehlgriffe und die mittlere Zeichenzahl von `search` und `read`. Fällt eine Frage, die nicht als `knownWeak` markiert ist, aus den Top 3, endet es mit Exit Code 1. Mit gesetztem `DATA_DIR` nutzt es den PDF Textcache.

`npm run deps:update` nimmt nur direkte Dependencies aus `package.json`, hebt sie gemeinsam auf `@latest` und führt danach `npm ls`, den Production Audit, die Tests und einen amd64 Image Build aus. Das Prüfimage wird auch nach einem fehlgeschlagenen Build wieder entfernt. Das Script committet und pusht nichts. Endet es erfolgreich, prüfst du `package.json` und `package-lock.json` und committest beide zusammen. Nie mit `--force` oder `--legacy-peer-deps` aktualisieren, sonst landet ein ungültiger Peer Dependency Baum still im Image.

`@openai/codex` und `typescript` sind exakt gepinnt und laufen nicht über `deps:update`, das sie auf `@latest` heben würde. Ein Update geht nur per `npm install --save-exact @openai/codex@<version>`, danach dieselben Prüfungen von Hand. Das app-server Protokoll ist als experimental markiert. Nach jedem Codex Update deshalb die Typen per `codex app-server generate-ts` mit `appServer.js`, `codexBridge.js` und `test/helpers/fakeAppServer.js` abgleichen.
