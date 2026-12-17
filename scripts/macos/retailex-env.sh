#!/usr/bin/env bash
# Ortak ortam — LaunchAgent script'leri kaynaklar.
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin${PATH:+:$PATH}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export RETAILEX_ROOT="$ROOT"
export BRIDGE_PORT="${BRIDGE_PORT:-3011}"
export VITE_PORT="${VITE_PORT:-6173}"
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-5437}"
export PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-postgres}"
export PGDATABASE="${PGDATABASE:-retailex_local}"
export LOG_DIR="${RETAILEX_LOG_DIR:-$ROOT/logs/launchd}"
mkdir -p "$LOG_DIR"
