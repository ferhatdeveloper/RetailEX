#!/usr/bin/env bash
# Docker Desktop + retailex-local-pg — login/reboot sonrası hazırla.
set -euo pipefail
# shellcheck source=retailex-env.sh
source "$(cd "$(dirname "$0")" && pwd)/retailex-env.sh"

log() { printf '[retailex-pg] %s\n' "$*"; }

# Colima (bu makinede Docker runtime) veya Docker Desktop
if ! docker info >/dev/null 2>&1; then
  if command -v colima >/dev/null 2>&1; then
    log "Docker kapalı — colima start"
    colima start >/dev/null 2>&1 || true
  else
    log "Docker kapalı — Docker.app açılıyor"
    open -a Docker 2>/dev/null || open -a "Docker Desktop" 2>/dev/null || true
  fi
fi

for i in $(seq 1 90); do
  if docker info >/dev/null 2>&1; then
    log "Docker hazır (${i}s)"
    break
  fi
  # Colima brew service bazen socket'i geç açar
  if [[ $((i % 5)) -eq 0 ]] && command -v colima >/dev/null 2>&1; then
    colima start >/dev/null 2>&1 || true
  fi
  sleep 2
  if [[ "$i" -eq 90 ]]; then
    log "HATA: Docker daemon başlamadı (Colima/Docker)"
    exit 1
  fi
done

# Yeniden açılışta container kendiliğinden kalksın
docker update --restart unless-stopped retailex-local-pg >/dev/null 2>&1 || true

if ! docker start retailex-local-pg >/dev/null 2>&1; then
  log "HATA: retailex-local-pg başlatılamadı"
  exit 1
fi

for i in $(seq 1 60); do
  if docker exec retailex-local-pg pg_isready -U postgres >/dev/null 2>&1; then
    log "PostgreSQL :${PGPORT} hazır"
    exit 0
  fi
  sleep 1
done

log "HATA: pg_isready zaman aşımı"
exit 1
