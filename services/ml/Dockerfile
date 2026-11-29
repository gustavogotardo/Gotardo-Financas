# syntax=docker/dockerfile:1
# Serviço de ML (categorização e anomalias). Dependências do uv.lock (uv sync --frozen),
# Python 3.14 como no .python-version e no CI, usuário sem privilégios.

# python:3.14-slim
FROM python:3.14-slim@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604 AS build
# uv 0.13.10
COPY --from=ghcr.io/astral-sh/uv:0.13.10@sha256:a3ea1357342c1a4bf9a0c53a3deb1b55379aefa037338d8113d5771efa01774f /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-dev --no-install-project

# python:3.14-slim
FROM python:3.14-slim@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604
RUN groupadd --gid 1000 app \
    && useradd --uid 1000 --gid app --no-create-home --shell /usr/sbin/nologin app
# DATA_DIR (volume ml-data): já pertence ao usuário 1000 para o volume novo
# nascer com o dono certo.
RUN mkdir -p /data && chown 1000:1000 /data

WORKDIR /app
# Código e venv do root, só leitura para o usuário 1000.
COPY --link --from=build /app/.venv /app/.venv
COPY --link app/ app/
ENV PATH=/app/.venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1000:1000

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
