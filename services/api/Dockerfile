# syntax=docker/dockerfile:1

# ── Stage 1: build the dependency virtualenv (compilers never reach the runtime image) ──
FROM python:3.12-slim AS builder

ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
# Set INSTALL_OCR=true to add local Tesseract OCR bindings for image prescriptions
ARG INSTALL_OCR=false

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
WORKDIR /build
COPY requirements.txt .
RUN pip install -r requirements.txt \
    && if [ "$INSTALL_OCR" = "true" ]; then pip install pytesseract Pillow; fi

# ── Stage 2: minimal runtime ────────────────────────────────────
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH"
ARG INSTALL_OCR=false

RUN apt-get update \
    && apt-get install -y --no-install-recommends libpq5 curl \
    && if [ "$INSTALL_OCR" = "true" ]; then apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-hin; fi \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 dor

COPY --from=builder /opt/venv /opt/venv
WORKDIR /app
COPY . .
RUN chmod +x docker-entrypoint.sh && mkdir -p /data/uploads && chown -R dor:dor /data /app

ENV UPLOAD_DIR=/data/uploads \
    ENVIRONMENT=production \
    PORT=8000
VOLUME ["/data/uploads"]
USER dor
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${PORT}/health || exit 1

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT} --workers ${WEB_CONCURRENCY:-2} --proxy-headers --forwarded-allow-ips=${FORWARDED_ALLOW_IPS:-127.0.0.1}"]
