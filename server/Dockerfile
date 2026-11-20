FROM ghcr.io/astral-sh/uv:0.13.4 AS uv
FROM python:3.14-slim-bookworm

ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY --from=uv /uv /bin/uv
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --locked --no-dev
COPY server/app ./app
COPY server/alembic ./alembic
COPY server/alembic.ini ./
ENV PATH="/app/.venv/bin:$PATH"
USER 10001:10001
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:create_app --factory --host 0.0.0.0 --port 8000 --ws-max-size 4096"]
