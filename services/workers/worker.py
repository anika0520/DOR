"""DOR background worker.

    python worker.py

Uses Celery (worker + beat) when REDIS_URL is set and Celery is installed; otherwise runs the
same schedule on a blocking APScheduler, so the platform works with no Redis in development.
Force a backend with WORKER_BACKEND=celery|apscheduler.
"""
import logging
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import tasks  # noqa: E402  (also puts the API package on sys.path)
from config import settings  # noqa: E402

logger = logging.getLogger("dor.worker")


def run_apscheduler() -> None:
    from scheduler import build_scheduler

    scheduler = build_scheduler(blocking=True)
    logger.info("Starting APScheduler worker with %d jobs", len(scheduler.get_jobs()))
    try:
        scheduler.start()
    except (KeyboardInterrupt, SystemExit):
        logger.info("Worker stopped")


def run_celery() -> None:
    logger.info("Starting Celery worker with embedded beat (broker=%s)", settings.redis_url.split("@")[-1])
    tasks.celery_app.worker_main(["worker", "--beat", "--loglevel=INFO", "--concurrency=2"])


def main() -> None:
    backend = os.environ.get("WORKER_BACKEND", "auto").lower()
    use_celery = backend == "celery" or (backend == "auto" and tasks.celery_app is not None)
    if use_celery:
        if tasks.celery_app is None:
            raise SystemExit("WORKER_BACKEND=celery requires REDIS_URL and the celery package")
        run_celery()
    else:
        run_apscheduler()


if __name__ == "__main__":
    main()
