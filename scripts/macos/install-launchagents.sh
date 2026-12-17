#!/usr/bin/env bash
# Login/reboot sonrası otomatik: PG + pg_bridge:3011 + Vite:6173
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=retailex-env.sh
source "$SCRIPT_DIR/retailex-env.sh"

AGENTS_DIR="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
DOMAIN="gui/${UID_NUM}"
mkdir -p "$AGENTS_DIR" "$LOG_DIR"

chmod +x \
  "$SCRIPT_DIR/retailex-env.sh" \
  "$SCRIPT_DIR/retailex-ensure-pg.sh" \
  "$SCRIPT_DIR/retailex-pg-bridge.sh" \
  "$SCRIPT_DIR/retailex-vite.sh" \
  "$SCRIPT_DIR/install-launchagents.sh" \
  "$SCRIPT_DIR/uninstall-launchagents.sh" 2>/dev/null || true

write_plist() {
  local label="$1"
  local program="$2"
  local outfile="$AGENTS_DIR/${label}.plist"
  cat >"$outfile" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${program}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${RETAILEX_ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>BRIDGE_PORT</key>
    <string>${BRIDGE_PORT}</string>
    <key>VITE_PORT</key>
    <string>${VITE_PORT}</string>
    <key>HOME</key>
    <string>${HOME}</string>
  </dict>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/${label}.out.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/${label}.err.log</string>
</dict>
</plist>
EOF
  echo "[install] yazıldı: $outfile"
}

# PG: KeepAlive false — bir kez çalışır, container restart policy işi sürdürür
write_pg_plist() {
  local label="com.retailex.local-pg"
  local outfile="$AGENTS_DIR/${label}.plist"
  cat >"$outfile" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${SCRIPT_DIR}/retailex-ensure-pg.sh</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>HOME</key>
    <string>${HOME}</string>
  </dict>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/${label}.out.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/${label}.err.log</string>
</dict>
</plist>
EOF
  echo "[install] yazıldı: $outfile"
}

bootout() {
  local label="$1"
  launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
  launchctl unload "$AGENTS_DIR/${label}.plist" 2>/dev/null || true
}

bootstrap() {
  local label="$1"
  local plist="$AGENTS_DIR/${label}.plist"
  bootout "$label"
  launchctl bootstrap "$DOMAIN" "$plist"
  launchctl enable "$DOMAIN/$label" 2>/dev/null || true
  launchctl kickstart -k "$DOMAIN/$label" 2>/dev/null || true
  echo "[install] yüklendi: $label"
}

write_pg_plist
write_plist "com.retailex.pg-bridge" "$SCRIPT_DIR/retailex-pg-bridge.sh"
write_plist "com.retailex.vite" "$SCRIPT_DIR/retailex-vite.sh"

# Colima zaten brew services ile login'de olmalı; yoksa başlat
if command -v colima >/dev/null 2>&1; then
  if brew services list 2>/dev/null | grep -E '^colima' | grep -q started; then
    echo "[install] Colima brew service zaten started"
  else
    brew services start colima >/dev/null 2>&1 \
      && echo "[install] Colima brew service başlatıldı (login)" \
      || echo "[install] uyarı: brew services start colima başarısız"
  fi
elif [[ -d "/Applications/Docker.app" ]]; then
  if osascript -e 'tell application "System Events" to get the name of every login item' 2>/dev/null | grep -qi Docker; then
    echo "[install] Docker zaten login item"
  else
    osascript -e 'tell application "System Events" to make login item at end with properties {path:"/Applications/Docker.app", hidden:true}' 2>/dev/null \
      && echo "[install] Docker login item eklendi" \
      || echo "[install] uyarı: Docker login item eklenemedi"
  fi
fi

# Container restart policy
if docker info >/dev/null 2>&1; then
  docker update --restart unless-stopped retailex-local-pg >/dev/null 2>&1 \
    && echo "[install] retailex-local-pg restart=unless-stopped" \
    || echo "[install] uyarı: container update başarısız (önce bir kez oluşturun)"
fi

bootstrap "com.retailex.local-pg"
# Bridge önce, vite biraz sonra (kickstart sırası)
bootstrap "com.retailex.pg-bridge"
sleep 2
bootstrap "com.retailex.vite"

echo
echo "[install] tamam. exfin.lanly.app için cloudflared zaten com.berqe.cloudflared ile geliyor."
echo "[install] loglar: $LOG_DIR"
echo "[install] kaldırmak: $SCRIPT_DIR/uninstall-launchagents.sh"
