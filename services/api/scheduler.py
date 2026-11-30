"""APScheduler wiring shared by the embedded dev scheduler and the standalone worker fallback."""
import logging

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.schedulers.blocking import BlockingScheduler

import jobs
from config import settings

logger = logging.getLogger("dor.scheduler")


def build_scheduler(blocking: bool = False):
    scheduler = (BlockingScheduler if blocking else BackgroundScheduler)(timezone=settings.timezone)
    for spec in jobs.SCHEDULE:
        common = dict(id=spec.id, max_instances=1, coalesce=True, misfire_grace_time=300, replace_existing=True)
        if spec.cron:
            scheduler.add_job(spec.func, "cron", **spec.cron, **common)
        else:
            scheduler.add_job(spec.func, "interval", seconds=spec.interval_seconds, **common)
    return scheduler
