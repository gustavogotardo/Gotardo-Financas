#!/bin/sh
# Backup do Postgres para o MinIO (bucket BUCKET, normalmente gotardo-backups).
#
#   backup.sh --once   um backup e sai (make prod-backup); código != 0 se falhar
#   backup.sh          laço: um backup a cada BACKUP_SCHEDULE_HOURS horas
#
# Layout no bucket:
#   db/daily/gotardo-AAAAMMDD-HHMMSS.dump    todo backup
#   db/weekly/gotardo-AAAAMMDD-HHMMSS.dump   cópia do backup feito no domingo
# Rotação por idade: diários com mais de BACKUP_KEEP_DAILY_DAYS dias (7) e
# semanais com mais de BACKUP_KEEP_WEEKLY_DAYS dias (28) são apagados.
#
# Estado para o healthcheck (healthcheck.sh), em BACKUP_STATUS_DIR (/tmp):
#   last-backup-ok       horário (epoch) do último backup bem-sucedido
#   last-backup-failed   existe enquanto o último backup tiver falhado
# Os dois são gravados pelo --once, então valem tanto para o laço quanto para
# um backup manual dentro do container do serviço (make prod-backup com o
# serviço no ar usa `docker compose exec`).
#
# Restauração: ver restore.sh e a seção "Backup e restauração" do README.
set -euo pipefail

STATUS_DIR="${BACKUP_STATUS_DIR:-/tmp}"
TMP=""

# --once: qualquer saída com erro (inclusive variável faltando ou MinIO fora
# do ar, abaixo) grava o marcador de falha; o sucesso o apaga em run_backup.
on_exit() {
  rc=$?
  if [ -n "$TMP" ]; then rm -f "$TMP"; fi
  if [ "$rc" -ne 0 ]; then
    date '+%Y-%m-%d %H:%M:%S' > "${STATUS_DIR}/last-backup-failed"
  fi
  exit "$rc"
}
if [ "${1:-}" = "--once" ]; then
  trap on_exit EXIT
fi

: "${PGHOST:?PGHOST obrigatório}"
: "${PGUSER:?PGUSER obrigatório}"
: "${PGDATABASE:?PGDATABASE obrigatório}"
: "${MINIO_ENDPOINT:?MINIO_ENDPOINT obrigatório}"
: "${MINIO_ROOT_USER:?MINIO_ROOT_USER obrigatório}"
: "${MINIO_ROOT_PASSWORD:?MINIO_ROOT_PASSWORD obrigatório}"
: "${BUCKET:?BUCKET obrigatório}"

SCHEDULE_HOURS="${BACKUP_SCHEDULE_HOURS:-24}"
KEEP_DAILY_DAYS="${BACKUP_KEEP_DAILY_DAYS:-7}"
KEEP_WEEKLY_DAYS="${BACKUP_KEEP_WEEKLY_DAYS:-28}"

run_backup() {
  TS="$(date +%Y%m%d-%H%M%S)"
  FILE="gotardo-${TS}.dump"
  TMP="/tmp/${FILE}"

  # -Fc já sai comprimido; não passar por gzip (era redundante e, sem
  # pipefail, escondia a falha do pg_dump atrás do código 0 do gzip).
  pg_dump -h "$PGHOST" -U "$PGUSER" -d "$PGDATABASE" -Fc -f "$TMP"

  if [ ! -s "$TMP" ]; then
    echo "[backup] FALHOU: ${FILE} ficou vazio" >&2
    exit 1
  fi
  # Confere que o arquivo é um dump legível antes de chamar de backup.
  pg_restore --list "$TMP" >/dev/null

  mc cp "$TMP" "local/${BUCKET}/db/daily/${FILE}" >/dev/null
  if [ "$(date +%u)" = "7" ]; then
    mc cp "$TMP" "local/${BUCKET}/db/weekly/${FILE}" >/dev/null
  fi

  mc rm --recursive --force --older-than "${KEEP_DAILY_DAYS}d" "local/${BUCKET}/db/daily/" >/dev/null
  mc rm --recursive --force --older-than "${KEEP_WEEKLY_DAYS}d" "local/${BUCKET}/db/weekly/" >/dev/null

  SIZE="$(wc -c < "$TMP" | tr -d ' ')"
  date +%s > "${STATUS_DIR}/last-backup-ok"
  rm -f "${STATUS_DIR}/last-backup-failed"
  echo "[backup] ok: db/daily/${FILE} (${SIZE} bytes)"
}

mc alias set local "http://${MINIO_ENDPOINT}" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null

if [ "${1:-}" = "--once" ]; then
  run_backup
  exit 0
fi

echo "[backup] agendado a cada ${SCHEDULE_HOURS}h"
while true; do
  # Cada backup roda num processo próprio: com set -e, uma falha encerra só
  # aquele backup (com a mensagem no log), não o agendador. O --once já grava
  # o marcador de falha; gravar de novo aqui cobre um --once morto por sinal
  # (OOM, kill -9), em que o trap não roda.
  if ! "$0" --once; then
    WHEN="$(date '+%Y-%m-%d %H:%M:%S')"
    echo "$WHEN" > "${STATUS_DIR}/last-backup-failed"
    echo "[backup] FALHOU às ${WHEN}; próxima tentativa em ${SCHEDULE_HOURS}h" >&2
  fi
  sleep "$((SCHEDULE_HOURS * 3600))"
done
