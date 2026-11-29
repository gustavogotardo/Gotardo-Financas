#!/bin/sh
# Espera a stack gotardo-e2e responder pelo Caddy (API e web). Usado pelo
# `make e2e-up` no lugar do `docker compose up --wait`, que dá erro quando o
# minio-init termina (mesmo com código 0).
set -eu
BASE="${E2E_BASE_URL:-http://localhost:8180}"
i=0
while [ "$i" -lt 90 ]; do
  if curl -fsS -o /dev/null "$BASE/api/v1/health" && curl -fsS -o /dev/null "$BASE/login"; then
    echo "stack no ar em $BASE"
    exit 0
  fi
  i=$((i + 1))
  sleep 2
done
echo "a stack gotardo-e2e não respondeu em $BASE" >&2
exit 1
