# VS Code

## Claude Code Extension

Füge docsvault über die Claude CLI für deinen Benutzer hinzu:

```bash
claude mcp add --transport http --scope user docsvault http://<server>:3000/mcp
```

Der Eintrag liegt in `~/.claude.json`. Danach VS Code neu laden, damit die Extension ihn übernimmt.

## GitHub Copilot

### Voraussetzungen

- VS Code ab **1.102**
- GitHub Copilot Extension, installiert und eingeloggt
- Copilot Chat im **Agent Mode**

### Einrichten

Für ein Projekt legst du eine `.vscode/mcp.json` an:

```json
{
  "servers": {
    "docsvault": {
      "type": "sse",
      "url": "http://<server>:3000/sse"
    }
  }
}
```

Für alle Projekte öffnest du mit `Ctrl+Shift+P` den Befehl **"MCP: Open User Configuration"** und fügst denselben Inhalt ein.

Ersetze `<server>` durch die IP deines Servers, zum Beispiel `192.168.2.100`.

### Agent Mode

Die MCP Tools laufen nur im **Agent Mode** von Copilot Chat:

1. Copilot Chat öffnen (`Ctrl+Alt+I`)
2. Oben im Chat Fenster **Agent** als Modus wählen
3. Ab jetzt kann Copilot die docsvault Tools nutzen

Gibt es keinen Mode Picker, ist Agent Mode meist schon Standard. Sobald der Server verbunden ist, tauchen die Tools im Chat auf.

### Prüfen

Stell im Agent Mode eine Testfrage:

> Suche in der Doku nach Installation

Copilot sollte die MCP Tools aufrufen und mit Ergebnissen aus der Doku antworten.

### Fehlersuche

Steht der Server auf "not connected":

1. **Server erreichbar?** `http://<server>:3000/sse` im Browser öffnen, es sollte eine SSE Verbindung starten
2. **VS Code neu laden** über `Ctrl+Shift+P` und "Developer: Reload Window"
3. **Status ansehen** über `Ctrl+Shift+P` und "MCP: List Servers"
4. **Firewall prüfen**: Port 3000 muss vom Entwicklerrechner erreichbar sein
