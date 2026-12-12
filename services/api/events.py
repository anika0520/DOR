"""Realtime event fan-out: WebSocket connection manager with an optional Redis bridge.

`publish()` is safe to call from sync route handlers, background threads and the worker
process. Local sockets are notified immediately; when REDIS_URL is configured the event is
also published on a channel so every API replica (and the worker) reaches every socket.
"""
import asyncio
import datetime
import json
import logging
import threading
import uuid
from typing import Any, Dict, Optional, Set, Tuple

from fastapi import WebSocket

from config import settings

logger = logging.getLogger("dor.events")

CHANNEL = "dor:events"
INSTANCE_ID = uuid.uuid4().hex

# Event type names
SOS_TRIGGERED = "SOS_TRIGGERED"
SOS_ACKNOWLEDGED = "SOS_ACKNOWLEDGED"
SOS_RESOLVED = "SOS_RESOLVED"
SOS_ESCALATED = "SOS_ESCALATED"
SOS_UPDATED = "SOS_UPDATED"
MEDICATION_TAKEN = "MEDICATION_TAKEN"
MEDICATION_MISSED = "MEDICATION_MISSED"
MEDICATION_SKIPPED = "MEDICATION_SKIPPED"
MEDICATION_CREATED = "MEDICATION_CREATED"
CHECK_IN = "CHECK_IN"
TIMELINE_EVENT = "TIMELINE_EVENT"
APPOINTMENT_CHANGED = "APPOINTMENT_CHANGED"
MESSAGE_CREATED = "MESSAGE_CREATED"
DOCUMENT_UPLOADED = "DOCUMENT_UPLOADED"
DOCUMENT_PROCESSED = "DOCUMENT_PROCESSED"
SERVICE_REQUEST_CHANGED = "SERVICE_REQUEST_CHANGED"
PERMISSIONS_CHANGED = "PERMISSIONS_CHANGED"
CONTACTS_CHANGED = "CONTACTS_CHANGED"
NOTIFICATION = "NOTIFICATION"
BRIEFING_READY = "BRIEFING_READY"
LOCATION_UPDATED = "LOCATION_UPDATED"
DIRECTORY_CHANGED = "DIRECTORY_CHANGED"
VOICE_CHANGED = "VOICE_CHANGED"
VOICE_ALARM_EVENT = "VOICE_ALARM_EVENT"
REMINDERS_CHANGED = "REMINDERS_CHANGED"
VITALS_LOGGED = "VITALS_LOGGED"
PRESENCE = "PRESENCE"


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: Dict[str, Set[Tuple[WebSocket, asyncio.AbstractEventLoop]]] = {}
        self._lock = threading.Lock()

    async def connect(self, family_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        loop = asyncio.get_running_loop()
        with self._lock:
            self._connections.setdefault(family_id, set()).add((websocket, loop))

    def disconnect(self, family_id: str, websocket: WebSocket) -> None:
        with self._lock:
            conns = self._connections.get(family_id)
            if not conns:
                return
            for entry in list(conns):
                if entry[0] is websocket:
                    conns.discard(entry)
            if not conns:
                self._connections.pop(family_id, None)

    def connection_count(self, family_id: Optional[str] = None) -> int:
        with self._lock:
            if family_id:
                return len(self._connections.get(family_id, ()))
            return sum(len(c) for c in self._connections.values())

    async def _safe_send(self, family_id: str, websocket: WebSocket, message: Dict[str, Any]) -> None:
        try:
            await websocket.send_json(message)
        except Exception:
            self.disconnect(family_id, websocket)

    def publish_local(self, family_id: str, message: Dict[str, Any]) -> None:
        with self._lock:
            targets = list(self._connections.get(family_id, ()))
        for websocket, loop in targets:
            try:
                asyncio.run_coroutine_threadsafe(self._safe_send(family_id, websocket, message), loop)
            except RuntimeError:
                self.disconnect(family_id, websocket)


manager = ConnectionManager()

_redis_client = None
_redis_lock = threading.Lock()


def _get_redis():
    global _redis_client
    if not settings.redis_url:
        return None
    with _redis_lock:
        if _redis_client is None:
            try:
                import redis  # type: ignore

                _redis_client = redis.Redis.from_url(settings.redis_url, socket_timeout=2, socket_connect_timeout=2)
            except Exception:
                logger.warning("Redis unavailable; realtime events stay process-local", exc_info=True)
                return None
        return _redis_client


def publish(family_id: str, event_type: str, data: Optional[Dict[str, Any]] = None) -> None:
    message = {
        "id": uuid.uuid4().hex,
        "type": event_type,
        "family_id": family_id,
        "data": data or {},
        "ts": datetime.datetime.utcnow().isoformat() + "Z",
    }
    manager.publish_local(family_id, message)

    client = _get_redis()
    if client is not None:
        try:
            client.publish(CHANNEL, json.dumps({"origin": INSTANCE_ID, "message": message}, default=str))
        except Exception:
            logger.warning("Failed to publish event to Redis", exc_info=True)


class RedisBridge:
    """Background thread that relays events published by other processes to local sockets."""

    def __init__(self) -> None:
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()

    def start(self) -> None:
        if not settings.redis_url or self._thread:
            return
        self._thread = threading.Thread(target=self._run, name="dor-redis-bridge", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        import time

        while not self._stop.is_set():
            try:
                import redis  # type: ignore

                client = redis.Redis.from_url(settings.redis_url, socket_timeout=None)
                pubsub = client.pubsub(ignore_subscribe_messages=True)
                pubsub.subscribe(CHANNEL)
                for item in pubsub.listen():
                    if self._stop.is_set():
                        return
                    try:
                        payload = json.loads(item["data"])
                        if payload.get("origin") == INSTANCE_ID:
                            continue
                        message = payload["message"]
                        manager.publish_local(message["family_id"], message)
                    except Exception:
                        logger.warning("Malformed realtime event ignored", exc_info=True)
            except Exception:
                logger.warning("Redis bridge disconnected; retrying in 5s", exc_info=True)
                time.sleep(5)


redis_bridge = RedisBridge()
