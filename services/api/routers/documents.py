import logging
import os
import uuid
from typing import List, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse

import documents_intel
import domain
import events
import models
import schemas
import vault_qa
from config import settings
from database import SessionLocal
from deps import FamilyContext, has_module_access, verify_module_permission
from timeline import add_timeline_event

logger = logging.getLogger("dor.documents")
router = APIRouter(tags=["documents"])

DOCS_READ = verify_module_permission(models.PermissionModule.DOCUMENTS)
DOCS_WRITE = verify_module_permission(models.PermissionModule.DOCUMENTS, write=True)

_SIGNATURES = (
    (b"%PDF-", "application/pdf", ".pdf"),
    (b"\xff\xd8\xff", "image/jpeg", ".jpg"),
    (b"\x89PNG\r\n\x1a\n", "image/png", ".png"),
)


def _sniff(data: bytes):
    for magic, mime, ext in _SIGNATURES:
        if data.startswith(magic):
            return mime, ext
    return None, None


def _get_document(ctx: FamilyContext, document_id: str) -> models.Document:
    doc = (
        ctx.db.query(models.Document)
        .filter(models.Document.id == document_id, models.Document.family_id == ctx.family_id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return doc


def process_document(document_id: str) -> None:
    """Run OCR/entity extraction for a stored document (own DB session, safe in background)."""
    db = SessionLocal()
    try:
        doc = db.query(models.Document).filter(models.Document.id == document_id).first()
        if not doc:
            return
        with open(doc.storage_path, "rb") as fh:
            content = fh.read()
        result = documents_intel.extract_document(content, doc.mime_type)
        doc.ocr_status = result.status
        doc.ocr_provider = result.provider
        doc.ocr_text = result.text or None
        doc.extracted_entities = result.entities or None
        db.commit()

        try:
            chunk_count = documents_intel.index_document(db, doc)
            logger.info("Indexed %d chunk(s) for document %s", chunk_count, document_id)
        except Exception:
            db.rollback()
            logger.exception("Embedding/indexing failed for %s; keyword search still works", document_id)

        meds = len((result.entities or {}).get("medications", []))
        if result.status == "DONE":
            add_timeline_event(
                db,
                doc.family_id,
                "REMINDER",
                f"Document analysed: {doc.title}",
                f"{meds} medicine(s) detected" if meds else "Text extracted and searchable",
                "INFO",
                doc.uploaded_by,
            )
        events.publish(doc.family_id, events.DOCUMENT_PROCESSED, {"document_id": doc.id, "ocr_status": doc.ocr_status})
    except Exception:
        logger.exception("Document processing failed for %s", document_id)
        db.rollback()
        doc = db.query(models.Document).filter(models.Document.id == document_id).first()
        if doc:
            doc.ocr_status = models.OcrStatus.FAILED.value
            db.commit()
    finally:
        db.close()


@router.post("/family/{family_id}/documents", response_model=schemas.DocumentResponse, status_code=201)
def upload_document(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    title: Optional[str] = Form(default=None),
    doc_type: str = Form(default=models.DocumentType.PRESCRIPTION.value),
    ctx: FamilyContext = Depends(DOCS_WRITE),
):
    if doc_type not in {t.value for t in models.DocumentType}:
        raise HTTPException(status_code=422, detail="Invalid document type")

    data = file.file.read(settings.max_upload_bytes + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Empty file")
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail=f"File exceeds {settings.max_upload_mb} MB limit")
    mime, ext = _sniff(data)
    if not mime:
        raise HTTPException(status_code=415, detail="Only PDF, JPEG and PNG files are supported")

    doc_id = str(uuid.uuid4())
    folder = os.path.join(settings.upload_dir, ctx.family_id)
    os.makedirs(folder, exist_ok=True)
    storage_path = os.path.join(folder, f"{doc_id}{ext}")
    with open(storage_path, "wb") as fh:
        fh.write(data)

    clean_title = (title or os.path.splitext(os.path.basename(file.filename or ""))[0] or "Untitled document").strip()[:200]
    doc = models.Document(
        id=doc_id,
        family_id=ctx.family_id,
        uploaded_by=ctx.user_id,
        title=clean_title,
        doc_type=doc_type,
        file_url=f"/family/{ctx.family_id}/documents/{doc_id}/file",
        storage_path=storage_path,
        mime_type=mime,
        size_bytes=len(data),
        ocr_status=models.OcrStatus.PENDING.value,
    )
    ctx.db.add(doc)
    ctx.db.commit()
    ctx.db.refresh(doc)

    add_timeline_event(
        ctx.db, ctx.family_id, "REMINDER", f"Document uploaded: {clean_title}", doc_type.replace("_", " ").title(), "INFO", ctx.user_id,
        publish=False,
    )
    events.publish(ctx.family_id, events.DOCUMENT_UPLOADED, {"document_id": doc.id, "title": clean_title})
    background.add_task(process_document, doc.id)
    return doc


@router.get("/family/{family_id}/documents", response_model=List[schemas.DocumentResponse])
def list_documents(doc_type: Optional[str] = None, ctx: FamilyContext = Depends(DOCS_READ)):
    query = ctx.db.query(models.Document).filter(models.Document.family_id == ctx.family_id)
    if doc_type:
        query = query.filter(models.Document.doc_type == doc_type.upper())
    return query.order_by(models.Document.uploaded_at.desc()).all()


@router.get("/family/{family_id}/documents/search", response_model=List[schemas.DocumentSearchHit])
def search_documents(
    query: Optional[str] = Query(default=None, min_length=2, max_length=200),
    q: Optional[str] = Query(default=None, min_length=2, max_length=200, description="Alias of `query`"),
    mode: Literal["auto", "semantic", "keyword"] = "auto",
    limit: int = Query(default=5, ge=1, le=20),
    min_score: Optional[float] = Query(default=None, ge=0, le=1),
    doc_type: Optional[str] = Query(default=None, max_length=30),
    ctx: FamilyContext = Depends(DOCS_READ),
):
    """Semantic (cosine-similarity) search over document chunks; `auto` falls back to keyword matching."""
    text = (query or q or "").strip()
    if len(text) < 2:
        raise HTTPException(status_code=422, detail="query: a search query of at least 2 characters is required")
    return [
        schemas.DocumentSearchHit(
            document=schemas.DocumentResponse.model_validate(hit["document"]),
            score=hit["score"],
            snippet=hit["snippet"],
            chunk_index=hit.get("chunk_index"),
            match=hit.get("match", "keyword"),
        )
        for hit in documents_intel.search_vault(ctx.db, ctx.family_id, text, limit, mode, min_score, doc_type)
    ]


@router.post("/family/{family_id}/documents/ask")
def ask_vault(req: schemas.DocumentAskRequest, ctx: FamilyContext = Depends(DOCS_READ)):
    """Answer a question from what DOR extracted. found=False always comes with an empty source list."""
    result = vault_qa.ask(ctx.db, ctx.family_id, req.question.strip())
    if not result["found"]:
        result["sources"] = []
    return result


@router.get("/family/{family_id}/documents/{document_id}", response_model=schemas.DocumentResponse)
def get_document(document_id: str, ctx: FamilyContext = Depends(DOCS_READ)):
    return _get_document(ctx, document_id)


@router.get("/family/{family_id}/documents/{document_id}/file")
def download_document(request: Request, document_id: str, ctx: FamilyContext = Depends(DOCS_READ)):
    doc = _get_document(ctx, document_id)
    if not os.path.isfile(doc.storage_path):
        raise HTTPException(status_code=404, detail="Stored file is missing")
    ctx.db.add(
        models.AuditLog(
            family_id=ctx.family_id,
            actor_id=ctx.user_id,
            action="VIEWED_DOCUMENT",
            detail=doc.id,
            ip_address=request.client.host if request.client else None,
        )
    )
    ctx.db.commit()
    return FileResponse(
        doc.storage_path,
        media_type=doc.mime_type,
        headers={"Content-Disposition": "inline", "Cache-Control": "private, no-store"},
    )


@router.post("/family/{family_id}/documents/{document_id}/reprocess", response_model=schemas.DocumentResponse)
def reprocess_document(document_id: str, background: BackgroundTasks, ctx: FamilyContext = Depends(DOCS_WRITE)):
    doc = _get_document(ctx, document_id)
    doc.ocr_status = models.OcrStatus.PENDING.value
    ctx.db.commit()
    background.add_task(process_document, doc.id)
    ctx.db.refresh(doc)
    return doc


@router.post("/family/{family_id}/documents/{document_id}/import-medications", response_model=List[schemas.MedicationResponse])
def import_medications(
    document_id: str,
    req: schemas.ImportMedicationsRequest,
    ctx: FamilyContext = Depends(verify_module_permission(models.PermissionModule.MEDICATIONS, write=True)),
):
    """Turn the medicines detected in a prescription into tracked medications (skips duplicates)."""
    doc = _get_document(ctx, document_id)
    detected = (doc.extracted_entities or {}).get("medications", [])
    if not detected:
        raise HTTPException(status_code=422, detail="No medicines were detected in this document")

    wanted = {n.lower() for n in req.medication_names} if req.medication_names else None
    existing = {
        m.name.lower()
        for m in ctx.db.query(models.Medication).filter(models.Medication.family_id == ctx.family_id).all()
    }
    created = []
    for item in detected:
        name = (item.get("name") or "").strip()
        if not name or name.lower() in existing or (wanted is not None and name.lower() not in wanted):
            continue
        created.append(
            domain.create_medication(
                ctx.db,
                ctx.family_id,
                name[:100],
                (item.get("dosage") or "1 tablet")[:50],
                documents_intel.frequency_to_schedule(item.get("frequency"), item.get("instructions")),
                stock=30,
                actor_id=ctx.user_id,
                source_document_id=doc.id,
            )
        )
        existing.add(name.lower())
    return created


MEDS_WRITE = verify_module_permission(models.PermissionModule.MEDICATIONS, write=True)


def _require_meds_read(ctx: FamilyContext) -> None:
    if not has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.MEDICATIONS):
        raise HTTPException(status_code=403, detail="Medicine sharing is paused by the parent")


@router.get("/family/{family_id}/documents/{document_id}/medication-diff")
def medication_diff(document_id: str, ctx: FamilyContext = Depends(DOCS_READ)):
    """What this prescription changes: medicines to start, to continue (flagging dose/timing changes), and those not on it."""
    _require_meds_read(ctx)
    doc = _get_document(ctx, document_id)
    if doc.ocr_status != models.OcrStatus.DONE.value:
        raise HTTPException(status_code=409, detail="This document is still being read")
    return vault_qa.medication_diff(ctx.db, ctx.family_id, doc)


@router.post("/family/{family_id}/documents/{document_id}/apply-medication-diff")
def apply_medication_diff(document_id: str, req: schemas.MedicationDiffApply, ctx: FamilyContext = Depends(MEDS_WRITE)):
    """Apply only what the person ticked. Nothing is stopped unless explicitly chosen."""
    if not has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.DOCUMENTS):
        raise HTTPException(status_code=403, detail="Document sharing is paused by the parent")
    doc = _get_document(ctx, document_id)
    diff = vault_qa.medication_diff(ctx.db, ctx.family_id, doc)
    started, stopped, updated = [], [], []
    wanted_start = {n.strip().lower() for n in req.start}
    for item in diff["start"]:
        if item["name"].lower() not in wanted_start:
            continue
        med = domain.create_medication(
            ctx.db, ctx.family_id, item["name"], (item.get("dosage") or "1 tablet")[:50], item["schedule"],
            stock=30, actor_id=ctx.user_id, source_document_id=doc.id,
            prescribed_by=(diff.get("doctor") or None),
        )
        started.append(med.name)
    by_id = {c["medication_id"]: c for c in diff["continue"]}
    for mid in req.update:
        change = by_id.get(mid)
        if not change or not change["changed"]:
            continue
        med = ctx.db.query(models.Medication).filter(models.Medication.id == mid, models.Medication.family_id == ctx.family_id).first()
        schedule_changed = change["prescribed_schedule"] != med.schedule
        domain.update_medication(
            ctx.db, med, {"name": change["prescribed_name"], "dosage": change["prescribed_dosage"][:50], "schedule": change["prescribed_schedule"]}, ctx.user_id
        )
        if schedule_changed and med.reminder_times:
            med.reminder_times = None  # follow the new timing instead of old fixed reminder times
            med.source_document_id = doc.id
            ctx.db.commit()
        updated.append(med.name)
    stoppable = {s["medication_id"] for s in diff["stop"]}
    for mid in req.stop:
        if mid not in stoppable:
            continue
        med = ctx.db.query(models.Medication).filter(models.Medication.id == mid, models.Medication.family_id == ctx.family_id).first()
        domain.update_medication(ctx.db, med, {"is_active": False}, ctx.user_id)
        stopped.append(med.name)
    if started or stopped or updated:
        parts = []
        if started:
            parts.append("Start " + ", ".join(started))
        if updated:
            parts.append("Changed " + ", ".join(updated))
        if stopped:
            parts.append("Stop " + ", ".join(stopped))
        add_timeline_event(
            ctx.db, ctx.family_id, "MEDICATION", f"Prescription applied: {doc.title}", " · ".join(parts), "IMPORTANT", ctx.user_id
        )
    return {"started": started, "updated": updated, "stopped": stopped}


@router.delete("/family/{family_id}/documents/{document_id}", status_code=204)
def delete_document(document_id: str, ctx: FamilyContext = Depends(DOCS_WRITE)):
    doc = _get_document(ctx, document_id)
    ctx.db.query(models.Medication).filter(models.Medication.source_document_id == doc.id).update(
        {"source_document_id": None}
    )
    path = doc.storage_path
    ctx.db.delete(doc)
    ctx.db.commit()
    try:
        os.remove(path)
    except OSError:
        logger.warning("Could not remove %s", path)
