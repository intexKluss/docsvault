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

# die codex bridge nutzt den /mcp endpunkt dieses servers. der hat den suchindex
# schon im speicher. ein eigener stdio server pro frage müsste ihn jedes mal neu
# bauen und verpasst damit das startfenster von codex, die frage läuft dann
# ohne doku tools. required: lieber ein sichtbarer fehler als eine antwort ohne doku.
{
  # fehlt am dateiende der zeilenumbruch, klebt der header sonst an der letzten zeile
  if [ -s "$CONFIG" ] && [ -n "$(tail -c 1 "$CONFIG")" ]; then
    echo ''
  fi
  echo '[mcp_servers.docsvault]'
  echo "url = \"http://127.0.0.1:${PORT:-3000}/mcp\""
  echo 'required = true'
  echo 'startup_timeout_sec = 30'
  if [ -n "$API_TOKEN" ]; then
    echo 'bearer_token_env_var = "API_TOKEN"'
  fi
} >> "$CONFIG"

exec node src/server.js
