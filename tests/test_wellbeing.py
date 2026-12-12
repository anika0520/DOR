"""Vitals, "Active today", parent location consent, Vault Q&A, prescription diff, refills, pay requests,
parent help cards, timeline paging and the demo-date rebase."""
import datetime
import uuid

import models
import seed
from conftest import auth_headers as H
from database import SessionLocal


def fam(fid):
    return f"/family/{fid}"


def _set(client, parent, fid, child_id, module, **flags):
    body = {"grantee_id": child_id, "module": module, "can_view": True, "can_edit": True, "is_paused": False}
    body.update(flags)
    assert client.put(f"{fam(fid)}/privacy", headers=H(parent), json=body).status_code == 200


# ─── Vitals ──────────────────────────────────────────────────────

def test_vitals_validation_and_logging(client, parent, child, family_id):
    base = f"{fam(family_id)}/vitals"
    assert client.post(base, headers=H(parent), json={"kind": "BLOOD_PRESSURE", "systolic": 120}).status_code == 422
    assert client.post(base, headers=H(parent), json={"kind": "BLOOD_PRESSURE", "systolic": 80, "diastolic": 120}).status_code == 422
    assert client.post(base, headers=H(parent), json={"kind": "WEIGHT", "value": 400}).status_code == 422
    future = (datetime.datetime.utcnow() + datetime.timedelta(hours=2)).isoformat() + "Z"
    assert client.post(base, headers=H(parent), json={"kind": "WEIGHT", "value": 64, "measured_at": future}).status_code == 422

    cid = uuid.uuid4().hex
    first = client.post(base, headers=H(parent), json={"kind": "BLOOD_SUGAR", "value": 112, "context": "FASTING", "client_id": cid})
    assert first.status_code == 201, first.text
    assert first.json()["flag"] is None and "112" in first.json()["label"]
    again = client.post(base, headers=H(parent), json={"kind": "BLOOD_SUGAR", "value": 112, "context": "FASTING", "client_id": cid})
    assert again.json()["id"] == first.json()["id"]  # offline retry does not duplicate

    rows = client.get(base, headers=H(child), params={"kind": "BLOOD_SUGAR"}).json()
    assert any(r["id"] == first.json()["id"] for r in rows)
    # The child can't delete a parent's reading; the parent can.
    assert client.delete(f"{base}/{first.json()['id']}", headers=H(child)).status_code == 403
    assert client.delete(f"{base}/{first.json()['id']}", headers=H(parent)).status_code == 204


def test_repeated_high_bp_alerts_children_and_pulse(client, parent, child, family_id):
    base = f"{fam(family_id)}/vitals"
    res = client.post(base, headers=H(parent), json={"kind": "BLOOD_PRESSURE", "systolic": 152, "diastolic": 96, "pulse": 80})
    assert res.status_code == 201 and res.json()["flag"] == "HIGH"
    summary = client.get(f"{base}/summary", headers=H(child)).json()
    bp_alert = next(a for a in summary["alerts"] if a["kind"] == "BLOOD_PRESSURE")
    assert bp_alert["severity"] == "IMPORTANT" and "high" in bp_alert["text"]
    assert summary["disclaimer"]

    inbox = client.get(f"{fam(family_id)}/notifications", headers=H(child)).json()
    assert any(n["kind"] == "VITALS" for n in inbox)
    pulse = client.get(f"{fam(family_id)}/pulse", headers=H(child)).json()
    assert any(a["kind"] == "BLOOD_PRESSURE" for a in pulse["vitals_alerts"])
    timeline = client.get(f"{fam(family_id)}/timeline", headers=H(child), params={"event_type": "HEALTH"}).json()
    assert timeline and "BP" in timeline[0]["title"]


def test_vitals_respect_paused_health_sharing(client, parent, child, family_id):
    child_id = child["_user"]["user_id"]
    _set(client, parent, family_id, child_id, "HEALTH", is_paused=True)
    try:
        assert client.get(f"{fam(family_id)}/vitals", headers=H(child)).status_code == 403
        assert client.get(f"{fam(family_id)}/vitals/summary", headers=H(child)).status_code == 403
        pulse = client.get(f"{fam(family_id)}/pulse", headers=H(child)).json()
        assert pulse["vitals_alerts"] == []
        events = client.get(f"{fam(family_id)}/timeline", headers=H(child)).json()
        assert all(e["event_type"] != "HEALTH" for e in events)
    finally:
        _set(client, parent, family_id, child_id, "HEALTH")


# ─── Active today ────────────────────────────────────────────────

def test_active_today_from_any_parent_interaction(client, parent, child, family_id):
    assert client.post(f"{fam(family_id)}/presence/heartbeat", headers=H(parent)).status_code == 204
    # A child's heartbeat is accepted but means nothing.
    assert client.post(f"{fam(family_id)}/presence/heartbeat", headers=H(child)).status_code == 204
    client.post(f"{fam(family_id)}/messages", headers=H(parent), json={"content": "Khana kha liya"})
    activity = client.get(f"{fam(family_id)}/pulse", headers=H(child)).json()["activity"]
    assert activity["active_today"] is True
    assert activity["last_activity"] == "Sent a message"
    # Opening the app right after a real action doesn't overwrite it.
    client.post(f"{fam(family_id)}/presence/heartbeat", headers=H(parent))
    assert client.get(f"{fam(family_id)}/pulse", headers=H(child)).json()["activity"]["last_activity"] == "Sent a message"
    assert "lat" not in str(activity) and "lng" not in str(activity)


# ─── Parent's own location switch ────────────────────────────────

def test_location_sharing_switch_is_parent_only_and_clears_position(client, parent, child, family_id):
    url = f"{fam(family_id)}/location/sharing"
    assert client.put(url, headers=H(child), json={"enabled": True}).status_code == 403
    off = client.put(url, headers=H(parent), json={"enabled": False})
    assert off.status_code == 200
    assert off.json()["sharing_enabled"] is False and off.json()["latitude"] is None
    on = client.put(url, headers=H(parent), json={"enabled": True})
    assert on.json()["sharing_enabled"] is True
    assert client.post(f"{fam(family_id)}/location", headers=H(parent), json={"latitude": 20.29612, "longitude": 85.82455, "accuracy_m": 10}).status_code in (200, 201)
    log = client.get(f"{fam(family_id)}/privacy/access-log", headers=H(parent)).json()
    assert any(r["summary"] == "You turned off location sharing" for r in log)


# ─── Vault questions ─────────────────────────────────────────────

def test_vault_answers_are_grounded(client, child, family_id):
    ask = lambda q: client.post(f"{fam(family_id)}/documents/ask", headers=H(child), json={"question": q}).json()  # noqa: E731

    meds = ask("Which medicines are on the prescription?")
    assert meds["found"] is True and meds["sources"]
    assert meds["sources"][0]["title"] in meds["answer"]  # newest prescription, named in the answer

    amlo = ask("What dose of amlodipine was prescribed?")
    assert amlo["found"] is True and "Amlodipine" in amlo["answer"]

    one = ask("When should she take metformin?")
    assert one["found"] is True and "Metformin" in one["answer"] and "Amlodipine" not in one["answer"]

    doctor = ask("Who is the doctor?")
    assert doctor["found"] is True and "Dr" in doctor["answer"] and doctor["sources"]

    missing = ask("Is she taking rosuvastatin?")
    assert missing["found"] is False and missing["sources"] == []
    assert "Rosuvastatin" in missing["answer"]

    nothing = ask("xylophone repair warranty")
    assert nothing["found"] is False and nothing["sources"] == []


# ─── Prescription diff ───────────────────────────────────────────

def _upload_prescription(client, who, fid, lines, title):
    pdf = seed._sample_prescription_pdf(lines)
    res = client.post(
        f"{fam(fid)}/documents", headers=H(who),
        data={"title": title, "doc_type": "PRESCRIPTION"},
        files={"file": ("rx.pdf", pdf, "application/pdf")},
    )
    assert res.status_code == 201, res.text
    doc = res.json()
    for _ in range(20):
        doc = client.get(f"{fam(fid)}/documents/{doc['id']}", headers=H(who)).json()
        if doc["ocr_status"] == "DONE":
            break
    assert doc["ocr_status"] == "DONE"
    return doc


def test_prescription_diff_start_continue_stop(client, child, family_id):
    doc = _upload_prescription(client, child, family_id, [
        "Dr. S. Mohanty, MBBS",
        "Date: 01/12/2026",
        "Rx",
        "1. Tab. Amlodipine 10mg 1-0-0 x 30 days",
        "2. Tab. Pantoprazole 40mg 1-0-0 before breakfast x 14 days",
    ], "Follow-up prescription - Dr. Mohanty")
    diff = client.get(f"{fam(family_id)}/documents/{doc['id']}/medication-diff", headers=H(child)).json()
    assert [s["name"].lower() for s in diff["start"]] and "pantoprazole" in diff["start"][0]["name"].lower()
    amlo = next(c for c in diff["continue"] if c["name"].lower().startswith("amlodipine"))
    assert amlo["changed"] is True and amlo["prescribed_strength"] == "10mg" and amlo["current_strength"] == "5mg"
    assert any(s["name"].lower().startswith("metformin") for s in diff["stop"])
    assert "not stopped automatically" in diff["note"]

    # Apply only the start; nothing is stopped or changed unless chosen.
    applied = client.post(
        f"{fam(family_id)}/documents/{doc['id']}/apply-medication-diff", headers=H(child),
        json={"start": [diff["start"][0]["name"]], "update": [], "stop": []},
    ).json()
    assert applied["started"] and not applied["stopped"] and not applied["updated"]
    meds = client.get(f"{fam(family_id)}/medications", headers=H(child)).json()
    names = [m["name"].lower() for m in meds if m["is_active"]]
    assert any(n.startswith("pantoprazole") for n in names) and any(n.startswith("metformin") for n in names)
    again = client.get(f"{fam(family_id)}/documents/{doc['id']}/medication-diff", headers=H(child)).json()
    assert again["start"] == []


def test_prescription_diff_requires_medicine_access(client, parent, child, family_id):
    child_id = child["_user"]["user_id"]
    _set(client, parent, family_id, child_id, "MEDICATIONS", is_paused=True)
    try:
        res = client.get(f"{fam(family_id)}/documents/seed-prescription-0001/medication-diff", headers=H(child))
        assert res.status_code == 403
        assert client.get(f"{fam(family_id)}/refill/preview", headers=H(child)).status_code == 403
    finally:
        _set(client, parent, family_id, child_id, "MEDICATIONS")


# ─── Refill ──────────────────────────────────────────────────────

def test_refill_prefills_and_orders_with_prescription(client, child, family_id):
    preview = client.get(f"{fam(family_id)}/refill/preview", headers=H(child)).json()
    assert preview["items"], "seed has low-stock medicines"
    item = preview["items"][0]
    assert item["dosage"] and item["quantity"] >= 7
    assert preview["prescription"]["document_id"]

    order = client.post(
        f"{fam(family_id)}/refill-orders", headers=H(child),
        json={"medication_ids": [i["medication_id"] for i in preview["items"]]},
    )
    assert order.status_code == 201, order.text
    body = order.json()
    assert body["service_type"] == "MEDICINE_DELIVERY" and body["document_id"] == preview["prescription"]["document_id"]
    assert [i["medication_id"] for i in body["order_items"]] == [i["medication_id"] for i in preview["items"]]
    assert item["name"] in body["description"]
    bad = client.post(f"{fam(family_id)}/refill-orders", headers=H(child), json={"medication_ids": ["nope"]})
    assert bad.status_code == 404


# ─── Parent help cards & pay requests ────────────────────────────

def test_whos_coming_and_work_is_done(client, parent, child, family_id):
    today = client.get(f"{fam(family_id)}/helpers/today", headers=H(parent)).json()
    grocery = next(c for c in today["coming"] if c["service_type"] == "GROCERY")
    assert grocery["helper_name"] and grocery["helper_phone"] and grocery["verified"] is True
    done = client.post(f"{fam(family_id)}/service-requests/{grocery['request_id']}/done", headers=H(parent))
    assert done.status_code == 200 and done.json()["status"] == "CONFIRMED"
    after = client.get(f"{fam(family_id)}/helpers/today", headers=H(parent)).json()
    assert all(c["request_id"] != grocery["request_id"] for c in after["coming"])
    assert client.post(f"{fam(family_id)}/service-requests/{grocery['request_id']}/done", headers=H(parent)).status_code == 409


def test_pay_this_bill_for_me(client, parent, child, family_id):
    res = client.post(
        f"{fam(family_id)}/payment-requests", headers=H(parent),
        json={"title": "Water bill", "amount": 640, "note": "Due Friday"},
    )
    assert res.status_code == 201, res.text
    row = res.json()
    assert row["payment_requested_at"] and row["cost"] == 640
    inbox = client.get(f"{fam(family_id)}/notifications", headers=H(child)).json()
    note = next(n for n in inbox if n["kind"] == "PAYMENT_REQUEST")
    assert "Water bill" in note["title"]

    bills = client.get(f"{fam(family_id)}/helpers/today", headers=H(child)).json()["bills"]
    assert any(b["request_id"] == row["id"] and b["payment_requested_at"] for b in bills)
    paid = client.post(f"{fam(family_id)}/service-requests/{row['id']}/pay", headers=H(child)).json()
    assert paid["mode"] == "demo" and paid["status"] == "PAID"
    again = client.post(f"{fam(family_id)}/service-requests/{row['id']}/request-payment", headers=H(parent), json={})
    assert again.status_code == 409


# ─── Timeline paging ─────────────────────────────────────────────

def test_timeline_cursor_pages_without_overlap(client, child, family_id):
    url = f"{fam(family_id)}/timeline"
    first = client.get(url, headers=H(child), params={"limit": 5}).json()
    assert len(first) == 5
    last = first[-1]
    second = client.get(url, headers=H(child), params={"limit": 5, "before": last["timestamp"], "before_id": last["id"]}).json()
    assert second and not ({e["id"] for e in first} & {e["id"] for e in second})
    assert all(e["timestamp"] <= last["timestamp"] for e in second)


# ─── Demo dates stay fresh ───────────────────────────────────────

def test_demo_dates_rebase_shifts_whole_days(client, family_id):
    db = SessionLocal()
    try:
        fam_row = db.query(models.Family).filter(models.Family.id == family_id).first()
        appt = db.query(models.Appointment).filter(models.Appointment.family_id == family_id).first()
        before_appt = appt.date
        fam_row.created_at = fam_row.created_at - datetime.timedelta(days=3)
        db.commit()
        assert seed.rebase_demo_dates(db) == 3
        db.refresh(appt)
        assert appt.date - before_appt == datetime.timedelta(days=3)
        assert seed.rebase_demo_dates(db) == 0  # idempotent once current
    finally:
        db.close()


def test_location_reports_refused_while_sharing_is_off(client, parent, family_id):
    url = f"{fam(family_id)}/location"
    client.put(f"{url}/sharing", headers=H(parent), json={"enabled": False})
    try:
        refused = client.post(url, headers=H(parent), json={"latitude": 20.3, "longitude": 85.8})
        assert refused.status_code == 409
    finally:
        client.put(f"{url}/sharing", headers=H(parent), json={"enabled": True})
    assert client.post(url, headers=H(parent), json={"latitude": 20.29612, "longitude": 85.82455}).status_code == 200
