"""Grounded answers from the family Vault, and the "what changed?" diff for a new prescription.

Answers come only from fields DOR actually extracted from a document (medicines, doctor, date,
diagnosis, tests). If nothing relevant is on file, the answer says so plainly and carries no
sources, so the UI never shows a "source" chip next to "I couldn't find that".
"""
import re
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

import documents_intel
import models
from timeutil import format_local

# Question words → which extracted field answers them. Order matters: the first match wins.
_INTENTS = (
    ("medicines", ("medicine", "medicines", "medication", "tablet", "tablets", "tab", "capsule", "rx", "mg", "prescribed", "prescribe", "take", "taking", "taken", "on",
                   "dose", "dosage", "pill", "pills", "drug", "dawai", "dawa", "goli")),
    ("tests", ("test", "tests", "lab", "report", "investigation", "scan", "x-ray", "xray", "blood test")),
    ("diagnosis", ("diagnosis", "diagnosed", "condition", "problem", "disease", "why")),
    ("doctor", ("doctor", "dr", "physician", "who prescribed", "consultant")),
    ("date", ("when", "date", "day")),
)
_INTENT_WORDS = {w for _, ws in _INTENTS for w in ws}
_STOP = {
    "which", "what", "where", "there", "their", "these", "those", "about", "should", "would", "could", "taking",
    "takes", "taken", "currently", "latest", "today", "listed", "written", "papa's", "mummy", "mother", "father",
    "prescription", "prescriptions", "medicines", "tablets", "doctor", "document", "documents", "vault", "please",
    "tell", "does", "have", "with", "from", "for", "the", "need", "needs", "still", "daily", "every", "morning",
    "night", "evening", "after", "before", "breakfast", "dinner", "lunch", "food", "meals", "much", "many", "times",
    "sugar", "diabetes", "pressure", "blood", "heart", "thyroid", "cholesterol", "fever", "pain", "stomach", "acidity",
}
_FORM_WORDS = {"tab", "tab.", "tablet", "tabs", "cap", "cap.", "capsule", "syp", "syrup", "inj", "injection", "t.", "c."}
_TOKEN = re.compile(r"[a-z][a-z0-9\-]+")


def _intent(question: str) -> Optional[str]:
    low = f" {question.lower()} "
    for name, words in _INTENTS:
        for w in words:
            if re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", low):
                return name
    return None


_STRENGTH = re.compile(r"(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|iu|units?)\b", re.I)


def strength(text: str) -> Optional[str]:
    """'Amlodipine 10mg' → '10mg'."""
    m = _STRENGTH.search(text or "")
    return f"{m.group(1)}{m.group(2).lower()}" if m else None


def med_key(name: str) -> str:
    """'Tab. Metformin 500mg' and 'Metformin' → 'metformin'."""
    for tok in _TOKEN.findall((name or "").lower()):
        if tok in _FORM_WORDS or tok.rstrip(".") in _FORM_WORDS:
            continue
        return tok
    return (name or "").strip().lower()


def _prescriptions(db: Session, family_id: str) -> List[models.Document]:
    return (
        db.query(models.Document)
        .filter(
            models.Document.family_id == family_id,
            models.Document.ocr_status == models.OcrStatus.DONE.value,
        )
        .order_by(models.Document.uploaded_at.desc())
        .all()
    )


def _source(doc: models.Document, snippet: str) -> Dict[str, Any]:
    return {"document_id": doc.id, "title": doc.title, "doc_type": doc.doc_type, "snippet": snippet[:200]}


def _med_line(m: Dict[str, Any]) -> str:
    parts = [m.get("name") or ""]
    if m.get("dosage"):
        parts.append(m["dosage"])
    if m.get("frequency"):
        parts.append(m["frequency"])
    if m.get("duration"):
        parts.append(f"for {m['duration']}")
    return " · ".join(p for p in parts if p)


def ask(db: Session, family_id: str, question: str) -> Dict[str, Any]:
    intent = _intent(question)
    docs = _prescriptions(db, family_id)
    if not docs:
        return {"found": False, "answer": "There are no read documents in the Vault yet.", "sources": [], "intent": intent}

    q_tokens = set(_TOKEN.findall(question.lower()))
    known = {med_key(m.get("name", "")) for d in docs for m in (d.extracted_entities or {}).get("medications", []) if isinstance(m, dict)}
    if q_tokens & known:  # "When should she take Metformin?" is about the medicine, not the document date
        intent = "medicines"

    # Narrow to documents the question points at (e.g. "Metformin", "Dr Gupta"), else the newest first.
    hits = documents_intel.search_documents(db, family_id, question, limit=5)
    hit_ids = [h["document"].id for h in hits if h["document"].ocr_status == models.OcrStatus.DONE.value]
    ordered = [d for d in docs if d.id in hit_ids] + [d for d in docs if d.id not in hit_ids]

    if intent == "medicines":
        # A named medicine narrows to that medicine across documents.
        for doc in ordered:
            meds = [m for m in (doc.extracted_entities or {}).get("medications", []) if isinstance(m, dict) and m.get("name")]
            named = [m for m in meds if med_key(m["name"]) in q_tokens]
            if named:
                lines = "; ".join(_med_line(m) for m in named)
                return {"found": True, "answer": f"{doc.title}: {lines}.", "sources": [_source(doc, lines)], "intent": intent}
        # A specific name we can't find anywhere (e.g. "Is she on Atorvastatin?") must not get a generic list back.
        unknown = [t for t in q_tokens if len(t) >= 5 and t not in _STOP and t not in _INTENT_WORDS]
        corpus = " ".join(documents_intel._searchable(d).lower() for d in docs)
        missing = [t for t in unknown if t not in corpus]
        if missing:
            return {
                "found": False,
                "answer": f"I couldn't find {missing[0].capitalize()} in any document on file.",
                "sources": [],
                "intent": intent,
            }
        for doc in ordered:
            meds = [m for m in (doc.extracted_entities or {}).get("medications", []) if isinstance(m, dict) and m.get("name")]
            if meds:
                lines = "; ".join(_med_line(m) for m in meds)
                return {
                    "found": True,
                    "answer": f"{doc.title} lists {len(meds)} medicine{'s' if len(meds) != 1 else ''}: {lines}.",
                    "sources": [_source(doc, lines)],
                    "intent": intent,
                }
        return {"found": False, "answer": "I couldn't find any medicines in the documents on file.", "sources": [], "intent": intent}

    if intent in ("doctor", "date", "diagnosis", "tests"):
        field = {"doctor": "doctor", "date": "date", "diagnosis": "diagnosis", "tests": "tests"}[intent]
        for doc in ordered:
            value = (doc.extracted_entities or {}).get(field)
            if field == "date" and not value:
                value = None
            if value:
                text = ", ".join(value) if isinstance(value, list) else str(value)
                answer = {
                    "doctor": f"{doc.title} is from {text}.",
                    "date": f"{doc.title} is dated {text}.",
                    "diagnosis": f"{doc.title} notes: {text}.",
                    "tests": f"{doc.title} asks for: {text}.",
                }[intent]
                return {"found": True, "answer": answer, "sources": [_source(doc, text)], "intent": intent}
        noun = {"doctor": "a doctor's name", "date": "a date", "diagnosis": "a diagnosis", "tests": "any tests"}[intent]
        return {"found": False, "answer": f"I couldn't find {noun} in the documents on file.", "sources": [], "intent": intent}

    # No recognised intent: only answer if the words actually appear in a document.
    if hits:
        top = hits[0]
        doc = top["document"]
        return {
            "found": True,
            "answer": f"This appears in {doc.title} (uploaded {format_local(doc.uploaded_at)}). Open it to read the exact wording.",
            "sources": [_source(doc, top["snippet"])],
            "intent": None,
        }
    return {
        "found": False,
        "answer": "I couldn't find that in the Vault. Try a medicine name, the doctor, or words from the document.",
        "sources": [],
        "intent": None,
    }


def medication_diff(db: Session, family_id: str, doc: models.Document) -> Dict[str, Any]:
    """Compare a prescription with what is tracked today: Start (new), Continue (same or changed), Not on this prescription."""
    detected = [m for m in (doc.extracted_entities or {}).get("medications", []) if isinstance(m, dict) and m.get("name")]
    active = (
        db.query(models.Medication)
        .filter(models.Medication.family_id == family_id, models.Medication.is_active == True)  # noqa: E712
        .order_by(models.Medication.name.asc())
        .all()
    )
    by_key = {med_key(m.name): m for m in active}
    start, cont, seen = [], [], set()
    for item in detected:
        key = med_key(item["name"])
        if key in seen:
            continue
        seen.add(key)
        schedule = documents_intel.frequency_to_schedule(item.get("frequency"), item.get("instructions"))
        current = by_key.get(key)
        if current is None:
            start.append({
                "name": item["name"][:100],
                "dosage": item.get("dosage"),
                "frequency": item.get("frequency"),
                "schedule": schedule,
                "duration": item.get("duration"),
            })
        else:
            new_dosage = (item.get("dosage") or "").strip()
            old_strength = strength(f"{current.name} {current.dosage}")
            new_strength = strength(f"{item['name']} {new_dosage}")
            strength_changed = bool(old_strength and new_strength and old_strength != new_strength)
            dose_changed = strength_changed or (bool(new_dosage) and new_dosage.lower() != (current.dosage or "").lower())
            new_slots = set(s.strip() for s in schedule.split(",")[:3] if s.strip() in ("Morning", "Afternoon", "Night"))
            old_slots = set(s.strip() for s in (current.schedule or "").split(",") if s.strip() in ("Morning", "Afternoon", "Night"))
            timing_changed = bool(item.get("frequency")) and bool(new_slots) and new_slots != old_slots
            cont.append({
                "medication_id": current.id,
                "name": current.name,
                "prescribed_name": item["name"][:100] if strength_changed else current.name,
                "current_strength": old_strength,
                "prescribed_strength": new_strength,
                "current_dosage": current.dosage,
                "current_schedule": current.schedule,
                "prescribed_dosage": new_dosage or current.dosage,
                "prescribed_schedule": schedule if timing_changed else current.schedule,
                "changed": dose_changed or timing_changed,
            })
    not_listed = [
        {"medication_id": m.id, "name": m.name, "dosage": m.dosage, "schedule": m.schedule}
        for key, m in by_key.items() if key not in seen
    ]
    return {
        "document_id": doc.id,
        "document_title": doc.title,
        "doctor": (doc.extracted_entities or {}).get("doctor"),
        "date": (doc.extracted_entities or {}).get("date"),
        "start": start,
        "continue": cont,
        "stop": not_listed,
        "note": "Medicines missing from this prescription are not stopped automatically. "
                "Only stop a medicine if the doctor said so.",
    }
