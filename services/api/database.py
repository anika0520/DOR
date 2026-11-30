import logging
import os

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker, declarative_base

from config import settings, BASE_DIR

logger = logging.getLogger("dor.database")


def _resolve_database_url() -> str:
    url = settings.database_url
    if not url:
        return "sqlite:///" + os.path.join(BASE_DIR, "dor.db")
    # Normalise bare postgres URLs onto the psycopg2 driver
    if url.startswith("postgres://"):
        url = "postgresql+psycopg2://" + url[len("postgres://"):]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg2://" + url[len("postgresql://"):]
    return url


SQLALCHEMY_DATABASE_URL = _resolve_database_url()
IS_SQLITE = SQLALCHEMY_DATABASE_URL.startswith("sqlite")


def _pgvector_importable() -> bool:
    try:
        import pgvector.sqlalchemy  # noqa: F401
    except ImportError:
        return False
    return True


# pgvector is optional: PostgreSQL only, opt-in via USE_PGVECTOR, and the client library must be installed.
PGVECTOR_ENABLED = bool(settings.use_pgvector and not IS_SQLITE and _pgvector_importable())
if settings.use_pgvector and not PGVECTOR_ENABLED:
    logger.warning(
        "USE_PGVECTOR is set but pgvector is unavailable (needs PostgreSQL and the pgvector package); "
        "using in-process cosine similarity"
    )

if IS_SQLITE:
    engine = create_engine(
        SQLALCHEMY_DATABASE_URL,
        connect_args={"check_same_thread": False, "timeout": 30},
    )

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()
else:
    engine = create_engine(
        SQLALCHEMY_DATABASE_URL,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=20,
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def ensure_pgvector_extension() -> None:
    """Create the `vector` extension (requires a pgvector-enabled PostgreSQL) before tables are created."""
    if not PGVECTOR_ENABLED:
        return
    with engine.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
