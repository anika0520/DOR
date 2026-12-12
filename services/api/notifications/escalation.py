"""Emergency escalation: WhatsApp Cloud API broadcast, SMS fan-out and Twilio Voice IVR calls."""
import datetime
import logging
import re
from dataclasses import dataclass
from typing import List, Optional
from xml.sax.saxutils import escape

import httpx
from sqlalchemy.orm import Session

import events
import models
from config import settings
from database import SessionLocal
from notifications.push import PushMessage, send_push_to_users
from notifications.service import family_user_ids, notify_users
from notifications.sms import ConsoleSmsProvider, get_sms_provider
from timeline import add_timeline_event
from timeutil import format_local, utcnow

logger = logging.getLogger("dor.escalation")


@dataclass
class Recipient:
    name: str
    phone: str
    source: str  # family | trusted
    user_id: Optional[str] = None


def get_sos_recipients(db: Session, alert: models.SOSAlert) -> List[Recipient]:
    """Family members (other than the person in distress) plus trusted contacts who opted in."""
    seen = set()
    recipients: List[Recipient] = []

    members = (
        db.query(models.User)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(models.FamilyMember.family_id == alert.family_id)
        .all()
    )
    for user in members:
        if user.id == alert.triggered_by or user.phone in seen:
            continue
        seen.add(user.phone)
        recipients.append(Recipient(user.name, user.phone, "family", user.id))

    contacts = (
        db.query(models.TrustedContact)
        .filter(models.TrustedContact.family_id == alert.family_id, models.TrustedContact.can_receive_sos == True)  # noqa: E712
        .all()
    )
    for contact in contacts:
        if contact.phone in seen:
            continue
        seen.add(contact.phone)
        recipients.append(Recipient(contact.name, contact.phone, "trusted"))
    return recipients


def build_sos_message(db: Session, alert: models.SOSAlert) -> str:
    person = db.query(models.User).filter(models.User.id == alert.triggered_by).first() if alert.triggered_by else None
    who = person.name if person else "A family member"
    lines = [f"DOR EMERGENCY: {who} has triggered an SOS and needs help."]
    if alert.note:
        lines.append(f"Note: {alert.note}")

    if alert.latitude is not None and alert.longitude is not None:
        lines.append(f"Live location: https://maps.google.com/?q={alert.latitude},{alert.longitude}")
    else:
        lines.append("Live location: not shared by device")

    appt = (
        db.query(models.Appointment)
        .filter(
            models.Appointment.family_id == alert.family_id,
            models.Appointment.status != models.AppointmentStatus.CANCELLED.value,
        )
        .order_by(models.Appointment.date.desc())
        .first()
    )
    doctor_contact = (
        db.query(models.TrustedContact)
        .filter(
            models.TrustedContact.family_id == alert.family_id,
            models.TrustedContact.relationship_type == models.ContactRelationship.LOCAL_DOCTOR.value,
        )
        .first()
    )
    if doctor_contact:
        lines.append(f"Local doctor: {doctor_contact.name} ({doctor_contact.phone})")
    if appt:
        name = appt.doctor_name if appt.doctor_name.startswith("Dr.") else f"Dr. {appt.doctor_name}"
        where = f" at {appt.location}" if appt.location else ""
        lines.append(f"Treating doctor: {name}{' - ' + appt.specialty if appt.specialty else ''}{where}")

    lines.append(f"Time: {format_local(alert.created_at, '%d %b, %I:%M %p')} IST")
    lines.append("Please call immediately or acknowledge the alert in the DOR app.")
    return "\n".join(lines)


# ─── Channel senders ─────────────────────────────────────────────

def _wa_number(phone: str) -> str:
    return re.sub(r"\D", "", phone)


def whatsapp_configured() -> bool:
    return bool(settings.whatsapp_phone_number_id and settings.whatsapp_access_token)


def send_whatsapp(phone: str, text: str) -> bool:
    """Send via the Meta WhatsApp Cloud API (approved template when WHATSAPP_TEMPLATE_NAME is set)."""
    if not whatsapp_configured():
        logger.info("[whatsapp-console] to=%s body=%s", phone, text.replace("\n", " | "))
        return False

    url = f"https://graph.facebook.com/{settings.whatsapp_api_version}/{settings.whatsapp_phone_number_id}/messages"
    if settings.whatsapp_template_name:
        flat = re.sub(r"\s*\n+\s*", " | ", text)
        payload = {
            "messaging_product": "whatsapp",
            "to": _wa_number(phone),
            "type": "template",
            "template": {
                "name": settings.whatsapp_template_name,
                "language": {"code": settings.whatsapp_template_lang},
                "components": [{"type": "body", "parameters": [{"type": "text", "text": flat[:1000]}]}],
            },
        }
    else:
        payload = {
            "messaging_product": "whatsapp",
            "to": _wa_number(phone),
            "type": "text",
            "text": {"preview_url": True, "body": text},
        }
    try:
        res = httpx.post(
            url,
            json=payload,
            headers={"Authorization": f"Bearer {settings.whatsapp_access_token}"},
            timeout=10,
        )
        if res.status_code in (200, 201):
            return True
        logger.error("WhatsApp send failed: %s %s", res.status_code, res.text[:200])
    except httpx.HTTPError:
        logger.exception("WhatsApp request error")
    return False


def voice_configured() -> bool:
    return bool(settings.twilio_account_sid and settings.twilio_auth_token and settings.twilio_from_number)


def place_ivr_call(phone: str, message: str) -> bool:
    """Place an automated Twilio Voice call that reads the alert twice."""
    if not voice_configured():
        logger.info("[ivr-console] would call %s: %s", phone, message)
        return False

    safe = escape(message)
    twiml = (
        "<Response>"
        f'<Say language="hi-IN" voice="Polly.Aditi">{safe}</Say>'
        '<Pause length="1"/>'
        f'<Say language="en-IN" voice="Polly.Aditi">{safe}</Say>'
        "</Response>"
    )
    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Calls.json"
    try:
        res = httpx.post(
            url,
            data={"To": phone, "From": settings.twilio_from_number, "Twiml": twiml},
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            timeout=15,
        )
        if res.status_code in (200, 201):
            return True
        logger.error("Twilio call failed: %s %s", res.status_code, res.text[:200])
    except httpx.HTTPError:
        logger.exception("Twilio voice request error")
    return False


# ─── Orchestration ───────────────────────────────────────────────

def dispatch_sos_alert(alert_id: str) -> None:
    """First-line fan-out when an SOS is raised: push, SMS and WhatsApp to everyone who should know."""
    db = SessionLocal()
    try:
        alert = db.query(models.SOSAlert).filter(models.SOSAlert.id == alert_id).first()
        if not alert:
            return
        text = build_sos_message(db, alert)
        recipients = get_sos_recipients(db, alert)

        member_ids = [r.user_id for r in recipients if r.user_id]
        push_sent = send_push_to_users(
            member_ids,
            PushMessage(
                title="Emergency SOS",
                body=text.split("\n")[0],
                data={"kind": "SOS", "alert_id": alert.id, "family_id": alert.family_id},
                high_priority=True,
            ),
        )

        sms = get_sms_provider()
        sms_live = not isinstance(sms, ConsoleSmsProvider)
        wa_sent = sms_sent = 0
        for recipient in recipients:
            if sms.send(recipient.phone, text[:320]) and sms_live:
                sms_sent += 1
            if send_whatsapp(recipient.phone, text):
                wa_sent += 1

        alert.escalation_level = max(alert.escalation_level or 0, 1)
        if wa_sent:
            alert.whatsapp_sent_at = utcnow()
        db.commit()

        total = len(recipients)
        parts = [f"In-app alert to {len(member_ids)} family member(s)"]
        parts.append(f"push attempted on {push_sent} registered device(s)" if push_sent else "no registered push devices")
        parts.append(f"SMS sent to {sms_sent} of {total}" if sms_live else "SMS not configured")
        parts.append(f"WhatsApp sent to {wa_sent} of {total}" if whatsapp_configured() else "WhatsApp not configured")
        _log_update(db, alert, "DELIVERY", "; ".join(parts) + ". DOR does not contact 112/ambulance services.")
    except Exception:
        logger.exception("SOS dispatch failed for %s", alert_id)
        db.rollback()
    finally:
        db.close()


def escalate_unacknowledged_sos(db: Session, now: Optional[datetime.datetime] = None) -> int:
    """IVR-call every recipient for SOS alerts unacknowledged beyond the escalation window."""
    now = now or utcnow()
    cutoff = now - datetime.timedelta(minutes=settings.sos_escalation_minutes)
    alerts = (
        db.query(models.SOSAlert)
        .filter(
            models.SOSAlert.status == models.SOSStatus.ACTIVE.value,
            models.SOSAlert.created_at <= cutoff,
            models.SOSAlert.ivr_called_at.is_(None),
            models.SOSAlert.is_drill == False,  # noqa: E712
        )
        .all()
    )

    escalated = 0
    for alert in alerts:
        person = db.query(models.User).filter(models.User.id == alert.triggered_by).first() if alert.triggered_by else None
        who = person.name if person else "A family member"
        minutes = int((now - alert.created_at).total_seconds() // 60)
        spoken = (
            f"Emergency alert from DOR. {who} triggered an S O S {minutes} minutes ago and nobody has responded. "
            "Please call them or open the DOR app immediately."
        )
        recipients = get_sos_recipients(db, alert)
        calls = sum(1 for r in recipients if place_ivr_call(r.phone, spoken))

        alert.ivr_called_at = now
        alert.escalation_level = 2
        db.commit()

        detail = (
            f"No one acknowledged within {settings.sos_escalation_minutes} minutes. "
            f"Automated voice calls placed to {calls} of {len(recipients)} contacts."
            if voice_configured()
            else "No one acknowledged in time. Voice provider not configured, so IVR calls were logged only."
        )
        _log_update(db, alert, "ESCALATION", detail)
        add_timeline_event(db, alert.family_id, "EMERGENCY", "SOS escalated: IVR calls triggered", detail, "CRITICAL")
        notify_users(
            db,
            alert.family_id,
            family_user_ids(db, alert.family_id, exclude=[alert.triggered_by] if alert.triggered_by else []),
            kind="SOS",
            title="SOS still unacknowledged",
            body=detail,
            severity="CRITICAL",
            high_priority=True,
        )
        events.publish(alert.family_id, events.SOS_ESCALATED, {"alert_id": alert.id, "calls": calls})
        escalated += 1

    escalated += _escalate_stalled_responders(db, now)
    return escalated


def _log_update(db: Session, alert: models.SOSAlert, kind: str, message: str) -> None:
    db.add(models.SOSUpdate(alert_id=alert.id, family_id=alert.family_id, kind=kind, status=alert.status, message=message))
    db.commit()


def _escalate_stalled_responders(db: Session, now: datetime.datetime) -> int:
    """A responder who was assigned but has not started within the window: tell the family to reassign."""
    cutoff = now - datetime.timedelta(minutes=settings.sos_escalation_minutes)
    stalled = (
        db.query(models.SOSAlert)
        .filter(
            models.SOSAlert.status == models.SOSStatus.RESPONDER_ASSIGNED.value,
            models.SOSAlert.responder_assigned_at <= cutoff,
            models.SOSAlert.is_drill == False,  # noqa: E712
        )
        .all()
    )
    count = 0
    for alert in stalled:
        already = (
            db.query(models.SOSUpdate.id)
            .filter(
                models.SOSUpdate.alert_id == alert.id,
                models.SOSUpdate.kind == "ESCALATION",
                models.SOSUpdate.created_at >= alert.responder_assigned_at,
            )
            .first()
        )
        if already:
            continue
        detail = (
            f"{alert.responder_name} has not confirmed they are on the way after "
            f"{settings.sos_escalation_minutes} minutes. Please call them or assign someone else."
        )
        _log_update(db, alert, "ESCALATION", detail)
        notify_users(
            db,
            alert.family_id,
            family_user_ids(db, alert.family_id, exclude=[alert.triggered_by] if alert.triggered_by else []),
            kind="SOS",
            title="Responder has not started",
            body=detail,
            severity="CRITICAL",
            high_priority=True,
        )
        events.publish(alert.family_id, events.SOS_ESCALATED, {"alert_id": alert.id, "stage": "responder"})
        count += 1
    return count
