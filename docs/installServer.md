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

### 3. Container starten

```bash
docker run -d \
  --name docsvault \
  --restart unless-stopped \
  -p 3000:3000 \
  -v /srv/docsvault/vaults:/app/vaults:ro \
  -v docsvault-codex:/home/node/.codex \
  -v docsvaultData:/app/data \
  docsvault
```

Unter Windows in der PowerShell, Pfade mit Forward Slashes:

```powershell
docker run -d --name docsvault --restart unless-stopped -p 3000:3000 -v "C:/docsvault/vaults:/app/vaults:ro" -v docsvault-codex:/home/node/.codex -v docsvaultData:/app/data docsvault
```

Ein `-v` hat die Form `Quelle:Containerpfad:Optionen`, die Quelle ist ein Host Pfad oder ein Named Volume. Anpassen musst du nur den Host Pfad der Vaults, also den Ordner aus Schritt 2:
- `/app/vaults`: deine Vaults. `:ro` hängt sie read only ein, der Container schreibt dort nie.
- `docsvault-codex`: Named Volume für den Codex Login, übersteht Neustart und Neubau.
- `docsvaultData`: PDF Textcache und Änderungsverlauf. Ohne das Volume liest der erste Start nach jedem Neubau alle PDFs neu, und der Verlauf fängt von vorn an.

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
| `DATA_DIR` | kein, im Image `/app/data` | PDF Textcache und Änderungsverlauf. Ohne Wert gibt es beides nicht |
| `REPORTS_PATH` | `reports.json` im Repo, im Image `/app/reports.json` | Datei für die Bug Reports |
| `API_TOKEN` | kein | Schaltet die Token Auth ein, siehe [Sicherheit und Auth](#sicherheit-und-auth) |
| `CODEX_MODEL` | `gpt-5.6-luna` | Modell für den Chat. Kennt der Account den Namen nicht, scheitert der Warm up und der Grund steht im Log |
| `CODEX_REASONING_EFFORT` | `low` | Reasoning Stufe für den Chat |
| `CODEX_PATH` | kein | Eigene Codex CLI statt der aus dem SDK |
| `CODEX_DEBUG` | kein | `1` oder `true` loggt jedes Codex Event |
| `MAX_SESSIONS` | `50` | Gleichzeitige Chat Sessions |
| `MAX_SSE_SESSIONS` | `100` | Gleichzeitige MCP Verbindungen über SSE |
| `MAX_MESSAGE_LENGTH` | `2000` | Zeichen pro Chat Nachricht. Der Web Chat selbst prüft fest auf 2000 |
| `RATE_LIMIT_PER_MIN` | `10` | WebSocket Nachrichten pro Minute und IP |
| `API_RATE_LIMIT_PER_MIN` | `60` | Requests auf `/api` pro Minute und IP |
| `ALLOWED_ORIGINS` | kein | Weitere erlaubte WebSocket Origins, mit Komma getrennt. Same origin ist immer erlaubt |
| `ALLOW_NO_ORIGIN` | kein | Jeder Wert erlaubt WebSocket Verbindungen ohne Origin Header, also Clients außerhalb des Browsers |
| `TRUST_PROXY` | kein | Express `trust proxy` hinter einem Reverse Proxy, zum Beispiel `loopback` oder die Anzahl der Proxies. `true` wird zu `loopback` |

Zahlen müssen ganze Zahlen ab 1 sein, `1e3` gilt als 1000. Bei ungültigen Werten wie `abc`, `50abc`, `1.5` oder `0` nimmt der Server den Default und schreibt eine Warnung ins Log.

## Endpoints

| Pfad | Typ | Inhalt |
|------|-----|--------|
| `/` | Web UI | Chat |
| `/help/` | Web UI | Hilfe zum Verbinden der Coding Agents |
| `/changes.html` | Web UI | Änderungsverlauf der Vaults |
| `/api/health` | REST | Status und Anzahl der Vaults |
| `/api/vaults` | REST | Alle Vaults mit Präfix, Name und Beschreibung |
| `/api/<prefix>/changes` | REST | Änderungsverlauf eines Vaults |
| `/api/<prefix>/changes/:id` | REST | Eine Änderung mit Diffs |
| `/mcp` | MCP | Streamable HTTP |
| `/sse` und `/messages` | MCP | SSE, der alte Transport |

`<prefix>` ist der `toolPrefix` aus der `_meta.json` des Vaults. Suchen und Lesen gibt es nur über MCP.

## Sicherheit und Auth

Ohne `API_TOKEN` sind `/api` und MCP (`/sse`, `/messages`, `/mcp`) ohne Login und ohne Origin Check erreichbar. Wer den Port erreicht, kann alle Vaults lesen. Die Origin Prüfung gilt nur für den WebSocket des Web Chats, und Rate Limiting bremst nur, es schützt nicht.

Mit `API_TOKEN`, also zum Beispiel `-e API_TOKEN=<geheim>`, verlangen `/api` außer `/api/health`, `/sse`, `/messages`, `/mcp` und der WebSocket den Token, als `Authorization: Bearer <token>` oder als `?token=<token>`. `/api/health` bleibt offen, weil der Docker Health Check keinen Token schickt. Web Chat und Änderungsseite fragen einmal nach dem Token und merken ihn sich im sessionStorage des Browsers. Läuft der Server nicht nur im internen Netz, setz den Token oder leg den Port hinter Reverse Proxy oder VPN.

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

Danach denselben `docker run` wie in Schritt 3. Login, Daten und Vaults liegen in Volumes oder auf dem Host und bleiben erhalten.

## Nützliche Befehle

```bash
docker logs docsvault -f                          # Logs live verfolgen
docker logs docsvault 2>&1 | grep "tool-calls"    # Tool Aufrufe pro Frage
docker exec docsvault codex login status          # Codex Login prüfen
docker exec docsvault tail -5 /app/reports.json   # letzte Bug Reports, sonst dein REPORTS_PATH
```

## Fehlersuche

### Health Check schlägt fehl

`docker logs docsvault` ansehen. Fertig ist der Server, wenn `Server läuft auf http://localhost:3000` im Log steht. Vorher liest er die PDFs und baut den Suchindex. Ohne PDF Cache dauert das beim otris Vault mit 208 PDFs etwa 15 s, Fehlschläge in den ersten 120 s zählt Docker nicht. Kommt die Zeile gar nicht, prüf, ob Port 3000 frei ist.

### Web Chat verbindet nicht

Der Server loggt jede WebSocket Verbindung, die er wegen der Origin ablehnt, mit Grund:

```bash
docker logs docsvault 2>&1 | grep "ws rejected"
```

- **Origin passt nicht zum Host**: Ein Proxy schreibt den `Host` Header um. Entweder den Header durchreichen (nginx: `proxy_set_header Host $host;`) oder die Origin aus dem Log exakt, mit Protokoll und Port, in `ALLOWED_ORIGINS` eintragen.
- **Kein Origin Header**: Clients außerhalb des Browsers brauchen `ALLOW_NO_ORIGIN`.
- **Kein Eintrag im Log**: Bei gesetztem `API_TOKEN` fehlt der Token oder stimmt nicht. Das loggt der Server nicht.

Rufst du die Seite direkt über `http://<server>:3000` auf, sind Origins nie das Problem. Dann eher Firewall oder Port Mapping.

### Chat antwortet nicht

- Login prüfen mit `docker exec docsvault codex login status`, neu einloggen mit `docker exec -it docsvault codex login --device-auth`
- Die Startseite zeigt, woran der Warm up scheitert: abgelaufene Anmeldung heißt neu einloggen, keine Verbindung zur Doku heißt, der interne MCP Aufruf auf `127.0.0.1` klappt nicht
- Ein unbekanntes `CODEX_MODEL` lässt den Warm up scheitern, der Grund steht in `docker logs docsvault`

### MCP Client verbindet nicht

1. Server erreichbar? `curl http://<server>:3000/api/health`
2. SSE erreichbar? `curl -N http://<server>:3000/sse`, der Stream bleibt offen, Ctrl+C beendet ihn
3. Firewall: Port 3000 muss offen sein
4. Mit `API_TOKEN` antworten `/sse` und `/mcp` ohne Token mit 401
