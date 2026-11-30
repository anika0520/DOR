"""Function-calling tools exposed to the AI companion.

Each tool is a thin wrapper over the same domain workflows the REST API uses, so anything the
assistant does (log a dose, book an appointment, raise an SOS) appears on the family timeline,
fires realtime events and respects the parent-controlled privacy matrix.
"""
import datetime
import logging
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

import documents_intel
import domain
import models
from deps import check_module_permission
from timeutil import format_local, local_day_bounds_utc, local_to_utc_naive, utcnow

logger = logging.getLogger("dor.ai.tools")


@dataclass
class ToolContext:
    db: Session
    family_id: str
    user: Optional[models.User]
    actions: List[str] = field(default_factory=list)


# Provider-neutral JSON-schema tool declarations
TOOL_DECLARATIONS: List[Dict[str, Any]] = [
    {
        "name": "get_medications",
        "description": "List the family's active medicines with schedule, remaining stock and today's dose status.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "log_medication_dose",
        "description": "Record that a medicine dose was taken, missed or skipped. Use when the user says they took or skipped a medicine.",
        "parameters": {
            "type": "object",
            "properties": {
                "medication_name": {"type": "string", "description": "Name (or first word of the name) of the medicine"},
                "status": {"type": "string", "enum": ["TAKEN", "MISSED", "SKIPPED"]},
            },
            "required": ["medication_name", "status"],
        },
    },
    {
        "name": "get_appointments",
        "description": "List upcoming doctor appointments in chronological order.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "schedule_appointment",
        "description": "Book a doctor appointment. Convert relative dates (tomorrow, next Monday) to an absolute local date-time.",
        "parameters": {
            "type": "object",
            "properties": {
                "doctor_name": {"type": "string"},
                "date_time": {"type": "string", "description": "Local India time in ISO-8601, e.g. 2026-10-12T11:30:00"},
                "specialty": {"type": "string"},
                "location": {"type": "string"},
            },
            "required": ["doctor_name", "date_time"],
        },
    },
    {
        "name": "trigger_emergency_sos",
        "description": "Raise an emergency SOS to the whole family and trusted responders. ONLY use when the user clearly reports an emergency, fall, severe pain or asks for urgent help.",
        "parameters": {
            "type": "object",
            "properties": {"reason": {"type": "string", "description": "Short description of the emergency"}},
            "required": ["reason"],
        },
    },
    {
        "name": "get_family_pulse",
        "description": "Get today's family pulse: health, medication adherence, appointments, home status and anything needing attention.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "search_documents",
        "description": "Search the family's stored prescriptions, lab reports and other documents by keyword.",
        "parameters": {
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
    },
    {
        "name": "record_check_in",
        "description": "Record a wellbeing check-in on the family timeline.",
        "parameters": {
            "type": "object",
            "properties": {
                "mood": {"type": "string", "enum": ["GREAT", "GOOD", "OKAY", "UNWELL"]},
                "note": {"type": "string"},
            },
            "required": ["mood"],
        },
    },
    {
        "name": "create_service_request",
        "description": "Request home assistance: plumbing, grocery, medicine delivery, transport or an electricity bill payment.",
        "parameters": {
            "type": "object",
            "properties": {
                "service_type": {
                    "type": "string",
                    "enum": [s.value for s in models.ServiceType],
                },
                "description": {"type": "string"},
            },
            "required": ["service_type", "description"],
        },
    },
]

_TOOL_MODULE = {
    "get_medications": models.PermissionModule.MEDICATIONS,
    "log_medication_dose": models.PermissionModule.MEDICATIONS,
    "get_appointments": models.PermissionModule.HEALTH,
    "schedule_appointment": models.PermissionModule.HEALTH,
    "search_documents": models.PermissionModule.DOCUMENTS,
    "create_service_request": models.PermissionModule.FINANCIAL,
}
_WRITE_TOOLS = {"log_medication_dose", "schedule_appointment", "create_service_request"}


def find_medication(db: Session, family_id: str, name: str) -> Optional[models.Medication]:
    needle = (name or "").strip().lower()
    if not needle:
        return None
    meds = (
        db.query(models.Medication)
        .filter(models.Medication.family_id == family_id, models.Medication.is_active == True)  # noqa: E712
        .all()
    )
    for med in meds:
        full = med.name.lower()
        if needle in full or full.split()[0] in needle:
            return med
    return None


def todays_dose_status(db: Session, med: models.Medication) -> Dict[str, Any]:
    start, end = local_day_bounds_utc()
    rows = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.medication_id == med.id,
            models.MedicationEvent.scheduled_time >= start,
            models.MedicationEvent.scheduled_time < end,
        )
        .order_by(models.MedicationEvent.scheduled_time.asc())
        .all()
    )
    taken = [r for r in rows if r.status == models.MedicationEventStatus.TAKEN.value]
    return {
        "taken_today": len(taken),
        "last_taken_at": format_local(taken[-1].actioned_at or taken[-1].scheduled_time) if taken else None,
        "missed_today": sum(1 for r in rows if r.status == models.MedicationEventStatus.MISSED.value),
        "pending_today": sum(1 for r in rows if r.status == models.MedicationEventStatus.SCHEDULED.value),
    }


def upcoming_appointments(db: Session, family_id: str, limit: int = 5) -> List[models.Appointment]:
    return (
        db.query(models.Appointment)
        .filter(
            models.Appointment.family_id == family_id,
            models.Appointment.date >= utcnow(),
            models.Appointment.status != models.AppointmentStatus.CANCELLED.value,
        )
        .order_by(models.Appointment.date.asc())
        .limit(limit)
        .all()
    )


# ─── Tool implementations ────────────────────────────────────────

def _get_medications(ctx: ToolContext, **_: Any) -> Dict[str, Any]:
    meds = (
        ctx.db.query(models.Medication)
        .filter(models.Medication.family_id == ctx.family_id, models.Medication.is_active == True)  # noqa: E712
        .all()
    )
    return {
        "medications": [
            {
                "name": m.name,
                "dosage": m.dosage,
                "schedule": m.schedule,
                "stock_remaining": m.stock,
                **todays_dose_status(ctx.db, m),
            }
            for m in meds
        ]
    }


def _log_medication_dose(ctx: ToolContext, medication_name: str = "", status: str = "TAKEN", **_: Any) -> Dict[str, Any]:
    status = (status or "TAKEN").upper()
    if status not in ("TAKEN", "MISSED", "SKIPPED"):
        return {"error": "status must be TAKEN, MISSED or SKIPPED"}
    med = find_medication(ctx.db, ctx.family_id, medication_name)
    if not med:
        return {"error": f"No active medicine matching '{medication_name}'"}
    result = domain.record_dose(
        ctx.db, ctx.family_id, med, status, ctx.user.id if ctx.user else None, source="AI Companion"
    )
    ctx.actions.append(f"Recorded {med.name} dose as {status}")
    return {"ok": True, "medication": med.name, "status": status, "remaining_stock": result["remaining_stock"]}


def _get_appointments(ctx: ToolContext, **_: Any) -> Dict[str, Any]:
    return {
        "appointments": [
            {
                "doctor": domain.doctor_display(a.doctor_name),
                "specialty": a.specialty,
                "when": format_local(a.date, "%A, %d %b %Y at %I:%M %p"),
                "location": a.location,
                "status": a.status,
            }
            for a in upcoming_appointments(ctx.db, ctx.family_id)
        ]
    }


def _schedule_appointment(
    ctx: ToolContext,
    doctor_name: str = "",
    date_time: str = "",
    specialty: Optional[str] = None,
    location: Optional[str] = None,
    **_: Any,
) -> Dict[str, Any]:
    try:
        parsed = datetime.datetime.fromisoformat((date_time or "").replace("Z", "+00:00"))
    except ValueError:
        return {"error": "date_time must be ISO-8601, e.g. 2026-10-12T11:30:00"}
    when = local_to_utc_naive(parsed) if parsed.tzinfo is None else parsed.astimezone(datetime.timezone.utc).replace(tzinfo=None)
    if when < utcnow():
        return {"error": "The requested time is in the past"}
    if not doctor_name.strip():
        return {"error": "doctor_name is required"}
    appt = domain.create_appointment(
        ctx.db,
        ctx.family_id,
        doctor_name.strip()[:100],
        when,
        specialty=specialty,
        location=location,
        actor_id=ctx.user.id if ctx.user else None,
    )
    ctx.actions.append(f"Scheduled appointment with {domain.doctor_display(appt.doctor_name)}")
    return {"ok": True, "doctor": domain.doctor_display(appt.doctor_name), "when": format_local(when, "%A, %d %b at %I:%M %p")}


def _trigger_emergency_sos(ctx: ToolContext, reason: str = "", **_: Any) -> Dict[str, Any]:
    user_id = ctx.user.id if ctx.user else None
    if user_id is None:
        parents = domain.family_parents(ctx.db, ctx.family_id)
        user_id = parents[0].id if parents else None
    alert = domain.raise_sos(
        ctx.db, ctx.family_id, user_id, note=(reason or "Emergency requested via AI companion")[:500], source="VOICE"
    )
    ctx.actions.append("Triggered Emergency SOS")
    return {"ok": True, "alert_id": alert.id, "notified": "family and trusted responders"}


def _get_family_pulse(ctx: ToolContext, **_: Any) -> Dict[str, Any]:
    return domain.compute_pulse(ctx.db, ctx.family_id).model_dump()


def _search_documents(ctx: ToolContext, query: str = "", **_: Any) -> Dict[str, Any]:
    hits = documents_intel.search_documents(ctx.db, ctx.family_id, query, limit=3)
    return {
        "results": [
            {"title": h["document"].title, "type": h["document"].doc_type, "snippet": h["snippet"]} for h in hits
        ]
    }


def _record_check_in(ctx: ToolContext, mood: str = "GOOD", note: Optional[str] = None, **_: Any) -> Dict[str, Any]:
    mood = mood.upper() if mood and mood.upper() in domain.MOOD_LABEL else "GOOD"
    domain.record_checkin(ctx.db, ctx.family_id, ctx.user, mood, note)
    ctx.actions.append("Recorded wellbeing check-in")
    return {"ok": True, "mood": mood}


def _create_service_request(ctx: ToolContext, service_type: str = "OTHER", description: str = "", **_: Any) -> Dict[str, Any]:
    if service_type not in {s.value for s in models.ServiceType}:
        service_type = models.ServiceType.OTHER.value
    from routers.concierge import create_service_request_record  # local import avoids a cycle

    req = create_service_request_record(
        ctx.db,
        ctx.family_id,
        ctx.user.id if ctx.user else None,
        service_type=service_type,
        title=service_type.replace("_", " ").title(),
        description=description[:1000],
    )
    ctx.actions.append(f"Created {service_type.replace('_', ' ').lower()} request")
    return {"ok": True, "request_id": req.id, "status": req.status}


_IMPLEMENTATIONS: Dict[str, Callable[..., Dict[str, Any]]] = {
    "get_medications": _get_medications,
    "log_medication_dose": _log_medication_dose,
    "get_appointments": _get_appointments,
    "schedule_appointment": _schedule_appointment,
    "trigger_emergency_sos": _trigger_emergency_sos,
    "get_family_pulse": _get_family_pulse,
    "search_documents": _search_documents,
    "record_check_in": _record_check_in,
    "create_service_request": _create_service_request,
}


def run_tool(ctx: ToolContext, name: str, args: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    impl = _IMPLEMENTATIONS.get(name)
    if impl is None:
        return {"error": f"Unknown tool {name}"}
    module = _TOOL_MODULE.get(name)
    try:
        if module is not None:
            check_module_permission(ctx.db, ctx.family_id, ctx.user, module, write=name in _WRITE_TOOLS)
        return impl(ctx, **(args or {}))
    except HTTPException as exc:
        detail = exc.detail.get("message") if isinstance(exc.detail, dict) else str(exc.detail)
        return {"error": f"Access restricted by privacy settings: {detail}"}
    except TypeError as exc:
        return {"error": f"Invalid arguments: {exc}"}
    except Exception:
        logger.exception("AI tool %s failed", name)
        ctx.db.rollback()
        return {"error": "The action could not be completed"}
