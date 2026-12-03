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

exec node src/server.js
