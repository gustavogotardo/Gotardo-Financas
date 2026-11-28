#!/bin/sh
# Restaura no Postgres (PGHOST/PGDATABASE) um backup gravado por backup.sh.
#
#   restore.sh --list                    lista os backups no bucket
#   restore.sh --latest                  restaura o diário mais recente
#   restore.sh db/daily/gotardo-....dump restaura um backup específico
#
# Apaga e recria os objetos do banco (pg_restore --clean --if-exists). Pare a
# API e a web antes (ver "Backup e restauração" no README / make prod-restore).
set -euo pipefail

: "${PGHOST:?PGHOST obrigatório}"
: "${PGUSER:?PGUSER obrigatório}"
: "${PGDATABASE:?PGDATABASE obrigatório}"
: "${MINIO_ENDPOINT:?MINIO_ENDPOINT obrigatório}"
: "${MINIO_ROOT_USER:?MINIO_ROOT_USER obrigatório}"
: "${MINIO_ROOT_PASSWORD:?MINIO_ROOT_PASSWORD obrigatório}"
: "${BUCKET:?BUCKET obrigatório}"

mc alias set local "http://${MINIO_ENDPOINT}" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null

TARGET="${1:-}"
case "$TARGET" in
  --list)
    mc ls --recursive "local/${BUCKET}/db/"
    exit 0
    ;;
  --latest)
    LATEST="$(mc ls "local/${BUCKET}/db/daily/" | awk '{print $NF}' | grep '\.dump$' | sort | tail -n 1 || true)"
    if [ -z "$LATEST" ]; then
      echo "[restore] nenhum backup em ${BUCKET}/db/daily/" >&2
      exit 1
    fi
    OBJECT="db/daily/${LATEST}"
    ;;
  "")
    echo "uso: restore.sh --list | --latest | db/daily/gotardo-AAAAMMDD-HHMMSS.dump" >&2
    exit 2
    ;;
  *)
    OBJECT="$TARGET"
    ;;
esac

TMP="/tmp/restore.dump"
trap 'rm -f "$TMP"' EXIT

echo "[restore] baixando ${BUCKET}/${OBJECT}"
mc cp "local/${BUCKET}/${OBJECT}" "$TMP" >/dev/null
pg_restore --list "$TMP" >/dev/null

echo "[restore] restaurando em ${PGHOST}/${PGDATABASE}"
pg_restore -h "$PGHOST" -U "$PGUSER" -d "$PGDATABASE" \
  --clean --if-exists --no-owner --exit-on-error "$TMP"
echo "[restore] ok: ${OBJECT}"
