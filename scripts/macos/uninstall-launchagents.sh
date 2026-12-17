#!/usr/bin/env bash
set -euo pipefail
AGENTS_DIR="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
DOMAIN="gui/${UID_NUM}"

for label in com.retailex.local-pg com.retailex.pg-bridge com.retailex.vite; do
  launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
  launchctl unload "$AGENTS_DIR/${label}.plist" 2>/dev/null || true
  rm -f "$AGENTS_DIR/${label}.plist"
  echo "[uninstall] kaldırıldı: $label"
done

echo "[uninstall] tamam (Docker login item / container restart policy dokunulmadı)"
