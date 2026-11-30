#!/bin/sh
# MCP-Config immer frisch schreiben (auth.json bleibt im Volume separat)
CONFIG="/home/node/.codex/config.toml"

# nur den docsvault-block (inkl. .env) entfernen, der rest der config bleibt.
# wir löschen ab einer [mcp_servers.docsvault...]-section bis zur nächsten
# section ([..]) oder EOF, damit unbeteiligte trailing-config überlebt
if [ -f "$CONFIG" ]; then
  awk '
    /^\[mcp_servers\.docsvault(\.|\])/ { skip=1; next }
    /^\[/ { skip=0 }
    !skip { print }
  ' "$CONFIG" > "${CONFIG}.tmp"
  mv "${CONFIG}.tmp" "$CONFIG"
fi

# /mcp dieses servers statt eines stdio servers: codex startet pro frage neu, und
# nur hier liegt der suchindex schon fertig im speicher. required, damit eine frage
# ohne doku tools als fehler endet statt mit einer antwort ohne doku.
cat >> "$CONFIG" << EOF
[mcp_servers.docsvault]
url = "http://127.0.0.1:${PORT:-3000}/mcp"
required = true
EOF

if [ -n "$API_TOKEN" ]; then
  echo 'bearer_token_env_var = "API_TOKEN"' >> "$CONFIG"
fi

exec node src/server.js
