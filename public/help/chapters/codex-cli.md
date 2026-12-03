# Codex CLI

## Einrichten

Am einfachsten über die CLI:

```bash
codex mcp add docsvault --url http://<server>:3000/mcp
```

Oder von Hand in `~/.codex/config.toml`:

```toml
[mcp_servers.docsvault]
url = "http://<server>:3000/mcp"
```

Ersetze `<server>` durch die IP deines Servers, zum Beispiel `192.168.2.100`.

## Prüfen

```bash
codex mcp list
```

Steht `docsvault` mit Status `enabled` in der Liste, passt alles.
