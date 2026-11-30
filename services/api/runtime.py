"""Tiny background-execution helper for fire-and-forget side effects (SMS, push, WhatsApp)."""
import logging
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

from config import settings

logger = logging.getLogger("dor.runtime")

_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="dor-bg")


def _safe(fn: Callable, *args, **kwargs) -> None:
    try:
        fn(*args, **kwargs)
    except Exception:
        logger.exception("Background task %s failed", getattr(fn, "__name__", fn))


def dispatch_background(fn: Callable, *args, **kwargs) -> None:
    """Run `fn` off the request path. Runs inline under ENVIRONMENT=test for determinism."""
    if settings.is_test:
        _safe(fn, *args, **kwargs)
        return
    _executor.submit(_safe, fn, *args, **kwargs)


def shutdown() -> None:
    _executor.shutdown(wait=False)
