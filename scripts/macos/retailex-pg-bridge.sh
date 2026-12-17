#!/usr/bin/env bash
# pg_bridge — KeepAlive LaunchAgent hedefi (BRIDGE_PORT=3011).
set -euo pipefail
# shellcheck source=retailex-env.sh
source "$(cd "$(dirname "$0")" && pwd)/retailex-env.sh"

# Önce PG
"$RETAILEX_ROOT/scripts/macos/retailex-ensure-pg.sh" || true

# Cursor / eski süreç localhost çakışması: yalnızca bizim eski bridge'i temizle
if lsof -nP -iTCP:"$BRIDGE_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  # Port doluysa ve bridge değilse çıkma — KeepAlive döngüsünü bozmamak için kısa bekle
  if ! curl -sf "http://127.0.0.1:${BRIDGE_PORT}/api/status" >/dev/null 2>&1; then
    # Bizim node bridge değilse (ör. PostgREST) — farklı port denemeyiz; logla
    echo "[retailex-bridge] uyarı: :${BRIDGE_PORT} dolu ve /api/status yok" >&2
  fi
fi

cd "$RETAILEX_ROOT"
exec env \
  BRIDGE_PORT="$BRIDGE_PORT" \
  PGHOST="$PGHOST" \
  PGPORT="$PGPORT" \
  PGUSER="$PGUSER" \
  PGPASSWORD="$PGPASSWORD" \
  PGDATABASE="$PGDATABASE" \
  /opt/homebrew/bin/npx tsx src/services/pg_bridge.ts
