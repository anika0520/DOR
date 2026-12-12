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
    pending: List[models.AIPendingAction] = field(default_factory=list)
    sources: List[Dict[str, Any]] = field(default_factory=list)
    confirmed: bool = False  # True only when executing an action the user explicitly confirmed


PENDING_TTL = datetime.timedelta(minutes=10)


# Provider-neutral JSON-schema tool declarations
TOOL_DECLARATIONS: List[Dict[str, Any]] = [
    {
        "name": "get_medications",
        "description": "List the family's active medicines with schedule, remaining stock and today's dose status.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "log_medication_dose",
        "description": "Propose recording that a medicine dose was taken, missed or skipped. The user must tap Confirm before it is saved.",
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
        "description": "Propose booking a doctor appointment (user must confirm). Convert relative dates (tomorrow, next Monday) to an absolute local date-time.",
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
        "description": "Prepare an emergency SOS to the family and trusted responders; the user confirms with one tap. ONLY use when the user clearly reports an emergency, fall, severe pain or asks for urgent help.",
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
        "description": "Propose a home assistance request (user must confirm): plumbing, electrician, appliance repair, grocery, medicine delivery, transport or a bill.",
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
CONFIRM_TOOLS = {"log_medication_dose", "schedule_appointment", "trigger_emergency_sos", "create_service_request"}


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
    for h in hits:
        doc = h["document"]
        if all(src["document_id"] != doc.id for src in ctx.sources):
            ctx.sources.append({"document_id": doc.id, "title": doc.title, "doc_type": doc.doc_type, "snippet": h["snippet"][:300]})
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


# ─── Confirmation previews ───────────────────────────────────────
# Each preview validates the arguments against live data and returns a human summary, without
# changing anything. Nothing consequential happens until the user confirms.

def _preview_log_dose(ctx: ToolContext, medication_name: str = "", status: str = "TAKEN", **_: Any) -> Dict[str, Any]:
    status = (status or "TAKEN").upper()
    if status not in ("TAKEN", "MISSED", "SKIPPED"):
        return {"error": "status must be TAKEN, MISSED or SKIPPED"}
    med = find_medication(ctx.db, ctx.family_id, medication_name)
    if not med:
        return {"error": f"No active medicine matching '{medication_name}'"}
    return {"summary": f"Mark {med.name} as {status.lower()}", "args": {"medication_name": med.name, "status": status}}


def _preview_schedule(ctx: ToolContext, doctor_name: str = "", date_time: str = "", specialty: Optional[str] = None, location: Optional[str] = None, **_: Any) -> Dict[str, Any]:
    try:
        parsed = datetime.datetime.fromisoformat((date_time or "").replace("Z", "+00:00"))
    except ValueError:
        return {"error": "date_time must be ISO-8601, e.g. 2026-10-12T11:30:00"}
    when = local_to_utc_naive(parsed) if parsed.tzinfo is None else parsed.astimezone(datetime.timezone.utc).replace(tzinfo=None)
    if when < utcnow():
        return {"error": "The requested time is in the past"}
    if not (doctor_name or "").strip():
        return {"error": "doctor_name is required"}
    place = f" at {location}" if location else ""
    return {
        "summary": f"Book {domain.doctor_display(doctor_name.strip())} on {format_local(when, '%a %d %b at %I:%M %p')}{place}",
        "args": {"doctor_name": doctor_name, "date_time": date_time, "specialty": specialty, "location": location},
    }


def _preview_sos(ctx: ToolContext, reason: str = "", **_: Any) -> Dict[str, Any]:
    return {"summary": "Send an emergency SOS to your family and trusted contacts", "args": {"reason": reason}}


def _preview_service(ctx: ToolContext, service_type: str = "OTHER", description: str = "", **_: Any) -> Dict[str, Any]:
    if service_type not in {s.value for s in models.ServiceType}:
        service_type = models.ServiceType.OTHER.value
    label = service_type.replace("_", " ").lower()
    detail = f": {description[:80]}" if description else ""
    return {"summary": f"Ask for {label} help{detail}", "args": {"service_type": service_type, "description": description}}


_PREVIEWS: Dict[str, Callable[..., Dict[str, Any]]] = {
    "log_medication_dose": _preview_log_dose,
    "schedule_appointment": _preview_schedule,
    "trigger_emergency_sos": _preview_sos,
    "create_service_request": _preview_service,
}


def _propose(ctx: ToolContext, name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    preview = _PREVIEWS[name](ctx, **args)
    if preview.get("error"):
        return preview
    clean_args = {k: v for k, v in preview["args"].items() if v is not None}
    user_id = ctx.user.id if ctx.user else None
    now = utcnow()
    existing = (
        ctx.db.query(models.AIPendingAction)
        .filter(
            models.AIPendingAction.family_id == ctx.family_id,
            models.AIPendingAction.user_id == user_id,
            models.AIPendingAction.tool == name,
            models.AIPendingAction.status == "PENDING",
            models.AIPendingAction.expires_at > now,
        )
        .all()
    )
    row = next((r for r in existing if r.arguments == clean_args), None)
    if row is None:
        row = models.AIPendingAction(
            family_id=ctx.family_id,
            user_id=user_id,
            tool=name,
            arguments=clean_args,
            summary=preview["summary"],
            expires_at=now + PENDING_TTL,
        )
        ctx.db.add(row)
        ctx.db.commit()
        ctx.db.refresh(row)
    if all(p.id != row.id for p in ctx.pending):
        ctx.pending.append(row)
    return {
        "status": "awaiting_user_confirmation",
        "summary": row.summary,
        "note": "Nothing has been saved yet. Tell the user what you will do and ask them to tap Confirm.",
    }


class PendingActionError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def resolve_pending_action(
    db: Session, family_id: str, user: Optional[models.User], action_id: str, confirm: bool
) -> Dict[str, Any]:
    row = (
        db.query(models.AIPendingAction)
        .filter(models.AIPendingAction.id == action_id, models.AIPendingAction.family_id == family_id)
        .first()
    )
    if not row:
        raise PendingActionError(404, "This request was not found")
    if row.user_id and (not user or user.id != row.user_id):
        raise PendingActionError(403, "Only the person who asked DOR can confirm this")
    if row.status != "PENDING":
        raise PendingActionError(409, f"This request was already {row.status.lower()}")
    now = utcnow()
    if row.expires_at <= now:
        row.status = "EXPIRED"
        row.resolved_at = now
        db.commit()
        raise PendingActionError(410, "This request expired. Please ask DOR again.")

    if not confirm:
        row.status = "CANCELLED"
        row.resolved_at = now
        db.commit()
        return {"status": "CANCELLED", "message": "Okay, I won't do that.", "actions_taken": [], "result": None}

    ctx = ToolContext(db=db, family_id=family_id, user=user, confirmed=True)
    result = run_tool(ctx, row.tool, row.arguments or {})
    row.resolved_at = utcnow()
    row.result = result
    row.status = "FAILED" if result.get("error") else "CONFIRMED"
    db.commit()
    if result.get("error"):
        return {"status": "FAILED", "message": result["error"], "actions_taken": [], "result": result}
    return {"status": "CONFIRMED", "message": f"Done: {row.summary}.", "actions_taken": list(ctx.actions), "result": result}


def run_tool(ctx: ToolContext, name: str, args: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    impl = _IMPLEMENTATIONS.get(name)
    if impl is None:
        return {"error": f"Unknown tool {name}"}
    module = _TOOL_MODULE.get(name)
    try:
        if module is not None:
            check_module_permission(ctx.db, ctx.family_id, ctx.user, module, write=name in _WRITE_TOOLS)
        if name in CONFIRM_TOOLS and not ctx.confirmed:
            return _propose(ctx, name, dict(args or {}))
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
