# Claude Code

Claude Code durchsucht die Vaults als MCP Client. Der Web Chat des Servers läuft unabhängig davon mit Codex.

## Für alle Projekte

```bash
claude mcp add --transport http --scope user docsvault http://<server>:3000/mcp
```

Der Eintrag landet in `~/.claude.json` und gilt auch für die Claude Code Extension in VS Code.

## Nur für ein Projekt

```bash
claude mcp add --transport http --scope project docsvault http://<server>:3000/mcp
```

Das schreibt eine `.mcp.json` ins Projekt. Von Hand sieht sie so aus:

```json
{
  "mcpServers": {
    "docsvault": {
      "type": "http",
      "url": "http://<server>:3000/mcp"
    }
  }
}
```

## SSE statt HTTP

```bash
claude mcp add --transport sse --scope user docsvault http://<server>:3000/sse
```

Nimm nur eine Variante. Hinter einem Reverse Proxy läuft `/mcp` stabiler.

## Prüfen

Ersetze `<server>` durch die IP oder den Namen deines Servers und starte Claude Code neu. `/mcp` zeigt, ob die Verbindung steht. Danach einfach nach einer Seite aus der Doku fragen.

Mehr Optionen stehen in der [offiziellen MCP Anleitung](https://code.claude.com/docs/en/mcp).
