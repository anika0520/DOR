"""Demo data for DOR.

    python seed.py            # seed only when the database is empty
    python seed.py --reset    # drop everything and re-seed (development only)
"""
import datetime
import os
import sys

from sqlalchemy.orm import Session

import models
from config import settings
from database import Base, SessionLocal, engine
from timeutil import LOCAL_TZ, local_day_bounds_utc, local_to_utc_naive, to_local, utcnow


def _sample_prescription_pdf(lines):
    """Build a minimal single-page text PDF (no external dependency)."""
    def esc(s):
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    stream_lines = ["BT", "/F1 12 Tf", "50 780 Td", "16 TL"]
    for line in lines:
        stream_lines.append(f"({esc(line)}) Tj T*")
    stream_lines.append("ET")
    stream = "\n".join(stream_lines).encode("latin-1")

    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode() + b"0000000000 65535 f \n"
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def _local_at(days_from_today: int, hour: int, minute: int = 0) -> datetime.datetime:
    base = to_local(utcnow()).date() + datetime.timedelta(days=days_from_today)
    return local_to_utc_naive(datetime.datetime(base.year, base.month, base.day, hour, minute, tzinfo=LOCAL_TZ))


def seed_demo(db: Session) -> models.Family:
    now = utcnow()
    day_start, _ = local_day_bounds_utc(now)

    parent = models.User(phone="+919999999999", role="PARENT", name="Meena Sharma", language_preference="hi")
    child = models.User(phone="+918888888888", role="CHILD", name="Anika Sharma", language_preference="en")
    sibling = models.User(phone="+917777777777", role="CHILD", name="Rohan Sharma", language_preference="en")
    db.add_all([parent, child, sibling])
    db.commit()

    family = models.Family(name="Sharma Family", city="Bhubaneswar, Odisha", invite_code="DOR-1234", created_by=child.id)
    db.add(family)
    db.commit()
    db.add_all([models.FamilyMember(family_id=family.id, user_id=u.id) for u in (parent, child, sibling)])
    db.commit()

    amlodipine = models.Medication(
        family_id=family.id, name="Amlodipine 5mg", dosage="1 tablet", schedule="Morning, After Breakfast", stock=14
    )
    metformin = models.Medication(
        family_id=family.id, name="Metformin 500mg", dosage="1 tablet", schedule="Night, After Dinner", stock=8
    )
    db.add_all([amlodipine, metformin])
    db.commit()

    taken_at = max(day_start + datetime.timedelta(minutes=5), now - datetime.timedelta(hours=4))
    db.add(
        models.MedicationEvent(
            medication_id=amlodipine.id,
            family_id=family.id,
            scheduled_time=taken_at,
            status="TAKEN",
            actioned_at=taken_at + datetime.timedelta(minutes=15),
            actioned_by=parent.id,
        )
    )
    db.add(
        models.Appointment(
            family_id=family.id,
            doctor_name="Dr. R.K. Gupta",
            specialty="Cardiologist",
            date=_local_at(1, 11, 30),
            location="Apollo Hospitals, Bhubaneswar",
            status="UPCOMING",
            notes="Quarterly blood pressure checkup and ECG review.",
        )
    )

    db.add_all(
        [
            models.TrustedContact(family_id=family.id, name="Sunita Patel", relationship_type="NEIGHBOR", phone="+919437000111",
                                  can_receive_sos=True, address="Flat 4B, next door, Saheed Nagar"),
            models.TrustedContact(family_id=family.id, name="Dr. S. Mohanty", relationship_type="LOCAL_DOCTOR", phone="+919437000222",
                                  can_receive_sos=True, address="Mohanty Clinic, Saheed Nagar"),
            models.TrustedContact(family_id=family.id, name="Ramesh Behera", relationship_type="DRIVER", phone="+919437000333",
                                  can_receive_sos=False, address="Rasulgarh, Bhubaneswar"),
            models.TrustedContact(family_id=family.id, name="Uncle Prakash", relationship_type="RELATIVE", phone="+919437000444",
                                  can_receive_sos=True, address="Cuttack"),
        ]
    )

    db.add_all(
        [
            models.ServiceRequest(
                family_id=family.id, requested_by=child.id, service_type="ELECTRICITY_BILL", title="Electricity Bill",
                description="TPCODL bill for the Bhubaneswar home", provider_name="TPCODL", cost=1450.0,
                due_date=_local_at(1, 23, 59), status="PENDING",
            ),
            models.ServiceRequest(
                family_id=family.id, requested_by=parent.id, service_type="GROCERY", title="Monthly grocery refill",
                description="Atta, dal, rice and vegetables", provider_name="Local Kirana (verified)", cost=2380.0,
                status="IN_PROGRESS",
            ),
        ]
    )

    pdf_lines = [
        "Dr. R.K. Gupta, MD (Cardiology)",
        "Apollo Hospitals, Bhubaneswar",
        "Date: 12/09/2026",
        "Patient: Meena Sharma",
        "Dx: Hypertension, Type 2 Diabetes",
        "Rx",
        "1. Tab. Amlodipine 5mg 1-0-0 x 30 days after breakfast",
        "2. Tab. Metformin 500mg 0-0-1 x 30 days after dinner",
        "Advice: Low salt diet, 30 minute walk daily",
        "Follow-up: Review with BP chart after 3 months",
    ]
    folder = os.path.join(settings.upload_dir, family.id)
    os.makedirs(folder, exist_ok=True)
    doc_id = "seed-prescription-0001"
    path = os.path.join(folder, f"{doc_id}.pdf")
    content = _sample_prescription_pdf(pdf_lines)
    with open(path, "wb") as fh:
        fh.write(content)

    import documents_intel

    result = documents_intel.extract_document(content, "application/pdf")
    db.add(
        models.Document(
            id=doc_id,
            family_id=family.id,
            uploaded_by=child.id,
            title="Cardiology prescription - Dr. Gupta",
            doc_type="PRESCRIPTION",
            file_url=f"/family/{family.id}/documents/{doc_id}/file",
            storage_path=path,
            mime_type="application/pdf",
            size_bytes=len(content),
            ocr_status=result.status,
            ocr_provider=result.provider,
            ocr_text=result.text or "\n".join(pdf_lines),
            extracted_entities=result.entities or documents_intel.parse_prescription_text("\n".join(pdf_lines)),
        )
    )

    db.add_all(
        [
            models.TimelineEvent(family_id=family.id, event_type="CHECK_IN", title="Mom checked in via DOR Companion",
                                 description="Good morning voice check-in completed. Feeling cheerful.", severity="INFO",
                                 actor_id=parent.id, timestamp=now - datetime.timedelta(hours=1)),
            models.TimelineEvent(family_id=family.id, event_type="MEDICATION", title="Morning dose taken: Amlodipine 5mg",
                                 description="Logged on schedule after breakfast", severity="INFO", actor_id=parent.id,
                                 timestamp=now - datetime.timedelta(hours=3, minutes=45)),
            models.TimelineEvent(family_id=family.id, event_type="REMINDER", title="Appointment reminder: Dr. R.K. Gupta",
                                 description="Scheduled for tomorrow at 11:30 AM at Apollo Hospitals", severity="INFO",
                                 actor_id=child.id, timestamp=now - datetime.timedelta(hours=5)),
        ]
    )
    db.add_all(
        [
            models.FamilyMessage(family_id=family.id, sender_id=child.id, message_type="TEXT",
                                 content="Good morning Maa! Don't forget your BP medicine. Love you.",
                                 created_at=now - datetime.timedelta(hours=6)),
            models.FamilyMessage(family_id=family.id, sender_id=parent.id, message_type="TEXT",
                                 content="Le li beta. Tum time par khana khana.", created_at=now - datetime.timedelta(hours=5, minutes=30)),
        ]
    )
    apollo = models.Hospital(
        family_id=family.id, name="Apollo Hospitals, Bhubaneswar", phone="+916742303000", emergency_phone="+916742301111",
        address="Plot 251, Old Sainik School Rd, Unit 15", city="Bhubaneswar", latitude=20.3016, longitude=85.8398,
        specialties=["Cardiology", "Endocrinology", "General Medicine", "Emergency"], has_emergency=True,
    )
    kims = models.Hospital(
        family_id=family.id, name="KIMS Hospital", phone="+916742725000", emergency_phone="+916742725555",
        address="KIIT Road, Patia", city="Bhubaneswar", latitude=20.3563, longitude=85.8189,
        specialties=["Neurology", "Orthopaedics", "Emergency"], has_emergency=True,
    )
    db.add_all([apollo, kims])
    db.commit()
    db.add_all(
        [
            models.Doctor(family_id=family.id, hospital_id=apollo.id, name="Dr. R.K. Gupta", specialty="Cardiologist",
                          phone="+916742303111", notes="Quarterly BP and ECG review"),
            models.Doctor(family_id=family.id, name="Dr. S. Mohanty", specialty="General Physician", phone="+919437000222",
                          clinic_address="Mohanty Clinic, Saheed Nagar"),
        ]
    )
    db.add(
        models.ParentProfile(
            family_id=family.id, user_id=parent.id, current_lat=20.29612, current_lng=85.82455, accuracy_m=12.0,
            last_location_updated=now, home_lat=20.2961, home_lng=85.8245, radius_meters=200, last_geofence_state="HOME",
        )
    )
    db.commit()
    return family


def seed_if_empty(db: Session) -> bool:
    if db.query(models.User.id).first():
        return False
    family = seed_demo(db)
    print(f"Seeded demo family {family.id} (invite code {family.invite_code})")
    return True


if __name__ == "__main__":
    if settings.is_production:
        sys.exit("Refusing to seed a production environment")
    if "--reset" in sys.argv:
        Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    session = SessionLocal()
    try:
        if not seed_if_empty(session):
            print("Database already has data. Use --reset to start over.")
    finally:
        session.close()
