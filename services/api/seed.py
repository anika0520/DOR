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
        family_id=family.id, name="Amlodipine 5mg", dosage="1 tablet", schedule="Morning, After Breakfast",
        reminder_times="08:30", stock=14, instructions="After breakfast, with water", prescribed_by="Dr. R.K. Gupta",
        created_at=now - datetime.timedelta(days=30),
    )
    metformin = models.Medication(
        family_id=family.id, name="Metformin 500mg", dosage="1 tablet", schedule="Night, After Dinner",
        reminder_times="21:00", stock=8, instructions="After dinner", prescribed_by="Dr. R.K. Gupta",
        created_at=now - datetime.timedelta(days=30),
    )
    db.add_all([amlodipine, metformin])
    db.commit()

    # A week of adherence history so the trend is meaningful (one late-night dose missed 3 days ago).
    local_now = to_local(now)
    for days_ago in range(6, 0, -1):
        for med, (hh, mm) in ((amlodipine, (8, 30)), (metformin, (21, 0))):
            slot = _local_at(-days_ago, hh, mm)
            missed = days_ago == 3 and med is metformin
            db.add(
                models.MedicationEvent(
                    medication_id=med.id, family_id=family.id, scheduled_time=slot,
                    status="MISSED" if missed else "TAKEN",
                    actioned_at=None if missed else slot + datetime.timedelta(minutes=12),
                    actioned_by=None if missed else parent.id,
                    reminder_sent_at=slot - datetime.timedelta(minutes=15),
                    child_alerted_at=slot + datetime.timedelta(minutes=45) if missed else None,
                )
            )
    if (local_now.hour, local_now.minute) >= (8, 45):
        slot = _local_at(0, 8, 30)
        db.add(
            models.MedicationEvent(
                medication_id=amlodipine.id, family_id=family.id, scheduled_time=slot, status="TAKEN",
                actioned_at=slot + datetime.timedelta(minutes=12), actioned_by=parent.id,
                reminder_sent_at=slot - datetime.timedelta(minutes=15),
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
        ]
    )
    kirana = models.ServiceProvider(
        family_id=family.id, name="Sahu Kirana Store", phone="+919437000555", categories=["GROCERY", "MEDICINE_DELIVERY"],
        area="Saheed Nagar", notes="Delivers within 2 hours", is_verified=True, verified_by=child.id, verified_at=now - datetime.timedelta(days=40),
    )
    plumber = models.ServiceProvider(
        family_id=family.id, name="Bikash Plumbing Works", phone="+919437000666", categories=["PLUMBING"],
        area="Saheed Nagar", is_verified=True, verified_by=child.id, verified_at=now - datetime.timedelta(days=20),
    )
    electrician = models.ServiceProvider(
        family_id=family.id, name="Raju Electricals", phone="+919437000777", categories=["ELECTRICIAN", "APPLIANCE_REPAIR"],
        area="Rasulgarh", notes="Recommended by Sunita aunty",
    )
    driver = models.ServiceProvider(
        family_id=family.id, name="Ramesh Behera", phone="+919437000333", categories=["TRANSPORT"],
        area="Rasulgarh", notes="Family driver for hospital visits", is_verified=True, verified_by=child.id, verified_at=now - datetime.timedelta(days=60),
    )
    pharmacy = models.ServiceProvider(
        family_id=family.id, name="Apollo Pharmacy, Saheed Nagar", phone="+919437000888", categories=["MEDICINE_DELIVERY"],
        area="Saheed Nagar", is_verified=True, verified_by=child.id, verified_at=now - datetime.timedelta(days=15),
    )
    db.add_all([kirana, plumber, electrician, driver, pharmacy])
    db.commit()
    created = now - datetime.timedelta(hours=3)
    assigned = now - datetime.timedelta(hours=2, minutes=40)
    db.add(
        models.ServiceRequest(
            family_id=family.id, requested_by=parent.id, service_type="GROCERY", title="Monthly grocery refill",
            description="Atta, dal, rice and vegetables", provider_id=kirana.id, provider_name=kirana.name,
            provider_phone=kirana.phone, cost=2380.0, status="ASSIGNED", address="Plot 42, Saheed Nagar",
            preferred_time="This evening", assigned_at=assigned, created_at=created,
            history=[
                {"status": "PENDING", "at": created.isoformat() + "Z", "by": parent.id, "note": "Request created"},
                {"status": "ASSIGNED", "at": assigned.isoformat() + "Z", "by": child.id, "note": "Spoke to Mr. Sahu, delivering by 7 PM"},
            ],
        )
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
            models.TimelineEvent(family_id=family.id, event_type="CHECK_IN", title="Meena checked in: feeling great",
                                 description="Went for my morning walk.", severity="INFO",
                                 actor_id=parent.id, timestamp=max(day_start + datetime.timedelta(minutes=30), now - datetime.timedelta(hours=1))),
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
            models.FamilyMessage(family_id=family.id, sender_id=sibling.id, message_type="PRESENCE",
                                 content="Thinking of you, Maa \u2764\ufe0f", created_at=now - datetime.timedelta(minutes=40)),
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
            share_location=True, last_active_at=now - datetime.timedelta(minutes=40), last_activity="Checked in",
        )
    )
    # Two weeks of home readings: BP mostly fine with two high readings this week, sugar and weight steady.
    readings = []
    for days_ago, (sys_, dia, pulse) in zip(range(13, -1, -2), [(132, 84, 74), (128, 82, 72), (136, 86, 76), (130, 84, 73),
                                                                (146, 92, 78), (134, 85, 74), (144, 91, 77)]):
        readings.append(models.VitalReading(
            family_id=family.id, kind="BLOOD_PRESSURE", systolic=sys_, diastolic=dia, pulse=pulse,
            measured_at=_local_at(-days_ago, 8, 15), recorded_by=parent.id,
        ))
    for days_ago, value in ((12, 118), (8, 124), (5, 121), (1, 126)):
        readings.append(models.VitalReading(
            family_id=family.id, kind="BLOOD_SUGAR", value=value, context="FASTING",
            measured_at=_local_at(-days_ago, 7, 30), recorded_by=parent.id,
        ))
    for days_ago, value in ((27, 64.8), (20, 64.6), (13, 64.9), (6, 64.7)):
        readings.append(models.VitalReading(
            family_id=family.id, kind="WEIGHT", value=value, measured_at=_local_at(-days_ago, 7, 0), recorded_by=parent.id,
        ))
    db.add_all(readings)
    # Family Voice: an everyday reminder set by a child. Voice profiles are never seeded — a voice can
    # only be added by the person it belongs to, with their own consent and their own recordings.
    db.add(
        models.FamilyReminder(
            family_id=family.id, created_by=child.id, title="Call Uncle Prakash to wish him happy birthday",
            due_at=_local_at(1, 11, 0), repeat="NONE",
        )
    )
    db.commit()
    return family


DEMO_INVITE_CODE = "DOR-1234"


def rebase_demo_dates(db: Session) -> int:
    """Keep the demo family looking "live": shift every timestamp forward by the whole days since it was seeded.

    Only touches the seeded demo family (invite code DOR-1234) and only in demo mode. Returns days shifted.
    """
    from sqlalchemy import DateTime

    family = db.query(models.Family).filter(models.Family.invite_code == DEMO_INVITE_CODE).first()
    if not family or not family.created_at:
        return 0
    days = (to_local(utcnow()).date() - to_local(family.created_at).date()).days
    if days < 1:
        return 0
    delta = datetime.timedelta(days=days)
    for mapper in Base.registry.mappers:
        cls = mapper.class_
        table = cls.__table__
        if "family_id" not in table.columns:
            continue
        cols = [c.key for c in table.columns if isinstance(c.type, DateTime)]
        if not cols:
            continue
        for row in db.query(cls).filter(getattr(cls, "family_id") == family.id).all():
            for col in cols:
                value = getattr(row, col)
                if value is not None:
                    setattr(row, col, value + delta)
    # JSON histories carry ISO stamps too; they are display-only, so leave them as written.
    family.created_at = family.created_at + delta
    db.commit()
    return days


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
            shifted = rebase_demo_dates(session)
            print(f"Database already has data; demo dates moved forward {shifted} day(s). Use --reset to start over.")
    finally:
        session.close()
