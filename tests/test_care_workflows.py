"""End-to-end care journeys on a freshly registered family: SOS lifecycle, trusted assistance,
medication intelligence, narrative pulse, AI confirmations, presence and privacy."""
import datetime

import pytest

import models
from database import SessionLocal
from timeutil import LOCAL_TZ, local_to_utc_naive, to_local, utcnow


def _signup(client, phone, name, role):
    client.post("/auth/login", json={"phone": phone})
    res = client.post("/auth/verify", json={"phone": phone, "otp": "123456", "name": name, "role": role})
    assert res.status_code == 200, res.text
    data = res.json()
    return {"Authorization": f"Bearer {data['access_token']}", "_user": data}


def H(user):
    return {"Authorization": user["Authorization"]}


@pytest.fixture(scope="module")
def fam(client):
    """Journey 1: parent registers -> creates family -> children join by invite code."""
    parent = _signup(client, "+915550000001", "Kamala Iyer", "PARENT")
    child = _signup(client, "+915550000002", "Arjun Iyer", "CHILD")
    other = _signup(client, "+915550000003", "Divya Iyer", "CHILD")
    created = client.post("/family/create", headers=H(parent), json={"name": "Iyer Family", "city": "Chennai"}).json()
    for member in (child, other):
        assert client.post("/family/join", headers=H(member), json={"invite_code": created["invite_code"]}).status_code == 200
    members = client.get(f"/family/{created['family_id']}/members", headers=H(child)).json()
    assert {m["name"] for m in members} == {"Kamala Iyer", "Arjun Iyer", "Divya Iyer"}
    base = f"/family/{created['family_id']}"
    return {"id": created["family_id"], "base": base, "parent": parent, "child": child, "other": other}


def _local_today_at(hour, minute=0):
    d = to_local(utcnow()).date()
    return local_to_utc_naive(datetime.datetime(d.year, d.month, d.day, hour, minute, tzinfo=LOCAL_TZ))


# ─── SOS ─────────────────────────────────────────────────────────

def test_sos_full_lifecycle_with_responder_and_audit_log(client, fam):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    contact = client.post(
        f"{base}/trusted-contacts",
        headers=H(child),
        json={"name": "Lakshmi (neighbour)", "relationship": "NEIGHBOR", "phone": "9840000001", "can_receive_sos": True},
    ).json()

    sent = client.post(f"{base}/sos", headers=H(parent), json={"category": "FALL", "note": "Slipped in bathroom", "share_location": False}).json()
    assert sent["status"] == "ACTIVE" and not sent["duplicate"] and not sent["location_shared"]
    alert_id = sent["alert_id"]

    # A panicked double tap must not create a second incident
    again = client.post(f"{base}/sos", headers=H(parent), json={"category": "FALL"}).json()
    assert again["duplicate"] and again["alert_id"] == alert_id
    assert len(client.get(f"{base}/sos/active", headers=H(child)).json()) == 1

    # Child is notified
    inbox = client.get(f"{base}/notifications", headers=H(child)).json()
    assert any(n["kind"] == "SOS" and "Kamala" in n["title"] for n in inbox)

    assert client.post(f"{base}/sos/{alert_id}/acknowledge", headers=H(child)).json()["status"] == "ACKNOWLEDGED"
    assigned = client.post(f"{base}/sos/{alert_id}/assign", headers=H(child), json={"contact_id": contact["id"]}).json()
    assert assigned["status"] == "RESPONDER_ASSIGNED" and assigned["responder_name"] == "Lakshmi (neighbour)"
    started = client.post(f"{base}/sos/{alert_id}/start", headers=H(child), json={"note": "Lakshmi is at the door"}).json()
    assert started["status"] == "IN_PROGRESS"
    client.post(f"{base}/sos/{alert_id}/notes", headers=H(child), json={"note": "Minor bruise, no fracture"})

    # Parent is told someone has seen their SOS
    parent_inbox = client.get(f"{base}/notifications", headers=H(parent)).json()
    assert any("seen your SOS" in n["title"] for n in parent_inbox)

    # Cancelling once help is in progress is not allowed; resolving is
    assert client.post(f"{base}/sos/{alert_id}/cancel", headers=H(parent), json={}).status_code == 409
    client.post(f"{base}/sos/{alert_id}/resolve", headers=H(child), json={"resolution_notes": "All okay, resting"})

    detail = client.get(f"{base}/sos/{alert_id}", headers=H(parent)).json()
    assert detail["status"] == "RESOLVED" and detail["category"] == "FALL"
    statuses = [u["status"] for u in detail["updates"] if u["kind"] == "STATUS"]
    assert statuses == ["ACTIVE", "ACKNOWLEDGED", "RESPONDER_ASSIGNED", "IN_PROGRESS", "RESOLVED"]
    delivery = [u["message"] for u in detail["updates"] if u["kind"] == "DELIVERY"]
    assert delivery and "SMS not configured" in delivery[0] and "does not contact 112" in delivery[0]
    assert any(u["kind"] == "NOTE" for u in detail["updates"])
    assert client.post(f"{base}/sos/{alert_id}/start", headers=H(child), json={}).status_code == 409
    history = client.get(f"{base}/sos/history", headers=H(child)).json()
    assert history[0]["id"] == alert_id


def test_sos_cancel_drill_and_foreign_responder(client, fam, outbound):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    drill = client.post(f"{base}/sos", headers=H(parent), json={"is_drill": True}).json()
    assert drill["is_drill"]
    pulse = client.get(f"{base}/pulse", headers=H(child)).json()
    assert pulse["active_alerts"] == 0  # drills never count as real emergencies
    assert any(i["kind"] == "SOS" and "drill" in i["text"].lower() for i in pulse["story"])
    detail = client.get(f"{base}/sos/{drill['alert_id']}", headers=H(child)).json()
    assert any("Drill" in u["message"] and u["kind"] == "DELIVERY" for u in detail["updates"])
    assert not outbound.calls  # nothing left DOR

    # Responder must belong to this family
    assert client.post(f"{base}/sos/{drill['alert_id']}/assign", headers=H(child), json={"contact_id": "nope"}).status_code == 404
    assert client.post(f"{base}/sos/{drill['alert_id']}/assign", headers=H(child), json={}).status_code == 422
    cancelled = client.post(f"{base}/sos/{drill['alert_id']}/cancel", headers=H(parent), json={"resolution_notes": "Practice done"})
    assert cancelled.json()["status"] == "CANCELLED"
    assert client.get(f"{base}/sos/active", headers=H(child)).json() == []


def test_stalled_responder_is_escalated_once(client, fam):
    from notifications import escalation as esc

    base, parent, child = fam["base"], fam["parent"], fam["child"]
    alert_id = client.post(f"{base}/sos", headers=H(parent), json={"note": "chest discomfort", "category": "MEDICAL"}).json()["alert_id"]
    client.post(f"{base}/sos/{alert_id}/assign", headers=H(child), json={"user_id": fam["other"]["_user"]["user_id"]})
    db = SessionLocal()
    try:
        later = utcnow() + datetime.timedelta(minutes=30)
        assert esc.escalate_unacknowledged_sos(db, now=later) >= 1
        assert esc.escalate_unacknowledged_sos(db, now=later) == 0
    finally:
        db.close()
    detail = client.get(f"{base}/sos/{alert_id}", headers=H(child)).json()
    assert any(u["kind"] == "ESCALATION" and "has not confirmed" in u["message"] for u in detail["updates"])
    client.post(f"{base}/sos/{alert_id}/resolve", headers=H(child), json={})


# ─── Trusted assistance ──────────────────────────────────────────

def test_assistance_request_lifecycle_with_verified_provider(client, fam):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    provider = client.post(
        f"{base}/providers", headers=H(child), json={"name": "Murugan Plumbing", "phone": "9840000002", "categories": ["PLUMBING"]}
    ).json()
    assert provider["is_verified"] is False
    electrician = client.post(
        f"{base}/providers", headers=H(child), json={"name": "Spark Electricals", "phone": "9840000003", "categories": ["ELECTRICIAN"]}
    ).json()
    verified = client.patch(f"{base}/providers/{provider['id']}", headers=H(child), json={"is_verified": True}).json()
    assert verified["is_verified"] and verified["verified_by"] == child["_user"]["user_id"]

    req = client.post(
        f"{base}/service-requests",
        headers=H(parent),
        json={"service_type": "PLUMBING", "description": "Kitchen tap leaking", "address": "12 Gandhi St", "preferred_time": "Morning"},
    ).json()
    assert req["status"] == "PENDING" and req["history"][0]["status"] == "PENDING"
    rid = req["id"]

    matches = client.get(f"{base}/service-requests/{rid}/matches", headers=H(child)).json()
    assert [m["id"] for m in matches] == [provider["id"]]
    assert client.post(f"{base}/service-requests/{rid}/assign", headers=H(child), json={"provider_id": electrician["id"]}).status_code == 422
    # Cannot confirm a job that has not been reported done
    assert client.post(f"{base}/service-requests/{rid}/confirm", headers=H(parent), json={}).status_code == 409

    assigned = client.post(f"{base}/service-requests/{rid}/assign", headers=H(child), json={"provider_id": provider["id"], "note": "Coming at 10"}).json()
    assert assigned["status"] == "ASSIGNED" and assigned["provider_verified"] and assigned["provider_phone"] == "+919840000002"
    assert client.post(f"{base}/service-requests/{rid}/start", headers=H(child), json={}).json()["status"] == "IN_PROGRESS"
    done = client.post(f"{base}/service-requests/{rid}/complete", headers=H(child), json={"note": "Washer replaced"}).json()
    assert done["status"] == "COMPLETED"

    # Parent sees a prompt to confirm
    story = client.get(f"{base}/pulse", headers=H(parent)).json()["story"]
    assert any(i["kind"] == "HOME" and "please confirm" in i["text"] for i in story)

    # The other child neither asked nor is a parent, so cannot confirm on Kamala's behalf
    assert client.post(f"{base}/service-requests/{rid}/confirm", headers=H(fam["other"]), json={}).status_code == 403
    confirmed = client.post(f"{base}/service-requests/{rid}/confirm", headers=H(parent), json={"note": "Works now"}).json()
    assert confirmed["status"] == "CONFIRMED" and confirmed["confirmed_at"]
    assert [h["status"] for h in confirmed["history"]] == ["PENDING", "ASSIGNED", "IN_PROGRESS", "COMPLETED", "CONFIRMED"]
    assert client.post(f"{base}/service-requests/{rid}/cancel", headers=H(parent), json={}).status_code == 409

    cancel_me = client.post(f"{base}/service-requests", headers=H(parent), json={"service_type": "GROCERY"}).json()
    assert client.post(f"{base}/service-requests/{cancel_me['id']}/cancel", headers=H(parent), json={}).json()["status"] == "CANCELLED"


# ─── Medication intelligence ─────────────────────────────────────

def test_medication_slot_logging_edit_audit_and_adherence(client, fam):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    med = client.post(
        f"{base}/medications",
        headers=H(child),
        json={"name": "Telmisartan 40mg", "dosage": "1 tablet", "schedule": "Morning", "reminder_times": "07:00,20:00", "stock": 12},
    ).json()
    bad = client.post(f"{base}/medications", headers=H(child), json={"name": "Bad", "dosage": "1", "schedule": "x", "reminder_times": "25:99"})
    assert bad.status_code == 422

    slots = [s for s in client.get(f"{base}/medications/schedule", headers=H(parent)).json() if s["medication_id"] == med["id"]]
    morning = next(s for s in slots if s["time_local"] == "07:00")
    first = client.post(f"{base}/medications/{med['id']}/log", headers=H(parent), json={"action": "TAKEN", "slot_time": morning["scheduled_time"]}).json()
    assert first["remaining_stock"] == 11 and not first["duplicate"]
    # A retry of the same tap is idempotent: stock is not decremented twice
    retry = client.post(f"{base}/medications/{med['id']}/log", headers=H(parent), json={"action": "TAKEN", "slot_time": morning["scheduled_time"]}).json()
    assert retry["duplicate"] and retry["remaining_stock"] == 11

    slots = [s for s in client.get(f"{base}/medications/schedule", headers=H(parent)).json() if s["medication_id"] == med["id"]]
    assert next(s for s in slots if s["time_local"] == "07:00")["status"] == "TAKEN"
    assert next(s for s in slots if s["time_local"] == "20:00")["status"] != "TAKEN"

    edited = client.patch(f"{base}/medications/{med['id']}", headers=H(child), json={"dosage": "2 tablets", "instructions": "After food"}).json()
    assert edited["dosage"] == "2 tablets"
    timeline = client.get(f"{base}/timeline", headers=H(child), params={"event_type": "MEDICATION"}).json()
    assert any(e["title"] == "Medication updated: Telmisartan 40mg" and "1 tablet \u2192 2 tablets" in e["description"] for e in timeline)
    stopped = client.patch(f"{base}/medications/{med['id']}", headers=H(child), json={"is_active": False}).json()
    assert stopped["is_active"] is False

    adherence = client.get(f"{base}/medications/adherence", headers=H(child), params={"days": 7}).json()
    assert len(adherence["days"]) == 7 and adherence["taken"] >= 1


def test_late_dose_after_escalation_notifies_resolution(client, fam):
    import jobs

    base, parent, child = fam["base"], fam["parent"], fam["child"]
    med = client.post(
        f"{base}/medications", headers=H(child), json={"name": "Lateone 10mg", "dosage": "1", "schedule": "Morning", "reminder_times": "06:00"}
    ).json()
    db = SessionLocal()
    try:
        row = db.get(models.Medication, med["id"])
        row.created_at = utcnow() - datetime.timedelta(days=2)
        db.commit()
        due = _local_today_at(6, 0)
        jobs.send_medication_reminders(db, now=due - datetime.timedelta(minutes=5))
        assert jobs.escalate_missed_doses(db, now=due + datetime.timedelta(minutes=50))["alerted"] >= 1
    finally:
        db.close()
    client.post(f"{base}/medications/{med['id']}/log", headers=H(parent), json={"action": "TAKEN", "slot_time": due.isoformat() + "Z"})
    inbox = client.get(f"{base}/notifications", headers=H(child)).json()
    assert any(n["kind"] == "MISSED_DOSE_RESOLVED" and "Lateone" in n["title"] for n in inbox)


# ─── Appointments ────────────────────────────────────────────────

def test_appointment_journey_transport_completion_and_follow_up(client, fam):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    when = (utcnow() + datetime.timedelta(days=2)).isoformat() + "Z"
    appt = client.post(
        f"{base}/appointments",
        headers=H(child),
        json={"doctor_name": "Dr. Rao", "specialty": "Cardiology", "date": when, "location": "MIOT Hospital", "transport_required": True},
    ).json()
    assert appt["transport_required"]
    rides = [r for r in client.get(f"{base}/service-requests", headers=H(child)).json() if r["service_type"] == "TRANSPORT"]
    assert any(r["title"] == "Ride to Dr. Rao" for r in rides)
    # Editing transport again does not create a second ride
    client.patch(f"{base}/appointments/{appt['id']}", headers=H(child), json={"transport_required": True, "location": "MIOT, Manapakkam"})
    rides = [r for r in client.get(f"{base}/service-requests", headers=H(child)).json() if r["title"] == "Ride to Dr. Rao"]
    assert len(rides) == 1

    client.patch(f"{base}/appointments/{appt['id']}/status", headers=H(child), json={"status": "COMPLETED", "outcome_notes": "BP stable, continue meds"})
    assert client.patch(f"{base}/appointments/{appt['id']}", headers=H(child), json={"notes": "x"}).status_code == 409
    follow = client.post(
        f"{base}/appointments/{appt['id']}/follow-up", headers=H(child), json={"date": (utcnow() + datetime.timedelta(days=90)).isoformat() + "Z"}
    )
    assert follow.status_code == 201 and follow.json()["follow_up_of_id"] == appt["id"]
    past = client.post(f"{base}/appointments/{appt['id']}/follow-up", headers=H(child), json={"date": "2020-01-01T00:00:00Z"})
    assert past.status_code == 422


# ─── Pulse narrative & privacy ───────────────────────────────────

def test_pulse_story_is_personal_and_respects_privacy(client, fam):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    client.post(f"{base}/checkins", headers=H(parent), json={"mood": "GOOD", "note": "Temple visit done"})
    child_view = client.get(f"{base}/pulse", headers=H(child)).json()
    assert child_view["greeting"].endswith("Arjun") and child_view["parent_name"] == "Kamala"
    assert any(i["kind"] == "CHECK_IN" and "Kamala checked in" in i["text"] for i in child_view["story"])
    assert child_view["story"][-1]["kind"] == "ALL_CLEAR"

    parent_view = client.get(f"{base}/pulse", headers=H(parent)).json()
    assert parent_view["greeting"].endswith("Kamala ji")

    # Journey 10: the parent revokes medication sharing -> the child immediately loses it everywhere
    child_id = child["_user"]["user_id"]
    client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": child_id, "module": "MEDICATIONS", "can_view": False, "can_edit": False})
    assert client.get(f"{base}/medications", headers=H(child)).status_code == 403
    hidden = client.get(f"{base}/pulse", headers=H(child)).json()
    assert hidden["medication"] == "Private" and hidden["doses_today"] is None
    assert not any(i["kind"] in ("MEDICATION", "REFILL") for i in hidden["story"])
    ai = client.post(f"{base}/ai/chat", headers=H(child), json={"message": "What medicines does she take?"}).json()
    assert "Telmisartan" not in ai["response"]

    log = client.get(f"{base}/privacy/access-log", headers=H(parent)).json()
    assert any(r["action"] == "ACCESS_DENIED" for r in log) and any(r["action"] == "PERMISSION_UPDATED" for r in log)
    assert client.get(f"{base}/privacy/access-log", headers=H(child)).status_code == 403
    client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": child_id, "module": "MEDICATIONS", "can_view": True, "can_edit": True})
    assert client.get(f"{base}/medications", headers=H(child)).status_code == 200


# ─── AI confirmations & grounding ────────────────────────────────

def test_ai_actions_need_confirmation_by_the_same_person(client, fam):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    client.post(f"{base}/medications", headers=H(child), json={"name": "Ecosprin 75mg", "dosage": "1", "schedule": "Afternoon", "reminder_times": "13:00"})
    res = client.post(f"{base}/ai/chat", headers=H(parent), json={"message": "I took my ecosprin"}).json()
    [pending] = res["pending_actions"]
    assert "Ecosprin" in pending["summary"] and res["actions_taken"] == []

    # Another family member cannot confirm on the parent's behalf; outsiders cannot even see it
    assert client.post(f"{base}/ai/actions/{pending['id']}/confirm", headers=H(child)).status_code == 403
    outsider = _signup(client, "+915550000009", "Outsider", "CHILD")
    assert client.post(f"{base}/ai/actions/{pending['id']}/confirm", headers=H(outsider)).status_code == 403

    # Repeating the request reuses the same proposal instead of stacking duplicates
    again = client.post(f"{base}/ai/chat", headers=H(parent), json={"message": "I took my ecosprin"}).json()
    assert again["pending_actions"][0]["id"] == pending["id"]

    cancelled = client.post(f"{base}/ai/actions/{pending['id']}/cancel", headers=H(parent)).json()
    assert cancelled["status"] == "CANCELLED"
    assert client.post(f"{base}/ai/actions/{pending['id']}/confirm", headers=H(parent)).status_code == 409

    fresh = client.post(f"{base}/ai/chat", headers=H(parent), json={"message": "I took my ecosprin"}).json()["pending_actions"][0]
    db = SessionLocal()
    try:
        row = db.get(models.AIPendingAction, fresh["id"])
        row.expires_at = utcnow() - datetime.timedelta(seconds=1)
        db.commit()
    finally:
        db.close()
    assert client.post(f"{base}/ai/actions/{fresh['id']}/confirm", headers=H(parent)).status_code == 410


def test_ai_document_answers_cite_sources(client, fam):
    base, child = fam["base"], fam["child"]
    import seed

    pdf = seed._sample_prescription_pdf(
        ["MIOT Hospital - Discharge summary", "Patient: Kamala Iyer", "Pantoprazole 40mg before breakfast for 14 days", "Review with Dr. Rao"]
    )
    up = client.post(
        f"{base}/documents", headers=H(child), files={"file": ("discharge.pdf", pdf, "application/pdf")}, data={"title": "MIOT discharge summary", "doc_type": "DISCHARGE_SUMMARY"}
    )
    assert up.status_code == 201, up.text
    res = client.post(f"{base}/ai/chat", headers=H(child), json={"message": "What does the discharge report say about pantoprazole?"}).json()
    assert res["sources"] and res["sources"][0]["title"] == "MIOT discharge summary"
    assert "MIOT discharge summary" in res["response"]


# ─── Presence & messaging ────────────────────────────────────────

def test_send_presence_reaches_parent_and_is_idempotent(client, fam):
    base, parent, child = fam["base"], fam["parent"], fam["child"]
    body = {"content": "Thinking of you, Amma \u2764\ufe0f", "client_id": "presence-1"}
    first = client.post(f"{base}/presence", headers=H(child), json=body)
    assert first.status_code == 201 and first.json()["message_type"] == "PRESENCE"
    assert client.post(f"{base}/presence", headers=H(child), json=body).json()["id"] == first.json()["id"]
    msgs = [m for m in client.get(f"{base}/messages", headers=H(parent)).json() if m["message_type"] == "PRESENCE"]
    assert len(msgs) == 1
    inbox = client.get(f"{base}/notifications", headers=H(parent)).json()
    assert any(n["kind"] == "PRESENCE" and n["title"] == "Arjun is thinking of you" for n in inbox)
    story = client.get(f"{base}/pulse", headers=H(parent)).json()["story"]
    assert any(i["kind"] == "MESSAGE" and "thinking of you" in i["text"] for i in story)
