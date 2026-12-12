import datetime
import hashlib
import hmac
import logging
import uuid
from typing import List, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

import activity
import domain
import events
import models
import schemas
import vault_qa
from config import settings
from deps import FamilyContext, has_module_access, verify_module_permission
from notifications.service import family_user_ids, notify_users
from timeline import add_timeline_event
from timeutil import format_local, medication_times, utcnow

logger = logging.getLogger("dor.concierge")
router = APIRouter(tags=["concierge"])

FIN_READ = verify_module_permission(models.PermissionModule.FINANCIAL)
FIN_WRITE = verify_module_permission(models.PermissionModule.FINANCIAL, write=True)

ORDER_PREFIX = "order:"


def create_service_request_record(
    db: Session,
    family_id: str,
    user_id: Optional[str],
    service_type: str,
    title: Optional[str] = None,
    description: Optional[str] = None,
    provider_name: Optional[str] = None,
    cost: float = 0.0,
    due_date: Optional[datetime.datetime] = None,
    address: Optional[str] = None,
    preferred_time: Optional[str] = None,
) -> models.ServiceRequest:
    label = service_type.replace("_", " ").title()
    req = models.ServiceRequest(
        family_id=family_id,
        requested_by=user_id,
        service_type=service_type,
        title=title or label,
        description=description,
        provider_name=provider_name,
        cost=cost,
        due_date=due_date,
        address=address,
        preferred_time=preferred_time,
        status=models.ServiceStatus.PENDING.value,
        history=[{"status": "PENDING", "at": utcnow().isoformat() + "Z", "by": user_id, "note": "Request created"}],
    )
    db.add(req)
    db.commit()
    db.refresh(req)

    add_timeline_event(
        db, family_id, "HOME", f"Home request: {req.title}", description or label, "INFO", user_id
    )
    notify_users(
        db,
        family_id,
        family_user_ids(db, family_id, exclude=[user_id] if user_id else []),
        kind="SERVICE",
        title=f"New home request: {req.title}",
        body=description,
        push=False,
    )
    events.publish(family_id, events.SERVICE_REQUEST_CHANGED, {"request_id": req.id, "status": req.status})
    return req


def _get_request(ctx: FamilyContext, request_id: str) -> models.ServiceRequest:
    row = (
        ctx.db.query(models.ServiceRequest)
        .filter(models.ServiceRequest.id == request_id, models.ServiceRequest.family_id == ctx.family_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Service request not found")
    return row


def _mark_paid(ctx: FamilyContext, row: models.ServiceRequest, reference: str) -> None:
    row.status = models.ServiceStatus.PAID.value
    row.payment_reference = reference
    row.paid_at = utcnow()
    ctx.db.commit()
    add_timeline_event(
        ctx.db,
        ctx.family_id,
        "HOME",
        f"Paid: {row.title}",
        f"\u20b9{row.cost:,.0f} settled (ref {reference})",
        "INFO",
        ctx.user_id,
    )
    notify_users(
        ctx.db,
        ctx.family_id,
        family_user_ids(ctx.db, ctx.family_id, exclude=[ctx.user_id] if ctx.user_id else []),
        kind="SERVICE",
        title=f"{row.title} paid",
        body=f"\u20b9{row.cost:,.0f} was paid.",
        push=False,
    )
    events.publish(ctx.family_id, events.SERVICE_REQUEST_CHANGED, {"request_id": row.id, "status": row.status})


@router.get("/family/{family_id}/service-requests", response_model=List[schemas.ServiceRequestResponse])
def list_service_requests(
    status: Optional[models.ServiceStatus] = Query(default=None),
    ctx: FamilyContext = Depends(FIN_READ),
):
    query = ctx.db.query(models.ServiceRequest).filter(models.ServiceRequest.family_id == ctx.family_id)
    if status:
        query = query.filter(models.ServiceRequest.status == status.value)
    return [service_response(ctx.db, r) for r in query.order_by(models.ServiceRequest.created_at.desc()).all()]


@router.post("/family/{family_id}/service-requests", response_model=schemas.ServiceRequestResponse, status_code=201)
def create_service_request(req: schemas.ServiceRequestCreate, ctx: FamilyContext = Depends(FIN_WRITE)):
    return create_service_request_record(
        ctx.db,
        ctx.family_id,
        ctx.user_id,
        req.service_type.value,
        title=req.title,
        description=req.description,
        provider_name=req.provider_name,
        cost=req.cost,
        due_date=req.due_date,
        address=req.address,
        preferred_time=req.preferred_time,
    )


@router.patch("/family/{family_id}/service-requests/{request_id}", response_model=schemas.ServiceRequestResponse)
def update_service_request(
    request_id: str, req: schemas.ServiceRequestUpdate, ctx: FamilyContext = Depends(FIN_WRITE)
):
    row = _get_request(ctx, request_id)
    if req.status is not None:
        if req.status == models.ServiceStatus.PAID:
            raise HTTPException(status_code=422, detail="Use the payment endpoint to mark a request as paid")
        if req.status in (models.ServiceStatus.ASSIGNED, models.ServiceStatus.CONFIRMED, models.ServiceStatus.CANCELLED):
            raise HTTPException(status_code=422, detail=f"Use the {req.status.value.lower()} action for this change")
        if row.status in (
            models.ServiceStatus.COMPLETED.value,
            models.ServiceStatus.CONFIRMED.value,
            models.ServiceStatus.CANCELLED.value,
        ):
            raise HTTPException(status_code=409, detail="Finished requests cannot be changed")
        if (
            req.status == models.ServiceStatus.COMPLETED
            and row.service_type == models.ServiceType.ELECTRICITY_BILL.value
            and row.status != models.ServiceStatus.PAID.value
        ):
            raise HTTPException(status_code=409, detail="A bill must be paid before it is completed")
        if req.status == models.ServiceStatus.PENDING and row.status != models.ServiceStatus.PENDING.value:
            raise HTTPException(status_code=409, detail="A request cannot move back to pending")
        row.status = req.status.value
    for field in ("title", "description", "provider_name", "cost"):
        value = getattr(req, field)
        if value is not None:
            if field == "cost" and row.status in (models.ServiceStatus.PAID.value, models.ServiceStatus.COMPLETED.value):
                raise HTTPException(status_code=409, detail="Cost cannot change after payment")
            setattr(row, field, value)
    ctx.db.commit()
    ctx.db.refresh(row)
    add_timeline_event(ctx.db, ctx.family_id, "HOME", f"{row.title}: {row.status.replace('_', ' ').title()}", None, "INFO", ctx.user_id)
    events.publish(ctx.family_id, events.SERVICE_REQUEST_CHANGED, {"request_id": row.id, "status": row.status})
    return service_response(ctx.db, row)


def _razorpay_configured() -> bool:
    return bool(settings.razorpay_key_id and settings.razorpay_key_secret)


@router.post("/family/{family_id}/service-requests/{request_id}/pay", response_model=schemas.PaymentInitResponse)
def pay_service_request(request_id: str, ctx: FamilyContext = Depends(FIN_WRITE)):
    """Start payment. Razorpay returns an order for client checkout; demo mode settles immediately."""
    row = _get_request(ctx, request_id)
    if row.status in (models.ServiceStatus.PAID.value, models.ServiceStatus.COMPLETED.value):
        raise HTTPException(status_code=409, detail="This request has already been paid")
    if not row.cost or row.cost <= 0:
        raise HTTPException(status_code=422, detail="This request has no amount to pay")

    if _razorpay_configured():
        amount_paise = int(round(row.cost * 100))
        try:
            res = httpx.post(
                "https://api.razorpay.com/v1/orders",
                json={"amount": amount_paise, "currency": "INR", "receipt": row.id[:40], "notes": {"family_id": ctx.family_id}},
                auth=(settings.razorpay_key_id, settings.razorpay_key_secret),
                timeout=15,
            )
            res.raise_for_status()
            order_id = res.json()["id"]
        except (httpx.HTTPError, KeyError, ValueError):
            logger.exception("Razorpay order creation failed")
            raise HTTPException(status_code=502, detail="Payment provider is unavailable. Please try again.")
        row.payment_reference = ORDER_PREFIX + order_id
        ctx.db.commit()
        ctx.db.refresh(row)
        return schemas.PaymentInitResponse(
            mode="razorpay",
            status=row.status,
            order_id=order_id,
            key_id=settings.razorpay_key_id,
            amount_paise=amount_paise,
            request=schemas.ServiceRequestResponse.model_validate(row),
        )

    if not settings.demo_mode:
        raise HTTPException(status_code=503, detail="Payments are not configured")
    _mark_paid(ctx, row, f"DEMO-{uuid.uuid4().hex[:8].upper()}")
    ctx.db.refresh(row)
    return schemas.PaymentInitResponse(
        mode="demo", status=row.status, request=schemas.ServiceRequestResponse.model_validate(row)
    )


@router.post("/family/{family_id}/service-requests/{request_id}/pay/confirm", response_model=schemas.ServiceRequestResponse)
def confirm_payment(request_id: str, req: schemas.PaymentConfirmRequest, ctx: FamilyContext = Depends(FIN_WRITE)):
    row = _get_request(ctx, request_id)
    if not _razorpay_configured():
        raise HTTPException(status_code=503, detail="Payments are not configured")
    if row.status == models.ServiceStatus.PAID.value:
        return row
    if row.payment_reference != ORDER_PREFIX + req.razorpay_order_id:
        raise HTTPException(status_code=400, detail="Payment order does not match this request")

    expected = hmac.new(
        settings.razorpay_key_secret.encode(),
        f"{req.razorpay_order_id}|{req.razorpay_payment_id}".encode(),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, req.razorpay_signature):
        raise HTTPException(status_code=400, detail="Payment signature verification failed")

    _mark_paid(ctx, row, req.razorpay_payment_id)
    ctx.db.refresh(row)
    return row


# ─── Trusted assistance lifecycle ────────────────────────────────
#
# Providers do not have DOR accounts. Every provider-side step (accepted, started, finished) is
# recorded by a family member who heard from the provider, and is attributed to that person. Only
# the person who asked for help, or a parent, can confirm the job was actually done.

_NEXT = {
    "ASSIGNED": {models.ServiceStatus.PENDING.value, models.ServiceStatus.ASSIGNED.value},
    "IN_PROGRESS": {models.ServiceStatus.ASSIGNED.value},
    "COMPLETED": {models.ServiceStatus.ASSIGNED.value, models.ServiceStatus.IN_PROGRESS.value},
    "CONFIRMED": {models.ServiceStatus.COMPLETED.value},
    "CANCELLED": {
        models.ServiceStatus.PENDING.value,
        models.ServiceStatus.ASSIGNED.value,
        models.ServiceStatus.IN_PROGRESS.value,
    },
}

_STATUS_COPY = {
    "ASSIGNED": "{provider} accepted the request",
    "IN_PROGRESS": "{provider} has started",
    "COMPLETED": "{provider} reported the work is done",
    "CONFIRMED": "Completion confirmed",
    "CANCELLED": "Request cancelled",
}


def service_response(db: Session, row: models.ServiceRequest) -> schemas.ServiceRequestResponse:
    data = schemas.ServiceRequestResponse.model_validate(row).model_dump()
    if row.provider_id:
        provider = db.query(models.ServiceProvider).filter(models.ServiceProvider.id == row.provider_id).first()
        data["provider_verified"] = bool(provider and provider.is_verified)
    return schemas.ServiceRequestResponse(**data)


def _transition(ctx: FamilyContext, row: models.ServiceRequest, target: str, note: Optional[str]) -> models.ServiceRequest:
    if row.service_type == models.ServiceType.ELECTRICITY_BILL.value and target in ("ASSIGNED", "IN_PROGRESS"):
        raise HTTPException(status_code=422, detail="Bills are settled with the payment flow")
    if row.status not in _NEXT[target]:
        raise HTTPException(
            status_code=409,
            detail=f"A {row.status.replace('_', ' ').lower()} request cannot move to {target.replace('_', ' ').lower()}",
        )
    now = utcnow()
    row.status = target
    row.status_note = note
    stamp = {"IN_PROGRESS": "started_at", "COMPLETED": "completed_at", "CONFIRMED": "confirmed_at", "CANCELLED": "cancelled_at"}.get(target)
    if stamp:
        setattr(row, stamp, now)
    if target == "CONFIRMED":
        row.confirmed_by = ctx.user_id
    row.history = list(row.history or []) + [
        {"status": target, "at": now.isoformat() + "Z", "by": ctx.user_id, "note": note}
    ]
    ctx.db.commit()
    ctx.db.refresh(row)

    who = ctx.user.name.split()[0] if ctx.user else "A family member"
    headline = _STATUS_COPY[target].format(provider=row.provider_name or "The provider")
    detail = note or (f"Recorded by {who}" if target in ("ASSIGNED", "IN_PROGRESS", "COMPLETED") else f"By {who}")
    add_timeline_event(ctx.db, ctx.family_id, "HOME", f"{row.title}: {headline}", detail, "INFO", ctx.user_id)

    recipients = family_user_ids(ctx.db, ctx.family_id, exclude=[ctx.user_id] if ctx.user_id else [])
    title = f"{row.title}: {headline}"
    if target == "COMPLETED":
        title = f"Please confirm: {row.title} is done?"
    notify_users(ctx.db, ctx.family_id, recipients, kind="SERVICE", title=title, body=detail, push=target in ("ASSIGNED", "COMPLETED"))
    events.publish(ctx.family_id, events.SERVICE_REQUEST_CHANGED, {"request_id": row.id, "status": row.status})
    return row


@router.get("/family/{family_id}/service-requests/{request_id}", response_model=schemas.ServiceRequestResponse)
def get_service_request(request_id: str, ctx: FamilyContext = Depends(FIN_READ)):
    return service_response(ctx.db, _get_request(ctx, request_id))


@router.get("/family/{family_id}/service-requests/{request_id}/matches", response_model=List[schemas.ServiceProviderResponse])
def match_providers(request_id: str, ctx: FamilyContext = Depends(FIN_READ)):
    """Family providers that offer this kind of help, verified first."""
    row = _get_request(ctx, request_id)
    providers = (
        ctx.db.query(models.ServiceProvider)
        .filter(models.ServiceProvider.family_id == ctx.family_id, models.ServiceProvider.is_active == True)  # noqa: E712
        .all()
    )
    matches = [p for p in providers if row.service_type in (p.categories or [])]
    return sorted(matches, key=lambda p: (not p.is_verified, p.name.lower()))


@router.post("/family/{family_id}/service-requests/{request_id}/assign", response_model=schemas.ServiceRequestResponse)
def assign_provider(request_id: str, req: schemas.ServiceAssignRequest, ctx: FamilyContext = Depends(FIN_WRITE)):
    row = _get_request(ctx, request_id)
    provider = (
        ctx.db.query(models.ServiceProvider)
        .filter(
            models.ServiceProvider.id == req.provider_id,
            models.ServiceProvider.family_id == ctx.family_id,
            models.ServiceProvider.is_active == True,  # noqa: E712
        )
        .first()
    )
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")
    if row.service_type not in (provider.categories or []):
        raise HTTPException(status_code=422, detail=f"{provider.name} does not offer this kind of help")
    row.provider_id = provider.id
    row.provider_name = provider.name
    row.provider_phone = provider.phone
    row.assigned_at = utcnow()
    _transition(ctx, row, "ASSIGNED", req.note)
    return service_response(ctx.db, row)


def _simple_transition(target: str):
    def handler(request_id: str, req: schemas.ServiceTransitionRequest, ctx: FamilyContext = Depends(FIN_WRITE)):
        row = _get_request(ctx, request_id)
        if target == "CONFIRMED":
            is_parent = bool(ctx.user and ctx.user.role == models.UserRole.PARENT.value)
            if ctx.user and not is_parent and ctx.user_id != row.requested_by:
                raise HTTPException(status_code=403, detail="Only the person who asked for help, or a parent, can confirm it is done")
        _transition(ctx, row, target, req.note)
        return service_response(ctx.db, row)

    return handler


for _path, _target in (("start", "IN_PROGRESS"), ("complete", "COMPLETED"), ("confirm", "CONFIRMED"), ("cancel", "CANCELLED")):
    router.add_api_route(
        f"/family/{{family_id}}/service-requests/{{request_id}}/{_path}",
        _simple_transition(_target),
        methods=["POST"],
        response_model=schemas.ServiceRequestResponse,
        name=f"service_request_{_path}",
    )


# ─── Providers ───────────────────────────────────────────────────

def _get_provider(ctx: FamilyContext, provider_id: str) -> models.ServiceProvider:
    row = (
        ctx.db.query(models.ServiceProvider)
        .filter(models.ServiceProvider.id == provider_id, models.ServiceProvider.family_id == ctx.family_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Provider not found")
    return row


@router.get("/family/{family_id}/providers", response_model=List[schemas.ServiceProviderResponse])
def list_providers(include_inactive: bool = False, ctx: FamilyContext = Depends(FIN_READ)):
    query = ctx.db.query(models.ServiceProvider).filter(models.ServiceProvider.family_id == ctx.family_id)
    if not include_inactive:
        query = query.filter(models.ServiceProvider.is_active == True)  # noqa: E712
    return query.order_by(models.ServiceProvider.is_verified.desc(), models.ServiceProvider.name.asc()).all()


@router.post("/family/{family_id}/providers", response_model=schemas.ServiceProviderResponse, status_code=201)
def create_provider(req: schemas.ServiceProviderCreate, ctx: FamilyContext = Depends(FIN_WRITE)):
    row = models.ServiceProvider(
        family_id=ctx.family_id,
        name=req.name.strip(),
        phone=req.phone,
        categories=[c.value for c in req.categories],
        area=req.area,
        notes=req.notes,
    )
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.CONTACTS_CHANGED, {"provider_id": row.id})
    return row


@router.patch("/family/{family_id}/providers/{provider_id}", response_model=schemas.ServiceProviderResponse)
def update_provider(provider_id: str, req: schemas.ServiceProviderUpdate, ctx: FamilyContext = Depends(FIN_WRITE)):
    row = _get_provider(ctx, provider_id)
    for field in ("name", "phone", "area", "notes", "is_active"):
        value = getattr(req, field)
        if value is not None:
            setattr(row, field, value)
    if req.categories is not None:
        row.categories = [c.value for c in req.categories]
    if req.is_verified is not None and req.is_verified != row.is_verified:
        row.is_verified = req.is_verified
        row.verified_by = ctx.user_id if req.is_verified else None
        row.verified_at = utcnow() if req.is_verified else None
        ctx.db.add(
            models.AuditLog(
                family_id=ctx.family_id,
                actor_id=ctx.user_id,
                action="PROVIDER_VERIFIED" if req.is_verified else "PROVIDER_UNVERIFIED",
                detail=row.name,
            )
        )
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.CONTACTS_CHANGED, {"provider_id": row.id})
    return row


# ─── Parent big-card help: who's coming today, "Work is done", "Pay this bill for me" ─────────

_ACTIVE_HELP = (models.ServiceStatus.ASSIGNED.value, models.ServiceStatus.IN_PROGRESS.value, models.ServiceStatus.COMPLETED.value)


def _verified(db: Session, provider_id: Optional[str]) -> bool:
    if not provider_id:
        return False
    p = db.query(models.ServiceProvider).filter(models.ServiceProvider.id == provider_id).first()
    return bool(p and p.is_verified)


@router.get("/family/{family_id}/helpers/today")
def helpers_today(ctx: FamilyContext = Depends(FIN_READ)):
    """Helpers who have accepted a job and are expected (or already at work), plus bills waiting for payment."""
    rows = (
        ctx.db.query(models.ServiceRequest)
        .filter(models.ServiceRequest.family_id == ctx.family_id, models.ServiceRequest.status.in_(_ACTIVE_HELP))
        .order_by(models.ServiceRequest.assigned_at.asc().nullslast(), models.ServiceRequest.created_at.asc())
        .all()
    )
    coming = [
        {
            "request_id": r.id,
            "title": r.title,
            "service_type": r.service_type,
            "status": r.status,
            "helper_name": r.provider_name,
            "helper_phone": r.provider_phone,
            "verified": _verified(ctx.db, r.provider_id),
            "preferred_time": r.preferred_time,
            "awaiting_confirmation": r.status == models.ServiceStatus.COMPLETED.value,
        }
        for r in rows
        if r.service_type != models.ServiceType.ELECTRICITY_BILL.value
    ]
    bills = (
        ctx.db.query(models.ServiceRequest)
        .filter(
            models.ServiceRequest.family_id == ctx.family_id,
            models.ServiceRequest.cost > 0,
            models.ServiceRequest.status.notin_((models.ServiceStatus.PAID.value, models.ServiceStatus.CANCELLED.value)),
        )
        .order_by(models.ServiceRequest.due_date.asc().nullslast())
        .all()
    )
    unpaid = [
        {
            "request_id": b.id,
            "title": b.title,
            "amount": b.cost,
            "due_date": (b.due_date.isoformat() + "Z") if b.due_date else None,
            "payment_requested_at": (b.payment_requested_at.isoformat() + "Z") if b.payment_requested_at else None,
        }
        for b in bills
    ]
    return {"coming": coming, "bills": unpaid}


@router.post("/family/{family_id}/service-requests/{request_id}/done", response_model=schemas.ServiceRequestResponse)
def mark_work_done(request_id: str, ctx: FamilyContext = Depends(FIN_WRITE)):
    """The parent's single green button: the helper finished and the parent is satisfied."""
    row = _get_request(ctx, request_id)
    is_parent = bool(ctx.user and ctx.user.role == models.UserRole.PARENT.value)
    if ctx.user and not is_parent and ctx.user_id != row.requested_by:
        raise HTTPException(status_code=403, detail="Only the person who asked for help, or a parent, can confirm it is done")
    if row.status in (models.ServiceStatus.ASSIGNED.value, models.ServiceStatus.IN_PROGRESS.value):
        _transition(ctx, row, "COMPLETED", "Work finished")
    if row.status != models.ServiceStatus.COMPLETED.value:
        raise HTTPException(status_code=409, detail="Nothing to confirm on this request")
    _transition(ctx, row, "CONFIRMED", None)
    activity.touch(ctx.db, ctx.family_id, ctx.user, "Confirmed work was done")
    return service_response(ctx.db, row)


def _ask_children_to_pay(ctx: FamilyContext, row: models.ServiceRequest, note: Optional[str]) -> None:
    row.payment_requested_at = utcnow()
    row.payment_requested_by = ctx.user_id
    ctx.db.commit()
    who = ctx.user.name.split()[0] if ctx.user else "Your parent"
    add_timeline_event(
        ctx.db, ctx.family_id, "HOME", f"{who} asked for help paying: {row.title}", f"₹{row.cost:,.0f}" + (f" · {note}" if note else ""),
        "IMPORTANT", ctx.user_id,
    )
    notify_users(
        ctx.db,
        ctx.family_id,
        family_user_ids(ctx.db, ctx.family_id, role=models.UserRole.CHILD.value),
        kind="PAYMENT_REQUEST",
        title=f"{who} asked you to pay {row.title}",
        body=f"₹{row.cost:,.0f}. Open DOR to pay in one tap." + (f" Note: {note}" if note else ""),
        severity="IMPORTANT",
        push=True,
        data={"request_id": row.id},
    )
    activity.touch(ctx.db, ctx.family_id, ctx.user, "Asked for a bill to be paid")
    events.publish(ctx.family_id, events.SERVICE_REQUEST_CHANGED, {"request_id": row.id, "payment_requested": True})


@router.post("/family/{family_id}/payment-requests", response_model=schemas.ServiceRequestResponse, status_code=201)
def create_payment_request(req: schemas.PaymentRequestCreate, ctx: FamilyContext = Depends(FIN_WRITE)):
    """A parent photographs/types a bill and asks the children to pay it."""
    row = create_service_request_record(
        ctx.db, ctx.family_id, ctx.user_id, req.service_type, title=req.title.strip(), description=req.note, cost=req.amount,
    )
    _ask_children_to_pay(ctx, row, req.note)
    return service_response(ctx.db, row)


@router.post("/family/{family_id}/service-requests/{request_id}/request-payment", response_model=schemas.ServiceRequestResponse)
def request_payment(request_id: str, req: schemas.PaymentAsk, ctx: FamilyContext = Depends(FIN_WRITE)):
    row = _get_request(ctx, request_id)
    if row.status in (models.ServiceStatus.PAID.value, models.ServiceStatus.CANCELLED.value):
        raise HTTPException(status_code=409, detail="This request no longer needs paying")
    if not row.cost or row.cost <= 0:
        raise HTTPException(status_code=422, detail="Add the amount first")
    _ask_children_to_pay(ctx, row, req.note)
    return service_response(ctx.db, row)


# ─── One-tap medicine refill ─────────────────────────────────────

def _require_meds(ctx: FamilyContext) -> None:
    if not has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.MEDICATIONS):
        raise HTTPException(status_code=403, detail="Medicine sharing is paused by the parent")


def _prescription_for(db: Session, family_id: str, med: models.Medication) -> Optional[models.Document]:
    if med.source_document_id:
        doc = db.query(models.Document).filter(models.Document.id == med.source_document_id).first()
        if doc:
            return doc
    key = vault_qa.med_key(med.name)
    docs = (
        db.query(models.Document)
        .filter(
            models.Document.family_id == family_id,
            models.Document.doc_type == models.DocumentType.PRESCRIPTION.value,
            models.Document.ocr_status == models.OcrStatus.DONE.value,
        )
        .order_by(models.Document.uploaded_at.desc())
        .all()
    )
    for doc in docs:
        for item in (doc.extracted_entities or {}).get("medications", []):
            if isinstance(item, dict) and vault_qa.med_key(item.get("name", "")) == key:
                return doc
    return None


def _month_supply(med: models.Medication) -> int:
    per_day = max(1, len(medication_times(med.reminder_times, med.schedule)))
    return max(per_day * 30 - max(med.stock or 0, 0), per_day * 7)


@router.get("/family/{family_id}/refill/preview")
def refill_preview(medication_ids: Optional[str] = Query(None, description="Comma-separated ids; default = low stock"),
                   ctx: FamilyContext = Depends(FIN_READ)):
    """Pre-filled pharmacy order: exact medicine names, dosage, a month's quantity, and the prescription on file."""
    _require_meds(ctx)
    q = ctx.db.query(models.Medication).filter(models.Medication.family_id == ctx.family_id, models.Medication.is_active == True)  # noqa: E712
    if medication_ids:
        q = q.filter(models.Medication.id.in_([m for m in medication_ids.split(",") if m]))
    else:
        q = q.filter(models.Medication.stock <= domain.LOW_STOCK_THRESHOLD)
    meds = q.order_by(models.Medication.stock.asc()).all()
    items, doc = [], None
    for med in meds:
        prescription = _prescription_for(ctx.db, ctx.family_id, med)
        doc = doc or prescription
        items.append({
            "medication_id": med.id,
            "name": med.name,
            "dosage": med.dosage,
            "schedule": med.schedule,
            "stock": med.stock,
            "quantity": _month_supply(med),
            "prescription_id": prescription.id if prescription else None,
        })
    can_docs = has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.DOCUMENTS)
    return {
        "items": items,
        "prescription": ({"document_id": doc.id, "title": doc.title} if doc and can_docs else None),
        "prescription_on_file": bool(doc),
    }


@router.post("/family/{family_id}/refill-orders", response_model=schemas.ServiceRequestResponse, status_code=201)
def create_refill_order(req: schemas.RefillOrderCreate, ctx: FamilyContext = Depends(FIN_WRITE)):
    _require_meds(ctx)
    meds = (
        ctx.db.query(models.Medication)
        .filter(models.Medication.family_id == ctx.family_id, models.Medication.id.in_(req.medication_ids))
        .all()
    )
    if len(meds) != len(set(req.medication_ids)):
        raise HTTPException(status_code=404, detail="One of these medicines was not found")
    order = {mid: i for i, mid in enumerate(req.medication_ids)}
    meds.sort(key=lambda m: order[m.id])
    doc = None
    if req.document_id:
        doc = ctx.db.query(models.Document).filter(
            models.Document.id == req.document_id, models.Document.family_id == ctx.family_id
        ).first()
        if not doc:
            raise HTTPException(status_code=404, detail="Prescription not found")
    else:
        for med in meds:
            doc = _prescription_for(ctx.db, ctx.family_id, med)
            if doc:
                break
    items = []
    for med in meds:
        qty = req.quantities.get(med.id) or _month_supply(med)
        if qty < 1 or qty > 500:
            raise HTTPException(status_code=422, detail=f"Quantity for {med.name} must be 1-500")
        items.append({"medication_id": med.id, "name": med.name, "dosage": med.dosage, "quantity": int(qty)})
    lines = "; ".join(f"{i['name']} {i['dosage']} × {i['quantity']}" for i in items)
    description = lines + (f" · Prescription: {doc.title}" if doc else " · No prescription on file") + (f" · {req.note}" if req.note else "")
    row = create_service_request_record(
        ctx.db, ctx.family_id, ctx.user_id, models.ServiceType.MEDICINE_DELIVERY.value,
        title="Medicine refill", description=description[:1000], address=req.address,
    )
    row.order_items = items
    row.document_id = doc.id if doc else None
    ctx.db.commit()
    ctx.db.refresh(row)
    return service_response(ctx.db, row)
