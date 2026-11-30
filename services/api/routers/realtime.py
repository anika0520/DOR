import logging
from typing import Optional
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

import auth
from config import settings
from database import SessionLocal
from deps import resolve_family_id
from events import manager

logger = logging.getLogger("dor.ws")
router = APIRouter(tags=["realtime"])


def _authorise(family_id: str, token: Optional[str]) -> str:
    """Validate the handshake and return the concrete family id (raises HTTPException on failure)."""
    db = SessionLocal()
    try:
        user = auth.user_from_token(token, db)
        if settings.require_auth and not user:
            raise HTTPException(status_code=401, detail="Authentication required")
        fid = resolve_family_id(family_id, user, db)
        if user:
            auth.verify_family_access(user, fid, db)
        return fid
    finally:
        db.close()


def _origin_allowed(websocket: WebSocket) -> bool:
    origin = websocket.headers.get("origin")
    if not origin:
        return True  # native clients do not send an Origin header
    parsed = urlparse(origin)
    normalised = f"{parsed.scheme}://{parsed.netloc}"
    return normalised in settings.cors_origin_list or not settings.is_production


@router.websocket("/ws/family/{family_id}")
async def family_socket(websocket: WebSocket, family_id: str, token: Optional[str] = Query(default=None)):
    """Sub-second family event stream (SOS, doses, check-ins, messages, documents...).

    Clients may send the text frame `ping` to keep proxies from idling the connection.
    """
    if not _origin_allowed(websocket):
        await websocket.close(code=4403)
        return
    try:
        fid = await run_in_threadpool(_authorise, family_id, token)
    except HTTPException as exc:
        await websocket.close(code=4401 if exc.status_code == 401 else 4403 if exc.status_code == 403 else 4404)
        return

    await manager.connect(fid, websocket)
    try:
        await websocket.send_json({"type": "CONNECTED", "family_id": fid, "data": {}})
        while True:
            message = await websocket.receive_text()
            if message == "ping":
                await websocket.send_json({"type": "PONG", "family_id": fid, "data": {}})
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.debug("WebSocket closed unexpectedly", exc_info=True)
    finally:
        manager.disconnect(fid, websocket)
