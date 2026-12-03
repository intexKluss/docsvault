# Gemini CLI

## Einrichten

Gemini CLI verbindet sich direkt per SSE. Am einfachsten über die CLI:

```bash
gemini mcp add --transport sse docsvault http://<server>:3000/sse
```

Oder von Hand in `~/.gemini/settings.json`, dann gilt der Server in jedem Projekt:

```json
{
  "mcpServers": {
    "docsvault": {
      "url": "http://<server>:3000/sse"
    }
  }
}
```

Nur für ein Projekt legst du dieselbe Config in `.gemini/settings.json` im Projektordner ab. Die Eigenschaft `url` reicht für SSE, ein `"type": "sse"` brauchst du nicht.

Ersetze `<server>` durch die IP deines Servers, zum Beispiel `192.168.2.100`.

## Prüfen

```bash
gemini mcp list
```

Steht `docsvault` in der Liste, starte Gemini CLI und stell eine Frage zu deiner Doku. Die Tools nutzt es dann von selbst.
