#!/bin/sh
CONFIG="/home/node/.codex/config.toml"

if [ -f "$CONFIG" ]; then
  awk '
    /^\[mcp_servers\.docsvault(\.|\])/ { skip=1; next }
    /^\[/ { skip=0 }
    !skip { print }
  ' "$CONFIG" > "${CONFIG}.tmp"
  mv "${CONFIG}.tmp" "$CONFIG"
fi

cat >> "$CONFIG" << EOF
[mcp_servers.docsvault]
url = "http://127.0.0.1:${PORT:-3000}/mcp"
required = true
EOF

if [ -n "$API_TOKEN" ]; then
  echo 'bearer_token_env_var = "API_TOKEN"' >> "$CONFIG"
fi

exec node src/server.js
