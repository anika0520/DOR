from typing import List

from fastapi import APIRouter, Depends, HTTPException

import events
import models
import schemas
from deps import FamilyContext, family_ctx

router = APIRouter(tags=["care-circle"])


def _to_response(row: models.TrustedContact) -> schemas.TrustedContactResponse:
    return schemas.TrustedContactResponse(
        id=row.id,
        family_id=row.family_id,
        name=row.name,
        relationship=row.relationship_type,
        phone=row.phone,
        can_receive_sos=row.can_receive_sos,
        address=row.address,
    )


@router.get("/family/{family_id}/trusted-contacts", response_model=List[schemas.TrustedContactResponse])
def list_trusted_contacts(ctx: FamilyContext = Depends(family_ctx)):
    rows = (
        ctx.db.query(models.TrustedContact)
        .filter(models.TrustedContact.family_id == ctx.family_id)
        .order_by(models.TrustedContact.can_receive_sos.desc(), models.TrustedContact.name.asc())
        .all()
    )
    return [_to_response(r) for r in rows]


@router.post("/family/{family_id}/trusted-contacts", response_model=schemas.TrustedContactResponse, status_code=201)
def create_trusted_contact(req: schemas.TrustedContactCreate, ctx: FamilyContext = Depends(family_ctx)):
    existing = (
        ctx.db.query(models.TrustedContact)
        .filter(models.TrustedContact.family_id == ctx.family_id, models.TrustedContact.phone == req.phone)
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail="A contact with this phone number already exists")
    row = models.TrustedContact(
        family_id=ctx.family_id,
        name=req.name.strip(),
        relationship_type=req.relationship.value,
        phone=req.phone,
        can_receive_sos=req.can_receive_sos,
        address=req.address,
    )
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.CONTACTS_CHANGED, {"contact_id": row.id})
    return _to_response(row)


@router.delete("/family/{family_id}/trusted-contacts/{contact_id}", status_code=204)
def delete_trusted_contact(contact_id: str, ctx: FamilyContext = Depends(family_ctx)):
    row = (
        ctx.db.query(models.TrustedContact)
        .filter(models.TrustedContact.id == contact_id, models.TrustedContact.family_id == ctx.family_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found")
    ctx.db.delete(row)
    ctx.db.commit()
    events.publish(ctx.family_id, events.CONTACTS_CHANGED, {"contact_id": contact_id})
