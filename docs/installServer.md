# Server mit Docker

Du brauchst Docker und Git. Ohne Docker startest du den Server wie im [README](../README.md#lokal-starten).

## Einrichten

### 1. Image bauen

```bash
git clone https://github.com/intexKluss/docsvault.git
cd docsvault
docker build -t docsvault .
```

Die Doku kommt nicht ins Image, sie wird beim Start als Volume eingehängt.

### 2. Vaults ablegen

Der Container liest die Vaults aus `/app/vaults`. Dort hängst du per `-v` einen beliebigen Ordner vom Host ein, auf Linux Servern üblicherweise `/srv/docsvault/vaults`. Jeder Unterordner davon ist ein Vault:

```bash
git clone https://github.com/<org>/<repo>.git /srv/docsvault/vaults/docs
```

`git clone` legt fehlende Ordner selbst an. Gehört `/srv` root, nimm `sudo` oder einen Ordner in deinem Home. Unter Windows geht zum Beispiel `C:\docsvault\vaults`. Wie ein Vault aufgebaut ist und wie du weitere anlegst, steht in [updateVault.md](updateVault.md).

Für `docsvault_check` legst du die Typings deiner Plattform, also die `*.d.ts` Dateien, in einen eigenen Ordner, zum Beispiel `/srv/docsvault/typings`. Fehlen sie, läuft alles andere weiter, nur meldet `docsvault_check`, dass keine Typings eingebunden sind.

Eigene Skills für den Chat, etwa Anleitungen zu den Produkten eurer Doku, legst du optional in einen weiteren Ordner, zum Beispiel `/srv/docsvault/skills`, je Skill ein Unterordner mit einer `SKILL.md`.

### 3. Container starten

```bash
docker run -d \
  --name docsvault \
  --restart unless-stopped \
  -p 3000:3000 \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -v /srv/docsvault/typings:/app/typings:ro \
  -v /srv/docsvault/skills:/app/skills:ro \
  -e SKILLS_DIR=/app/skills \
  -v docsvault-codex:/home/node/.codex \
  -v docsvaultData:/app/data \
  docsvault
```

Unter Windows in der PowerShell, Pfade mit Forward Slashes:

```powershell
docker run -d --name docsvault --restart unless-stopped -p 3000:3000 -v "C:/docsvault/vaults:/app/vaults:ro" -v "C:/docsvault/typings:/app/typings:ro" -v "C:/docsvault/skills:/app/skills:ro" -e SKILLS_DIR=/app/skills -v docsvault-codex:/home/node/.codex -v docsvaultData:/app/data docsvault
```

Ein `-v` hat die Form `Quelle:Containerpfad:Optionen`, die Quelle ist ein Host Pfad oder ein Named Volume. Anpassen musst du nur die Host Pfade der Vaults und der Typings, also die Ordner aus Schritt 2:
- `/app/vaults`: deine Vaults. `:ro` hängt sie read only ein, der Container schreibt dort nie.
- `/app/typings`: die Typings für `docsvault_check`, ebenfalls read only.
- `/app/skills` mit `SKILLS_DIR`: optionale eigene Skills. Ohne eigene Skills lässt du beide Zeilen weg.
- `docsvault-codex`: Named Volume für den Codex Login und die Gesprächsverläufe von Codex, übersteht Neustart und Neubau. Ohne das Volume verliert jeder Chat nach einem Neubau seinen Gesprächskontext.
- `docsvaultData`: Chats mit Verlauf und Arbeitsordnern, PDF Textcache und Änderungsverlauf. Ohne das Volume sind nach jedem Neubau alle Chats weg, der erste Start liest alle PDFs neu, und der Änderungsverlauf fängt von vorn an.

Bug Reports landen in `/app/reports.json` im Container und sind nach `docker rm` weg. Willst du sie behalten, ergänze `-e REPORTS_PATH=/app/data/reports.json`, dann liegen sie im Datenvolume.

### 4. Codex Login

Einmalig per Device Auth:

```bash
docker exec -it docsvault codex login --device-auth
```

Der Befehl zeigt den Link `https://auth.openai.com/codex/device` und einen Code. Link auf einem beliebigen Rechner öffnen, Code eingeben (gilt 15 Minuten), mit dem ChatGPT Account anmelden und bei Bedarf die Organisation wählen. Danach steht im Terminal "Login successful". Ein API Key ist nicht nötig.

Läuft der Token irgendwann ab, denselben Befehl nochmal. Ohne Login laufen die MCP Tools trotzdem, nur der Web Chat antwortet nicht.

### 5. Prüfen

```bash
curl http://localhost:3000/api/health
curl http://localhost:3000/api/vaults
docker inspect --format='{{.State.Health.Status}}' docsvault
```

`/api/health` liefert `{"status":"ok","vaults":<Anzahl>}`. Der Web Chat läuft unter `http://localhost:3000`. Wie sich Coding Agents verbinden, steht in [installDeveloper.md](installDeveloper.md).

## Umgebungsvariablen

| Variable | Default | Wirkung |
|----------|---------|---------|
| `PORT` | `3000` | Port des Servers |
| `VAULTS_ROOT` | `vaults/` im Repo, im Image `/app/vaults` | Ordner mit den Vaults |
| `DATA_DIR` | kein, im Image `/app/data` | Chats mit Verlauf und Arbeitsordnern, PDF Textcache und Änderungsverlauf. Ohne Wert liegen die Chats in `data/` im Repo, Textcache und Änderungsverlauf gibt es dann nicht |
| `TYPINGS_DIR` | kein, im Image `/app/typings` | Ordner mit den Typings (`*.d.ts`) für `docsvault_check`. Ohne Typings meldet das Tool, dass keine eingebunden sind |
| `SKILLS_DIR` | kein | Ordner mit eigenen Skills für den Chat, je Unterordner eine `SKILL.md` mit `name` und `description`. Sie kommen zu den Skills aus `codexSkills/` dazu, etwa Anleitungen für die Produkte eurer Doku |
| `REPORTS_PATH` | `reports.json` im Repo, im Image `/app/reports.json` | Datei für die Bug Reports |
| `API_TOKEN` | kein | Schaltet die Token Auth ein, siehe [Sicherheit und Auth](#sicherheit-und-auth) |
| `CODEX_HOME` | `~/.codex` | Ordner mit Login und Konfiguration von Codex. Lokal einen eigenen Ordner nehmen, der muss existieren. Im Container ist es das Volume `/home/node/.codex` |
| `CODEX_MODEL` | `gpt-6.2-sol` | Modell für den Chat. Kennt der Account den Namen nicht, scheitern die Antworten und der Grund steht im Log |
| `CODEX_AUTO_COMPACT_TOKENS` | `400000` | Ab so vielen Tokens im Kontext fasst Codex einen Chat automatisch zusammen |
| `CODEX_PATH` | kein | Eigene Codex CLI statt der aus `@openai/codex` |
| `CODEX_DEBUG` | kein | `1` oder `true` loggt auch die Nachrichten des `codex app-server`, die der Server sonst ignoriert |
| `MAX_SESSIONS` | `50` | Gleichzeitig laufende Antworten über alle Chats |
| `MAX_SSE_SESSIONS` | `100` | Gleichzeitige MCP Verbindungen über SSE |
| `MAX_MESSAGE_LENGTH` | `20000` | Zeichen pro Chat Nachricht. Der Web Chat selbst prüft fest auf 20000 |
| `RATE_LIMIT_PER_MIN` | `10` | Nachrichten, neue, umbenannte und gelöschte Chats sowie Bug Reports pro Minute und IP. Chats öffnen und Abbrechen zählen getrennt, fest 120 pro Minute und IP |
| `API_RATE_LIMIT_PER_MIN` | `60` | Requests auf `/api` pro Minute und IP. Die Dateiliste eines Chats zählt getrennt, fest 120 pro Minute und IP |
| `MCP_RATE_LIMIT_PER_MIN` | `300` | Requests auf `/mcp`, `/sse` und `/messages` pro Minute und IP, zusammen gezählt und getrennt von `/api`. Coding Agents rufen bei einer Recherche schnell viele Tools auf. Der Chat Endpunkt `/mcp/chat` zählt nicht |
| `ALLOWED_ORIGINS` | kein | Weitere erlaubte WebSocket Origins, mit Komma getrennt. Same origin ist immer erlaubt |
| `ALLOW_NO_ORIGIN` | kein | Jeder Wert erlaubt WebSocket Verbindungen ohne Origin Header, also Clients außerhalb des Browsers |
| `TRUST_PROXY` | kein | Express `trust proxy` hinter einem Reverse Proxy, zum Beispiel `loopback` oder die Anzahl der Proxies. `true` wird zu `loopback`, eine reine Zahl geht als Zahl an Express. REST, MCP und WebSocket bestimmen die Client IP damit gleich |

Zahlen müssen ganze Zahlen ab 1 sein, `1e3` gilt als 1000. Bei ungültigen Werten wie `abc`, `50abc`, `1.5` oder `0` nimmt der Server den Default und schreibt eine Warnung ins Log.

## Endpoints

| Pfad | Typ | Inhalt |
|------|-----|--------|
| `/` | Web UI | Chat |
| `/help/` | Web UI | Hilfe zur Oberfläche, zur Arbeit mit dem Assistenten und zum Verbinden der Coding Agents |
| `/changes.html` | Web UI | Änderungsverlauf der Vaults |
| `/api/health` | REST | Status und Anzahl der Vaults |
| `/api/vaults` | REST | Alle Vaults mit Präfix, Name, Beschreibung und Stand (`crawledAt` aus der `manifest.json`, sonst `null`) |
| `/api/<prefix>/changes` | REST | Änderungsverlauf eines Vaults |
| `/api/<prefix>/changes/:id` | REST | Eine Änderung mit Diffs |
| `/api/chats/:chatId/files` | REST | Arbeitsordner eines Chats: Liste, Dateien lesen, schreiben, löschen, `/api/chats/:chatId/uploads` zum Hochladen |
| `/mcp` | MCP | Streamable HTTP |
| `/sse` und `/messages` | MCP | SSE, der alte Transport |
| `/mcp/chat/:mcpToken` | MCP | nur für den Codex app-server im selben Container, nimmt nur Aufrufe von Loopback an |

`<prefix>` ist der `toolPrefix` aus der `_meta.json` des Vaults. Suchen und Lesen gibt es nur über MCP.

## Sicherheit und Auth

Ohne `API_TOKEN` sind `/api` und MCP (`/sse`, `/messages`, `/mcp`) ohne Login und ohne Origin Check erreichbar. Wer den Port erreicht, kann alle Vaults lesen. Die Origin Prüfung gilt nur für den WebSocket des Web Chats, und Rate Limiting bremst nur, es schützt nicht.

Mit `API_TOKEN`, also zum Beispiel `-e API_TOKEN=<geheim>`, verlangen `/api` außer `/api/health`, `/sse`, `/messages`, `/mcp` und der WebSocket den Token, als `Authorization: Bearer <token>` oder als `?token=<token>`. `/api/health` bleibt offen, weil der Docker Health Check keinen Token schickt. Web Chat und Änderungsseite fragen einmal nach dem Token und merken ihn sich im sessionStorage des Browsers. Läuft der Server nicht nur im internen Netz, setz den Token oder leg den Port hinter Reverse Proxy oder VPN.

Chats und ihre Arbeitsordner hängen an einem zufälligen Schlüssel, den der Browser beim ersten Besuch erzeugt und in seinem localStorage ablegt. Der Server speichert nur einen Hash davon. Die Dateiendpunkte unter `/api/chats` verlangen den Schlüssel im Header `X-Docsvault-Key`, mit `API_TOKEN` zusätzlich den Token. Wer den Schlüssel kennt, sieht die Chats und Dateien dieses Browsers. Chats ohne Aktivität seit 30 Tagen löscht der Server samt Dateien.

Der Container läuft als User `node` (uid 1000), prüft seine Gesundheit alle 30 s mit 120 s Startphase und schickt auf allen Antworten einen CSP Header.

## Aktualisieren

Neue Doku: im Vault `git pull`, dann `docker restart docsvault`. Ein Neubau ist nicht nötig, Details in [updateVault.md](updateVault.md).

Neuer Code:

```bash
cd docsvault
git pull
docker build -t docsvault .
docker stop docsvault && docker rm docsvault
```

Danach denselben `docker run` wie in Schritt 3. Login, Chats, Daten, Vaults und Typings liegen in Volumes oder auf dem Host und bleiben erhalten.

Die Codex Version ist in `package.json` exakt gepinnt und ändert sich nur mit neuem Code. Wer sie anhebt, macht das per `npm install --save-exact @openai/codex@<version>`, Details in [architecture.md](architecture.md#entwickeln).

## Nützliche Befehle

```bash
docker logs docsvault -f                          # Logs live verfolgen
docker logs docsvault 2>&1 | grep "\[codex\]"     # Meldungen des Codex app-server
docker exec docsvault codex login status          # Codex Login prüfen
docker exec docsvault tail -5 /app/reports.json   # letzte Bug Reports, sonst dein REPORTS_PATH
```

## Fehlersuche

### Health Check schlägt fehl

`docker logs docsvault` ansehen. Fertig ist der Server, wenn `[server] listening on http://localhost:3000` im Log steht. Vorher liest er die PDFs und baut den Suchindex. Ohne PDF Cache dauert das bei einem Vault mit rund 200 PDFs je nach Maschine 15 bis 70 s, Fehlschläge in den ersten 120 s zählt Docker nicht. Die Zeile `could not find bubblewrap on PATH ... will use the bundled bubblewrap` von Codex ist beim Start normal. Kommt die Zeile gar nicht, prüf, ob Port 3000 frei ist.

### Web Chat verbindet nicht

Der Server loggt jede WebSocket Verbindung, die er wegen der Origin ablehnt, mit Grund:

```bash
docker logs docsvault 2>&1 | grep "ws rejected"
```

- **Origin passt nicht zum Host**: Ein Proxy schreibt den `Host` Header um. Entweder den Header durchreichen (nginx: `proxy_set_header Host $host;`) oder die Origin aus dem Log exakt, mit Protokoll und Port, in `ALLOWED_ORIGINS` eintragen.
- **Kein Origin Header**: Clients außerhalb des Browsers brauchen `ALLOW_NO_ORIGIN`.
- **Upload ab 1 MB scheitert mit 413**: Ein vorgeschalteter nginx erlaubt standardmäßig nur 1 MB pro Anfrage. Für die 10 MB pro Datei `client_max_body_size 11m;` setzen.
- **Kein Eintrag im Log**: Bei gesetztem `API_TOKEN` fehlt der Token oder stimmt nicht. Das loggt der Server nicht.

Rufst du die Seite direkt über `http://<server>:3000` auf, sind Origins nie das Problem. Dann eher Firewall oder Port Mapping.

### Chat antwortet nicht

- Login prüfen mit `docker exec docsvault codex login status`, neu einloggen mit `docker exec -it docsvault codex login --device-auth`
- Der Chat zeigt den Zustand der KI: fehlende oder abgelaufene Anmeldung heißt neu einloggen. Meldet eine Antwort, dass die Doku nicht erreichbar ist, klappt der interne MCP Aufruf auf `127.0.0.1` nicht
- Stürzt der `codex app-server` ab, startet der Server ihn selbst neu. Die laufende Antwort ist dann verloren, die nächste Frage im selben Chat hat wieder den Kontext
- Ein unbekanntes `CODEX_MODEL` lässt die Antworten scheitern, der Grund steht in `docker logs docsvault`

### MCP Client verbindet nicht

1. Server erreichbar? `curl http://<server>:3000/api/health`
2. SSE erreichbar? `curl -N http://<server>:3000/sse`, der Stream bleibt offen, Ctrl+C beendet ihn
3. Firewall: Port 3000 muss offen sein
4. Mit `API_TOKEN` antworten `/sse` und `/mcp` ohne Token mit 401
