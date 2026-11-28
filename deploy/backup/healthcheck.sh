#!/bin/sh
# Healthcheck do serviço backup (compose.prod.yaml). Sai com 1 (unhealthy) se:
#   - o último backup falhou (agendado, ou manual com `make prod-backup`, que
#     roda dentro deste container quando o serviço está no ar);
#   - ainda não houve backup bem-sucedido desde que o container subiu;
#   - o último sucesso tem mais de BACKUP_SCHEDULE_HOURS + 2 horas
#     (BACKUP_MAX_AGE_SECONDS substitui esse limite; útil em testes).
# O estado aparece em `make prod-ps` / `docker ps`, e a mensagem em
# `docker inspect --format '{{json .State.Health}}' <container>`.
set -eu

STATUS_DIR="${BACKUP_STATUS_DIR:-/tmp}"
SCHEDULE_HOURS="${BACKUP_SCHEDULE_HOURS:-24}"
MAX_AGE="${BACKUP_MAX_AGE_SECONDS:-}"
if [ -z "$MAX_AGE" ]; then
  MAX_AGE="$(((SCHEDULE_HOURS + 2) * 3600))"
fi

if [ -f "${STATUS_DIR}/last-backup-failed" ]; then
  echo "último backup falhou em $(cat "${STATUS_DIR}/last-backup-failed")"
  exit 1
fi
if [ ! -f "${STATUS_DIR}/last-backup-ok" ]; then
  echo "nenhum backup bem-sucedido desde que o serviço subiu"
  exit 1
fi

AGE="$(($(date +%s) - $(cat "${STATUS_DIR}/last-backup-ok")))"
if [ "$AGE" -gt "$MAX_AGE" ]; then
  echo "último backup bem-sucedido há ${AGE}s (limite ${MAX_AGE}s)"
  exit 1
fi
echo "ok: último backup bem-sucedido há ${AGE}s"
