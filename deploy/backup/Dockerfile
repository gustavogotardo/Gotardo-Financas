# Cliente mc do Silo (fork comunitário do MinIO Client): dl.min.io deixou de
# servir o binário (HTTP 410). Mesma imagem/digest usada no minio-init dos compose.
FROM pgsty/mc:RELEASE.2026-11-12T00-00-00Z@sha256:b532278b7a3747dbab6fe45eebb40a653efa704e6758e24e9d9ec54fc96c1800 AS mc

# alpine:3.20
FROM alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc

RUN apk add --no-cache postgresql16-client curl ca-certificates

COPY --from=mc /usr/bin/mc /usr/local/bin/mc

# Sem root: os scripts só gravam em /tmp, e o mc guarda o alias em $HOME/.mc.
RUN adduser -D -u 1000 -h /home/backup backup

COPY --chmod=755 backup.sh /backup.sh
COPY --chmod=755 restore.sh /restore.sh
COPY --chmod=755 healthcheck.sh /healthcheck.sh

USER 1000:1000
# compose.prod.yaml usa init: true: com o sh fora do PID 1, o SIGTERM do
# `docker compose stop` encerra o laço na hora, mesmo durante o sleep.
CMD ["/backup.sh"]
