# Cliente mc do Silo (fork comunitário do MinIO Client): dl.min.io deixou de
# servir o binário (HTTP 410). Mesma imagem/digest usada no minio-init dos compose.
FROM pgsty/mc:RELEASE.2026-11-12T00-00-00Z@sha256:b532278b7a3747dbab6fe45eebb40a653efa704e6758e24e9d9ec54fc96c1800 AS mc

FROM alpine:3.20

RUN apk add --no-cache postgresql16-client curl ca-certificates

COPY --from=mc /usr/bin/mc /usr/local/bin/mc

COPY backup.sh /backup.sh
COPY restore.sh /restore.sh
COPY healthcheck.sh /healthcheck.sh
RUN chmod +x /backup.sh /restore.sh /healthcheck.sh

CMD ["/backup.sh"]
