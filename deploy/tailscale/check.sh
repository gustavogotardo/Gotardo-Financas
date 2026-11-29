#!/bin/sh
# Conferência do `make prod-up-tailscale` antes de subir qualquer coisa:
# DOMAIN tem de ser o nome .ts.net da máquina, e o socket do tailscaled do host
# tem de existir (é por ele que o Caddy pega o certificado).
# ENV_FILE e TAILSCALE_SOCKET existem para testar as recusas sem mexer no .env.
set -eu
ENV_FILE="${ENV_FILE:-.env}"
SOCKET="${TAILSCALE_SOCKET:-/var/run/tailscale/tailscaled.sock}"

if [ ! -f "$ENV_FILE" ]; then
  echo "prod-up-tailscale: não achei $ENV_FILE (copie o .env.example e preencha)." >&2
  exit 1
fi
# Variável exportada no shell vence o .env no docker compose: confere a mesma.
domain="${DOMAIN:-$(sed -n 's/^DOMAIN=//p' "$ENV_FILE" | tail -n 1 | tr -d "\"' \r")}"
case "$domain" in
  *.ts.net) ;;
  *)
    echo "prod-up-tailscale: DOMAIN precisa ser o nome completo da máquina na tailnet," >&2
    echo "  terminado em .ts.net (ex.: alfa.tail1a2b3c.ts.net). Está: '${domain}'." >&2
    echo "  README, \"Alfa com HTTPS pelo Tailscale\", passos 2.3 e 3.2." >&2
    exit 1
    ;;
esac
if [ ! -S "$SOCKET" ]; then
  echo "prod-up-tailscale: o socket do Tailscale não existe em $SOCKET." >&2
  echo "  Instale e ligue o Tailscale no host (README, Parte 1) e confira com" >&2
  echo "  ls -l $SOCKET" >&2
  exit 1
fi
echo "prod-up-tailscale: DOMAIN=$domain, socket $SOCKET ok"
