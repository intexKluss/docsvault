# MCP mit deinem Coding Agent

Läuft der docsvault Server im LAN, verbindest du deinen Coding Agent direkt damit, ohne lokale Installation. Der Agent kann die Doku dann durchsuchen, lesen und auflisten.

## Die Tools

Pro Vault gibt es vier Tools mit dem Präfix des Vaults. Bei `toolPrefix: "docs"` sind das:

| Tool | Funktion |
|------|----------|
| `docs_overview` | Übersicht über die Bereiche |
| `docs_search` | Volltextsuche |
| `docs_read` | Seite oder Abschnitt lesen |
| `docs_list` | Seiten eines Bereichs auflisten |

Weitere Vaults bringen eigene Tools mit, zum Beispiel `team_notes_search`. Welche es gibt, zeigt `http://<server>:3000/api/vaults`.

## Claude Code

Für alle Projekte und die VS Code Extension:

```bash
claude mcp add --transport http --scope user docsvault http://<server>:3000/mcp
```

Der Eintrag liegt dann in `~/.claude.json`. Mit `--scope project` landet er stattdessen in der `.mcp.json` des Projekts. Danach Claude Code neu starten und mit `/mcp` prüfen.

## Codex CLI

```bash
codex mcp add docsvault --url http://<server>:3000/mcp
```

Oder von Hand in `~/.codex/config.toml`:

```toml
[mcp_servers.docsvault]
url = "http://<server>:3000/mcp"
```

Danach mit `codex mcp list` prüfen, ob `docsvault` auftaucht.

## Verbindung bricht weg

SSE (`/sse`, `type: sse`) braucht eine dauerhaft offene Verbindung. Ein Reverse Proxy kappt die gern nach kurzer Leerlaufzeit. Typisch: Der Client zeigt kurz die Tools, dann ist der Server wieder weg.

Dann auf Streamable HTTP wechseln, also `/mcp` mit `type: http`. Das braucht keine Dauerverbindung und kommt mit Proxies klar. Hinter HTTPS entsprechend `https://...` statt `http://...`.

Ersetze `<server>` überall durch die LAN IP des docsvault Servers, zum Beispiel `192.168.2.100`.
