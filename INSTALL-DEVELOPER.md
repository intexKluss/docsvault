# MCP Tool für Entwickler

Dein Coding Agent (Claude Code, Codex CLI, Gemini CLI, VS Code Copilot, etc.) bekommt Zugriff auf alle Wissensbereiche (Vaults) die auf dem Server konfiguriert sind. Also z.B. Produktdokumentation, interne Richtlinien oder API Referenzen. Die Inhalte liegen auf dem Server, du brauchst keinen eigenen Vault.

Welche Vaults der Server gerade bereitstellt siehst du unter `http://SERVER-IP:3000/api/vaults`. Pro Vault gibt es vier Tools, benannt nach dem `toolPrefix` aus der Vault Konfiguration (z.B. `docs_search`, `team_notes_search`, ...).

## Voraussetzungen

- Ein Coding Agent der MCP unterstützt
- Netzwerkzugriff zum docsvault Server

## Verbinden

Du verbindest deinen Agent direkt per MCP Netzwerkprotokoll mit dem Server. Keine lokale Installation nötig.

### Claude Code

Für alle Projekte und die VS Code Extension:

```bash
claude mcp add --transport http --scope user docsvault http://SERVER-IP:3000/mcp
```

Für ein einzelnes Projekt ersetzt du `--scope user` durch `--scope project`. Claude Code danach neu starten und mit `/mcp` prüfen. Die Verbindung als MCP Client hängt nicht vom Chat Backend des Servers ab.

### Codex CLI

Per CLI (empfohlen):

```bash
codex mcp add docsvault --url http://SERVER-IP:3000/mcp
```

Oder manuell in `~/.codex/config.toml`:

```toml
[mcp_servers.docsvault]
url = "http://SERVER-IP:3000/mcp"
```

### Gemini CLI

Per CLI (empfohlen):

```bash
gemini mcp add --transport sse docsvault http://SERVER-IP:3000/sse
```

Oder manuell in `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "docsvault": {
      "url": "http://SERVER-IP:3000/sse"
    }
  }
}
```

### VS Code (GitHub Copilot)

Brauchst du: VS Code 1.99+, Copilot Extension, **Agent Mode** im Chat.

Projekt spezifisch in `.vscode/mcp.json`:

```json
{
  "servers": {
    "docsvault": {
      "type": "sse",
      "url": "http://SERVER-IP:3000/sse"
    }
  }
}
```

Oder global in den VS Code User Settings (`Ctrl+Shift+P` → "Preferences: Open User Settings (JSON)"):

```json
{
  "mcp": {
    "servers": {
      "docsvault": {
        "type": "sse",
        "url": "http://SERVER-IP:3000/sse"
      }
    }
  }
}
```

`SERVER-IP` natürlich immer durch die echte Server Adresse ersetzen.

## Verfügbare Tools

Pro Vault registriert der Server vier MCP Tools, benannt nach dem `toolPrefix` aus der Vault Konfiguration:

| Tool | Beschreibung |
|------|--------------|
| `<prefix>_overview` | Übersicht über alle Bereiche, mit `section` deren Unterordner |
| `<prefix>_search` | Volltextsuche, zwei Zeilen pro Treffer: Pfad, dann Locator, Überschrift und Ausschnitt |
| `<prefix>_read` | Seite lesen, mit `locator` genau den gefundenen Abschnitt |
| `<prefix>_list` | Seiten in einem Bereich auflisten |

Beispiel: Ein Vault mit `toolPrefix: "docs"` bringt die Tools `docs_overview`, `docs_search`, `docs_read`, `docs_list`. Ein zusätzlicher Vault `team-notes` mit `toolPrefix: "team_notes"` bringt entsprechend `team_notes_search` usw.

## Testen

Agent starten und fragen:

> Welche Themen deckt die Dokumentation ab?

oder:

> Zeig mir die Dokumentation zur Installation
