"""DOR API entrypoint."""
import datetime
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

import models
import runtime
from config import settings
from database import Base, SessionLocal, ensure_pgvector_extension, engine, get_db
from events import redis_bridge
from logging_config import RequestContextMiddleware, configure_logging
from ratelimit import limiter
from routers import (
    ai,
    auth_routes,
    care_circle,
    concierge,
    directory,
    documents,
    family,
    family_voice,
    health,
    location,
    messages,
    privacy,
    realtime,
    sos,
    wellbeing,
)

VERSION = "1.0.0"

configure_logging()
logger = logging.getLogger("dor.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.auto_create_tables:
        ensure_pgvector_extension()
        Base.metadata.create_all(bind=engine)
        if settings.demo_mode and not settings.is_test:
            import seed

            db = SessionLocal()
            try:
                if not seed.seed_if_empty(db):
                    shifted = seed.rebase_demo_dates(db)
                    if shifted:
                        logger.info("Demo dates moved forward %d day(s)", shifted)
            finally:
                db.close()

    redis_bridge.start()
    scheduler = None
    if settings.run_embedded_scheduler:
        from scheduler import build_scheduler

        scheduler = build_scheduler(blocking=False)
        scheduler.start()
        logger.info("Embedded scheduler started with %d jobs", len(scheduler.get_jobs()))

    logger.info(
        "DOR API started",
        extra={"environment": settings.environment, "demo_mode": settings.demo_mode, "require_auth": settings.require_auth},
    )
    try:
        yield
    finally:
        if scheduler:
            scheduler.shutdown(wait=False)
        redis_bridge.stop()
        runtime.shutdown()


app = FastAPI(
    title="DOR API",
    description="Backend API for DOR: Family Presence & Healthcare Platform for Distant Elders",
    version=VERSION,
    lifespan=lifespan,
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/openapi.json",
)

app.state.limiter = limiter

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    expose_headers=["X-Request-ID", "X-TTS-Provider", "Retry-After"],
)
app.add_middleware(RequestContextMiddleware)


# ─── Error handling ──────────────────────────────────────────────

def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "-")


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    body = {"request_id": _request_id(request)}
    if isinstance(exc.detail, dict):
        body["detail"] = exc.detail.get("message", "Request failed")
        body["code"] = exc.detail.get("code")
        if "module" in exc.detail:
            body["module"] = exc.detail["module"]
    else:
        body["detail"] = exc.detail
    return JSONResponse(body, status_code=exc.status_code, headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = [
        {"field": ".".join(str(p) for p in err.get("loc", []) if p not in ("body", "query", "path")), "message": err.get("msg", "")}
        for err in exc.errors()
    ]
    first = errors[0] if errors else None
    detail = f"{first['field']}: {first['message']}" if first and first["field"] else "Validation failed"
    return JSONResponse(
        {"detail": detail, "errors": errors, "request_id": _request_id(request)},
        status_code=422,
    )


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    return JSONResponse(
        {"detail": "Too many requests. Please slow down and try again shortly.", "request_id": _request_id(request)},
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        headers={"Retry-After": "60"},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        {"detail": "Something went wrong on our side. Please try again.", "request_id": _request_id(request)},
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )


# ─── Health ──────────────────────────────────────────────────────

@app.get("/", include_in_schema=False)
def root():
    return {"service": "DOR Backend API", "version": VERSION, "tagline": "दूरियों के पार, अपनों से जुड़ी एक डोर"}


@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "DOR Backend API",
        "version": VERSION,
        "timestamp": datetime.datetime.utcnow().isoformat(),
    }


@app.get("/health/ready")
@app.get("/readiness")
def readiness_check(db: Session = Depends(get_db)):
    try:
        db.query(models.User.id).first()
    except Exception:
        logger.exception("Readiness check failed")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Database unreachable")
    return {"status": "ready", "database": "connected", "timestamp": datetime.datetime.utcnow().isoformat()}


for _router in (
    auth_routes.router,
    family.router,
    health.router,
    sos.router,
    ai.router,
    documents.router,
    concierge.router,
    care_circle.router,
    privacy.router,
    messages.router,
    realtime.router,
    location.router,
    directory.router,
    family_voice.router,
    wellbeing.router,
):
    app.include_router(_router)
