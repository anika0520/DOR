# syntax=docker/dockerfile:1
# Build context: ./services  (docker compose handles this)
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DOR_API_DIR=/app/api

RUN apt-get update \
    && apt-get install -y --no-install-recommends libpq5 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 dor

WORKDIR /app
COPY api/requirements.txt api/requirements.txt
COPY workers/requirements.txt workers/requirements.txt
RUN pip install -r workers/requirements.txt

COPY api/ api/
COPY workers/ workers/
RUN mkdir -p /data/uploads && chown -R dor:dor /data /app
ENV UPLOAD_DIR=/data/uploads RUN_EMBEDDED_SCHEDULER=false

USER dor
WORKDIR /app/workers
CMD ["python", "worker.py"]
