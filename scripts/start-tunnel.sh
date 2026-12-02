#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-4320}"
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

HOST=0.0.0.0 PORT="$PORT" node src/server.mjs &
SRV_PID=$!
trap 'kill "$SRV_PID" 2>/dev/null || true' EXIT

echo "[agentpool] Console: http://127.0.0.1:${PORT}"
echo "[agentpool] Join   : http://127.0.0.1:${PORT}/join.html"

if command -v cloudflared >/dev/null 2>&1; then
  echo "[agentpool] Starting Cloudflare Quick Tunnel..."
  cloudflared tunnel --protocol http2 --url "http://127.0.0.1:${PORT}"
elif [ -x "$ROOT_DIR/bin/cloudflared" ]; then
  "$ROOT_DIR/bin/cloudflared" tunnel --protocol http2 --url "http://127.0.0.1:${PORT}"
else
  echo "[agentpool] cloudflared not found in PATH or bin/cloudflared; running in local/LAN mode."
  wait "$SRV_PID"
fi
