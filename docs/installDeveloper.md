# Coding Agent per MCP verbinden

Dein Coding Agent bekommt über MCP Zugriff auf alle Vaults des Servers, zum Beispiel Produktdoku, interne Richtlinien oder API Referenzen. Lokal installieren musst du nichts. Welche Vaults der Server gerade hat, zeigt `http://<server>:3000/api/vaults`.

Standard ist Streamable HTTP unter `/mcp`. `/sse` ist der alte Transport für Clients, die nur SSE können. Hinter einem Reverse Proxy reißt SSE gern ab, dann auf `/mcp` wechseln. Ersetze `<server>` überall durch die Adresse deines Servers.

## Claude Code

```bash
claude mcp add --transport http --scope user docsvault http://<server>:3000/mcp
```

`--scope user` gilt für alle Projekte und die VS Code Extension, `--scope project` schreibt in die `.mcp.json` des Projekts. Danach Claude Code neu starten und mit `/mcp` prüfen.

## Codex CLI

```bash
codex mcp add docsvault --url http://<server>:3000/mcp
```

Oder von Hand in `~/.codex/config.toml`:

```toml
[mcp_servers.docsvault]
url = "http://<server>:3000/mcp"
```

## Gemini CLI

```bash
gemini mcp add --transport sse docsvault http://<server>:3000/sse
```

Oder von Hand in `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "docsvault": {
      "url": "http://<server>:3000/sse"
    }
  }
}
```

## VS Code mit Copilot

Braucht VS Code ab 1.102 und Copilot Chat im **Agent Mode**. Für ein Projekt in `.vscode/mcp.json`:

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

Für alle Projekte denselben Inhalt über `Ctrl+Shift+P` und "MCP: Open User Configuration" eintragen.

## Mit Token

Läuft der Server mit `API_TOKEN`, schickt der Client den Token als Header `Authorization: Bearer <token>`. Kann er keine Header setzen, geht bei `/mcp` auch `?token=<token>` an der URL. Bei `/sse` reicht das nicht, weil die Folgeaufrufe auf `/messages` ohne den Parameter kommen.

## Tools

Pro Vault gibt es vier Tools, benannt nach dem `toolPrefix` des Vaults:

| Tool | Zweck |
|------|-------|
| `<prefix>_overview` | Übersicht über die Bereiche, mit `section` deren Unterordner |
| `<prefix>_search` | Volltextsuche, zwei Zeilen pro Treffer: Pfad, dann Locator, Überschrift und Ausschnitt |
| `<prefix>_read` | Seite lesen, mit `locator` genau den gefundenen Abschnitt |
| `<prefix>_list` | Seiten eines Bereichs auflisten |

Ein Vault mit `toolPrefix: "docs"` bringt also `docs_overview`, `docs_search`, `docs_read` und `docs_list`, ein zweiter mit `team_notes` entsprechend `team_notes_search` und so weiter.

## Testen

Agent starten und fragen:

> Welche Themen deckt die Dokumentation ab?
