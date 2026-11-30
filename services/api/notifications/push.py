"""Push delivery: Expo push (mobile), FCM HTTP v1 (Android/iOS native tokens) and Web Push (VAPID).

Every sender is best-effort and never raises; devices reported as unregistered are pruned.
"""
import json
import logging
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional

import httpx

import models
from config import settings
from database import SessionLocal

logger = logging.getLogger("dor.push")

EXPO_URL = "https://exp.host/--/api/v2/push/send"


@dataclass
class PushMessage:
    title: str
    body: str
    data: Dict[str, str] = field(default_factory=dict)
    high_priority: bool = False


def _is_expo_token(token: str) -> bool:
    return token.startswith("ExponentPushToken[") or token.startswith("ExpoPushToken[")


def _send_expo(tokens: List[str], msg: PushMessage) -> List[str]:
    """Returns tokens that Expo reports as no longer registered."""
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if settings.expo_access_token:
        headers["Authorization"] = f"Bearer {settings.expo_access_token}"
    payload = [
        {
            "to": t,
            "title": msg.title,
            "body": msg.body,
            "data": msg.data,
            "sound": "default",
            "priority": "high" if msg.high_priority else "default",
            "channelId": "emergency" if msg.high_priority else "default",
        }
        for t in tokens
    ]
    dead: List[str] = []
    try:
        res = httpx.post(EXPO_URL, json=payload, headers=headers, timeout=10)
        tickets = res.json().get("data", [])
        for token, ticket in zip(tokens, tickets):
            if ticket.get("status") == "error" and ticket.get("details", {}).get("error") == "DeviceNotRegistered":
                dead.append(token)
    except (httpx.HTTPError, ValueError):
        logger.exception("Expo push failed")
    return dead


_fcm_state: Dict[str, object] = {}


def _fcm_access_token() -> Optional[str]:
    if not settings.fcm_service_account_file:
        return None
    try:
        from google.auth.transport.requests import Request  # type: ignore
        from google.oauth2 import service_account  # type: ignore

        creds = _fcm_state.get("creds")
        if creds is None:
            creds = service_account.Credentials.from_service_account_file(
                settings.fcm_service_account_file,
                scopes=["https://www.googleapis.com/auth/firebase.messaging"],
            )
            _fcm_state["creds"] = creds
            with open(settings.fcm_service_account_file, "r", encoding="utf-8") as fh:
                _fcm_state["project_id"] = json.load(fh).get("project_id")
        if not creds.valid:
            creds.refresh(Request())
        return creds.token
    except ImportError:
        logger.error("FCM requires the google-auth package (pip install google-auth)")
    except Exception:
        logger.exception("Could not obtain FCM access token")
    return None


def _send_fcm(token: str, msg: PushMessage) -> bool:
    """Returns False when the token should be pruned."""
    access = _fcm_access_token()
    project_id = _fcm_state.get("project_id")
    if not access or not project_id:
        logger.info("[push-console] FCM not configured; would send to %s: %s", token[:12], msg.title)
        return True
    body = {
        "message": {
            "token": token,
            "notification": {"title": msg.title, "body": msg.body},
            "data": {k: str(v) for k, v in msg.data.items()},
            "android": {"priority": "HIGH" if msg.high_priority else "NORMAL"},
            "apns": {"headers": {"apns-priority": "10" if msg.high_priority else "5"}},
        }
    }
    try:
        res = httpx.post(
            f"https://fcm.googleapis.com/v1/projects/{project_id}/messages:send",
            json=body,
            headers={"Authorization": f"Bearer {access}"},
            timeout=10,
        )
        if res.status_code == 404 or "UNREGISTERED" in res.text:
            return False
        if res.status_code >= 400:
            logger.error("FCM error %s: %s", res.status_code, res.text[:200])
    except httpx.HTTPError:
        logger.exception("FCM request failed")
    return True


def _send_webpush(token: str, msg: PushMessage) -> bool:
    if not (settings.vapid_private_key and settings.vapid_public_key):
        logger.info("[push-console] Web Push not configured; would send: %s", msg.title)
        return True
    try:
        from pywebpush import WebPushException, webpush  # type: ignore
    except ImportError:
        logger.error("Web Push requires the pywebpush package (pip install pywebpush)")
        return True
    try:
        webpush(
            subscription_info=json.loads(token),
            data=json.dumps({"title": msg.title, "body": msg.body, "data": msg.data}),
            vapid_private_key=settings.vapid_private_key,
            vapid_claims={"sub": settings.vapid_subject},
            ttl=3600 if msg.high_priority else 600,
            headers={"Urgency": "high" if msg.high_priority else "normal"},
        )
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (404, 410):
            return False
        logger.error("Web Push failed: %s", exc)
    except (ValueError, TypeError):
        logger.error("Invalid Web Push subscription token")
        return False
    return True


def send_push_to_users(user_ids: Iterable[str], msg: PushMessage) -> int:
    """Deliver to every registered device of the given users. Returns attempted device count."""
    ids = list(dict.fromkeys(user_ids))
    if not ids:
        return 0
    db = SessionLocal()
    try:
        devices = db.query(models.UserDevice).filter(models.UserDevice.user_id.in_(ids)).all()
        if not devices:
            return 0

        expo_devices = [d for d in devices if _is_expo_token(d.token)]
        dead_tokens: List[str] = []
        if expo_devices:
            dead_tokens.extend(_send_expo([d.token for d in expo_devices], msg))

        for device in devices:
            if _is_expo_token(device.token):
                continue
            if device.platform == models.DevicePlatform.WEB.value:
                alive = _send_webpush(device.token, msg)
            else:
                alive = _send_fcm(device.token, msg)
            if not alive:
                dead_tokens.append(device.token)

        if dead_tokens:
            db.query(models.UserDevice).filter(models.UserDevice.token.in_(dead_tokens)).delete(
                synchronize_session=False
            )
            db.commit()
        return len(devices)
    except Exception:
        logger.exception("Push dispatch failed")
        return 0
    finally:
        db.close()
