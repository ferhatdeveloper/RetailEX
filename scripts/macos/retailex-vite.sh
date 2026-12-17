#!/usr/bin/env bash
# Vite :6173 — KeepAlive LaunchAgent; proxy → BRIDGE_PORT.
set -euo pipefail
# shellcheck source=retailex-env.sh
source "$(cd "$(dirname "$0")" && pwd)/retailex-env.sh"

"$RETAILEX_ROOT/scripts/macos/retailex-ensure-pg.sh" || true

# Köprü ayakta olana kadar bekle (LaunchAgent sırası garanti değil)
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:${BRIDGE_PORT}/api/status" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

# Cursor localhost:6173 çalarsa tunnel kırılır — Cursor Helper dinleyicisini bırak
for p in $(lsof -nP -tiTCP:"$VITE_PORT" -sTCP:LISTEN 2>/dev/null || true); do
  cmd="$(ps -p "$p" -o comm= 2>/dev/null || true)"
  case "$cmd" in
    *Cursor*) kill -9 "$p" 2>/dev/null || true ;;
  esac
done

cd "$RETAILEX_ROOT"
exec env BRIDGE_PORT="$BRIDGE_PORT" \
  /opt/homebrew/bin/npx vite --host 0.0.0.0 --port "$VITE_PORT" --strictPort
