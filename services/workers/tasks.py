"""Background task definitions.

The job logic lives in the API package (`services/api/jobs.py`) so the same code runs under
Celery (when Redis is configured) and under APScheduler (zero-dependency fallback).
"""
import os
import sys

API_DIR = os.environ.get("DOR_API_DIR") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "api"))
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

import jobs  # noqa: E402
from config import settings  # noqa: E402
from logging_config import configure_logging  # noqa: E402

configure_logging()

# Plain callables: usable directly, from tests, or wrapped as Celery tasks below
medication_reminders = jobs.run_medication_reminders
missed_dose_escalation = jobs.run_missed_dose_escalation
sos_escalation = jobs.run_sos_escalation
appointment_reminders = jobs.run_appointment_reminders
daily_pulse = jobs.run_daily_pulse


def build_celery():
    """Create the Celery app with a beat schedule mirroring `jobs.SCHEDULE`; None if Celery is unavailable."""
    if not settings.redis_url:
        return None
    try:
        from celery import Celery
        from celery.schedules import crontab
    except ImportError:
        return None

    app = Celery("dor", broker=settings.redis_url, backend=settings.redis_url)
    app.conf.update(
        timezone=settings.timezone,
        enable_utc=True,
        task_acks_late=True,
        worker_prefetch_multiplier=1,
        broker_connection_retry_on_startup=True,
    )

    schedule = {}
    for spec in jobs.SCHEDULE:
        name = f"dor.{spec.id}"
        app.task(name=name, ignore_result=True)(spec.func)
        schedule[spec.id] = {
            "task": name,
            "schedule": crontab(**spec.cron) if spec.cron else float(spec.interval_seconds),
        }
    app.conf.beat_schedule = schedule
    return app


celery_app = build_celery()
