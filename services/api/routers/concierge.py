import datetime
import hashlib
import hmac
import logging
import uuid
from typing import List, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

import events
import models
import schemas
from config import settings
from deps import FamilyContext, verify_module_permission
from notifications.service import family_user_ids, notify_users
from timeline import add_timeline_event
from timeutil import format_local, utcnow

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
        status=models.ServiceStatus.PENDING.value,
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
    return query.order_by(models.ServiceRequest.created_at.desc()).all()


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
    )


@router.patch("/family/{family_id}/service-requests/{request_id}", response_model=schemas.ServiceRequestResponse)
def update_service_request(
    request_id: str, req: schemas.ServiceRequestUpdate, ctx: FamilyContext = Depends(FIN_WRITE)
):
    row = _get_request(ctx, request_id)
    if req.status is not None:
        if req.status == models.ServiceStatus.PAID:
            raise HTTPException(status_code=422, detail="Use the payment endpoint to mark a request as paid")
        if row.status in (models.ServiceStatus.COMPLETED.value,):
            raise HTTPException(status_code=409, detail="Completed requests cannot be changed")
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
    return row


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
