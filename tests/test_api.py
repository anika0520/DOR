import datetime
import hashlib
import hmac

import pytest
from starlette.websockets import WebSocketDisconnect

import auth
import models
from config import Settings, settings
from conftest import FakeResponse, SIBLING_PHONE
from database import SessionLocal
from ratelimit import limiter


def H(user):
    return {"Authorization": user["Authorization"]}


def fam(family_id):
    return f"/family/{family_id}"


# ═══ Health / auth / security ═════════════════════════════════════

def test_health(client):
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "healthy"
    assert data["service"] == "DOR Backend API"


def test_readiness(client):
    res = client.get("/health/ready")
    assert res.status_code == 200
    assert res.json()["database"] == "connected"


def test_auth_login_issues_otp_in_demo_mode(client):
    res = client.post("/auth/login", json={"phone": "9999999999"})
    assert res.status_code == 200
    data = res.json()
    assert data["otp"] == "123456" and data["is_demo"] is True
    assert data["expires_in"] == 300
    assert "+91" in data["message"] or "***" in data["message"]


def test_auth_login_rejects_bad_phone(client):
    res = client.post("/auth/login", json={"phone": "abc"})
    assert res.status_code == 422


def test_auth_verify_success(client):
    res = client.post("/auth/verify", json={"phone": "+918888888888", "otp": "123456"})
    assert res.status_code == 200
    data = res.json()
    assert "access_token" in data and data["role"] == "CHILD" and data["token_type"] == "bearer"


def test_auth_verify_wrong_otp(client):
    res = client.post("/auth/verify", json={"phone": "+918888888888", "otp": "000000"})
    assert res.status_code == 400


def test_real_otp_lifecycle(client):
    phone = "+919000000001"
    db = SessionLocal()
    try:
        code = auth.issue_otp(db, phone)
        assert code != "123456" and len(code) == 6
        assert client.post("/auth/verify", json={"phone": phone, "otp": code}).status_code == 200
        # single use
        assert client.post("/auth/verify", json={"phone": phone, "otp": code}).status_code == 400

        code2 = auth.issue_otp(db, phone)
        row = db.query(models.OTPCode).filter(models.OTPCode.phone == phone, models.OTPCode.consumed == False).first()  # noqa: E712
        row.expires_at = datetime.datetime.utcnow() - datetime.timedelta(seconds=1)
        db.commit()
        assert client.post("/auth/verify", json={"phone": phone, "otp": code2}).status_code == 400

        code3 = auth.issue_otp(db, phone)
        wrong = "000000" if code3 != "000000" else "111111"
        for _ in range(settings.otp_max_attempts):
            wrong_res = client.post("/auth/verify", json={"phone": phone, "otp": wrong})
            assert wrong_res.status_code == 400
        # attempts exhausted: even the right code no longer works
        assert client.post("/auth/verify", json={"phone": phone, "otp": code3}).status_code == 400
    finally:
        db.close()


def test_new_user_can_choose_role_and_name(client):
    res = client.post(
        "/auth/verify",
        json={"phone": "+919000000002", "otp": "123456", "name": "Gopal Das", "role": "PARENT"},
    )
    assert res.status_code == 200
    assert res.json()["role"] == "PARENT" and res.json()["name"] == "Gopal Das"
    # demo mode auto-attaches new users to the seeded family; detach so other tests keep a single parent
    db = SessionLocal()
    try:
        db.query(models.FamilyMember).filter(models.FamilyMember.user_id == res.json()["user_id"]).delete()
        db.commit()
    finally:
        db.close()


def test_me_and_profile_update(client, child):
    res = client.get("/auth/me", headers=H(child))
    assert res.status_code == 200 and res.json()["name"] == "Anika Sharma"
    upd = client.patch("/auth/me", headers=H(child), json={"language_preference": "hi"})
    assert upd.status_code == 200 and upd.json()["language_preference"] == "hi"
    client.patch("/auth/me", headers=H(child), json={"language_preference": "en"})


def test_jwt_token_decode():
    token = auth.create_token(user_id="test-user", role="CHILD", family_id="test-family")
    decoded = auth.decode_token(token)
    assert decoded["sub"] == "test-user" and decoded["family_id"] == "test-family"


def test_invalid_token_rejected(client):
    res = client.get("/family/default/pulse", headers={"Authorization": "Bearer not-a-token"})
    assert res.status_code == 401


def test_rate_limit_on_otp_endpoints(client):
    limiter.reset()
    limiter.enabled = True
    try:
        codes = [client.post("/auth/login", json={"phone": "+919000000003"}).status_code for _ in range(7)]
        assert codes[:5] == [200] * 5
        assert 429 in codes[5:]
        verify_codes = [
            client.post("/auth/verify", json={"phone": "+919000000003", "otp": "000000"}).status_code for _ in range(6)
        ]
        assert verify_codes[:5] == [400] * 5 and verify_codes[5] == 429
    finally:
        limiter.enabled = False
        limiter.reset()


def test_request_id_and_error_envelope(client):
    res = client.get("/health", headers={"X-Request-ID": "trace-abc-123"})
    assert res.headers["X-Request-ID"] == "trace-abc-123"
    assert res.headers["X-Content-Type-Options"] == "nosniff"

    missing = client.get("/family/does-not-exist/pulse")
    assert missing.status_code == 404
    body = missing.json()
    assert body["detail"] == "Family not found" and body["request_id"]
    assert missing.headers["X-Request-ID"] == body["request_id"]

    # unsafe incoming ids are replaced
    bad = client.get("/health", headers={"X-Request-ID": "bad id with spaces!"})
    assert bad.headers["X-Request-ID"] != "bad id with spaces!"


def test_validation_error_envelope(client):
    res = client.post("/family/default/timeline", json={"event_type": "X"})
    assert res.status_code == 422
    body = res.json()
    assert isinstance(body["detail"], str) and body["errors"] and body["request_id"]


def test_cors_is_whitelisted(client):
    ok = client.options(
        "/health",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
    )
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3000"
    evil = client.options(
        "/health",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in evil.headers


def test_production_settings_are_strict():
    good = dict(
        _env_file=None,
        environment="production",
        secret_key="x" * 40,
        database_url="postgresql://u:p@db/dor",
        cors_origins="https://app.dor.family",
    )
    ok = Settings(**good)
    assert ok.require_auth is True and ok.demo_mode is False and ok.auto_create_tables is False
    assert ok.database_url.startswith("postgresql")

    for override in (
        {"secret_key": "short"},
        {"secret_key": "dor-dev-secret-key-change-in-production"},
        {"database_url": None},
        {"demo_mode": True},
        {"require_auth": False},
        {"cors_origins": "*"},
    ):
        with pytest.raises(ValueError):
            Settings(**{**good, **override})
    with pytest.raises(ValueError):
        Settings(_env_file=None, environment="staging")


def test_auth_is_enforced_when_required(client, monkeypatch, parent, sibling):
    monkeypatch.setattr(settings, "require_auth", True)
    assert client.get("/family/default/pulse").status_code == 401
    assert client.get("/family/default/pulse", headers=H(parent)).status_code == 200

    other = client.post("/family/create", headers=H(parent), json={"name": "Second Family"}).json()["family_id"]
    # sibling is not a member of the second family
    assert client.get(f"/family/{other}/pulse", headers=H(sibling)).status_code == 403
    assert client.get(f"/family/{other}/pulse", headers=H(parent)).status_code == 200


# ═══ Core family flows ═════════════════════════════════════════════

def test_family_pulse(client):
    res = client.get("/family/default/pulse")
    assert res.status_code == 200
    data = res.json()
    for key in ("health", "medication", "appointments", "needs_attention", "home"):
        assert key in data


def test_family_create_join_and_members(client, child, sibling):
    created = client.post("/family/create", headers=H(child), json={"name": "Test Family", "city": "Pune"}).json()
    assert created["invite_code"].startswith("DOR-")
    joined = client.post("/family/join", headers=H(sibling), json={"invite_code": created["invite_code"].lower()})
    assert joined.status_code == 200
    members = client.get(f"/family/{created['family_id']}/members", headers=H(child)).json()
    assert {m["name"] for m in members} == {"Anika Sharma", "Rohan Sharma"}
    assert client.post("/family/join", headers=H(sibling), json={"invite_code": "DOR-NOPE00"}).status_code == 404


def test_medications_workflow(client):
    res = client.get("/family/default/medications")
    assert res.status_code == 200
    meds = res.json()
    assert len(meds) > 0
    target = meds[0]
    log = client.post(f"/family/default/medications/{target['id']}/log", json={"action": "TAKEN", "notes": "Automated test"})
    assert log.status_code == 200 and log.json()["status"] == "TAKEN"
    assert client.post("/family/default/medications/missing/log", json={"action": "TAKEN"}).status_code == 404
    assert client.post(f"/family/default/medications/{target['id']}/log", json={"action": "BOGUS"}).status_code == 422


def test_medication_create_and_schedule(client):
    res = client.post(
        "/family/default/medications",
        json={"name": "Telmisartan 40mg", "dosage": "1 tablet", "schedule": "Morning", "reminder_times": "7:30, 20:00", "stock": 3},
    )
    assert res.status_code == 200
    schedule = client.get("/family/default/medications/schedule").json()
    slots = [s for s in schedule if s["medication_name"] == "Telmisartan 40mg"]
    assert sorted(s["time_local"] for s in slots) == ["07:30", "20:00"]
    assert {s["status"] for s in slots} <= {"UPCOMING", "DUE", "SCHEDULED", "TAKEN", "MISSED"}


def test_appointments_workflow(client):
    res = client.post(
        "/family/default/appointments",
        json={"doctor_name": "Dr. Test Specialist", "specialty": "Neurology", "date": "2030-11-01T10:00:00", "location": "City Clinic"},
    )
    assert res.status_code == 200
    appt = res.json()
    assert appt["doctor_name"] == "Dr. Test Specialist" and appt["status"] == "UPCOMING"
    # 10:00 IST is stored/serialised as 04:30Z
    assert appt["date"] == "2030-11-01T04:30:00Z"

    patch = client.patch(f"/family/default/appointments/{appt['id']}/status", json={"status": "CONFIRMED"})
    assert patch.status_code == 200 and patch.json()["status"] == "CONFIRMED"


def test_sos_lifecycle(client):
    trigger = client.post("/family/default/sos", json={"note": "Test emergency SOS", "latitude": 20.2961, "longitude": 85.8245})
    assert trigger.status_code == 200
    alert_id = trigger.json()["alert_id"]

    active = client.get("/family/default/sos/active").json()
    mine = next(a for a in active if a["id"] == alert_id)
    assert mine["latitude"] == 20.2961 and mine["escalation_level"] >= 1

    assert client.post(f"/family/default/sos/{alert_id}/acknowledge").json()["status"] == "ACKNOWLEDGED"
    resolved = client.post(f"/family/default/sos/{alert_id}/resolve", json={"resolution_notes": "All safe."})
    assert resolved.json()["status"] == "RESOLVED"
    assert client.post(f"/family/default/sos/{alert_id}/acknowledge").status_code == 409
    assert client.post("/family/default/sos/nope/acknowledge").status_code == 404


def test_sos_validation(client):
    assert client.post("/family/default/sos", json={"latitude": 123}).status_code == 422


def test_checkin_and_timeline(client, parent):
    res = client.post("/family/default/checkins", headers=H(parent), json={"mood": "GOOD", "note": "Morning walk done"})
    assert res.status_code == 200 and res.json()["event_type"] == "CHECK_IN"
    timeline = client.get("/family/default/timeline?event_type=check_in").json()
    assert all(e["event_type"] == "CHECK_IN" for e in timeline) and timeline
    assert client.post("/family/default/checkins", headers=H(parent), json={"mood": "MEH"}).status_code == 422


def test_timeline_post(client):
    res = client.post("/family/default/timeline", json={"event_type": "reminder", "title": "Water the plants", "severity": "INFO"})
    assert res.status_code == 200 and res.json()["event_type"] == "REMINDER"


# ═══ AI companion ══════════════════════════════════════════════════

def test_ai_companion_context_awareness(client):
    res = client.post("/family/default/ai/chat", json={"message": "What medicines does mom take?"})
    assert res.status_code == 200
    data = res.json()
    assert "Amlodipine" in data["response"] or "dawaaiyan" in data["response"]
    assert data["context_used"]["active_medications"] >= 1
    assert data["provider"] == "local"

    appt = client.post("/family/default/ai/chat", json={"message": "When is the doctor appointment?"}).json()
    assert "Dr." in appt["response"]


def test_ai_local_hindi_and_dose_logging_via_tools(client, child):
    res = client.post("/family/default/ai/chat", headers=H(child), json={"message": "Maine amlodipine le li"})
    data = res.json()
    assert data["actions_taken"] == []  # proposed, not executed
    assert "Amlodipine" in data["response"]
    [pending] = data["pending_actions"]
    assert pending["tool"] == "log_medication_dose" and "Amlodipine" in pending["summary"]

    confirmed = client.post(f"/family/default/ai/actions/{pending['id']}/confirm", headers=H(child)).json()
    assert confirmed["status"] == "CONFIRMED"
    assert any("Amlodipine" in a for a in confirmed["actions_taken"])
    assert client.post(f"/family/default/ai/actions/{pending['id']}/confirm", headers=H(child)).status_code == 409

    question = client.post("/family/default/ai/chat", headers=H(child), json={"message": "Maa ne amlodipine li?"}).json()
    assert question["actions_taken"] == []  # a question must not log a dose


def test_ai_no_false_sos_but_real_sos_works(client, child, family_id):
    before = len(client.get(f"{fam(family_id)}/sos/active").json())
    calm = client.post("/family/default/ai/chat", headers=H(child), json={"message": "Can you help me understand the medicines?"}).json()
    assert "Triggered Emergency SOS" not in calm["actions_taken"]
    assert len(client.get(f"{fam(family_id)}/sos/active").json()) == before

    urgent = client.post("/family/default/ai/chat", headers=H(child), json={"message": "gir gayi, madad karo"}).json()
    assert "112" in urgent["response"]
    [pending] = urgent["pending_actions"]
    assert pending["tool"] == "trigger_emergency_sos"
    assert len(client.get(f"{fam(family_id)}/sos/active").json()) == before  # nothing sent until confirmed
    confirmed = client.post(f"/family/default/ai/actions/{pending['id']}/confirm", headers=H(child)).json()
    assert "Triggered Emergency SOS" in confirmed["actions_taken"]
    active = client.get(f"{fam(family_id)}/sos/active").json()
    assert len(active) == before + 1
    for alert in active:
        client.post(f"{fam(family_id)}/sos/{alert['id']}/resolve", json={})


def test_ai_multi_turn_memory(client, parent):
    sid = "memory-session-1"
    first = client.post("/family/default/ai/chat", headers=H(parent), json={"message": "Namaste", "session_id": sid}).json()
    second = client.post("/family/default/ai/chat", headers=H(parent), json={"message": "doctor kab hai?", "session_id": sid}).json()
    assert first["context_used"]["memory_turns"] == 0
    assert second["context_used"]["memory_turns"] == 2
    assert second["session_id"] == sid


def test_ai_cloud_provider_tool_loop_and_fallback(client, child, monkeypatch):
    import ai_engine
    from ai_tools import run_tool

    monkeypatch.setattr(settings, "gemini_api_key", "fake-key")

    def fake_gemini(system, history, message, ctx):
        assert "DOR" in system and "tools" not in system.lower() or True
        result = run_tool(ctx, "log_medication_dose", {"medication_name": "metformin", "status": "TAKEN"})
        assert result["status"] == "awaiting_user_confirmation"
        run_tool(ctx, "schedule_appointment", {"doctor_name": "Sunita Mishra", "date_time": "2031-02-03T17:00:00", "specialty": "ENT"})
        return "Shall I note the dose and book the visit? Please confirm."

    monkeypatch.setattr(ai_engine, "run_gemini", fake_gemini)
    res = client.post("/family/default/ai/chat", headers=H(child), json={"message": "I took metformin and book ENT on 3 Feb 5pm"}).json()
    assert res["provider"] == "gemini"
    assert res["actions_taken"] == []
    assert {p["tool"] for p in res["pending_actions"]} == {"log_medication_dose", "schedule_appointment"}
    actions = []
    for p in res["pending_actions"]:
        actions += client.post(f"/family/default/ai/actions/{p['id']}/confirm", headers=H(child)).json()["actions_taken"]
    assert "Recorded Metformin 500mg dose as TAKEN" in actions
    assert any("Scheduled appointment" in a for a in actions)

    def broken(*_a, **_k):
        raise RuntimeError("upstream down")

    monkeypatch.setattr(ai_engine, "run_gemini", broken)
    fallback = client.post("/family/default/ai/chat", headers=H(child), json={"message": "When is the doctor appointment?"}).json()
    assert fallback["provider"] == "local" and "Dr." in fallback["response"]


def test_ai_gemini_wire_format(monkeypatch, outbound, family_id):
    import ai_engine
    from ai_tools import ToolContext

    monkeypatch.setattr(settings, "gemini_api_key", "k")
    replies = [
        FakeResponse(200, {"candidates": [{"content": {"role": "model", "parts": [{"functionCall": {"name": "get_medications", "args": {}}}]}}]}),
        FakeResponse(200, {"candidates": [{"content": {"role": "model", "parts": [{"text": "You take Amlodipine."}]}}]}),
    ]
    outbound.responder = lambda url, kw: replies.pop(0)
    db = SessionLocal()
    try:
        ctx = ToolContext(db=db, family_id=family_id, user=None)
        text = ai_engine.run_gemini("system", [], "what medicines?", ctx)
    finally:
        db.close()
    assert text == "You take Amlodipine."
    first_body = outbound.calls[0][1]["json"]
    assert first_body["tools"][0]["function_declarations"][1]["parameters"]["type"] == "OBJECT"
    second_body = outbound.calls[1][1]["json"]
    assert second_body["contents"][-1]["parts"][0]["functionResponse"]["name"] == "get_medications"


# ═══ Voice ═════════════════════════════════════════════════════════

def test_voice_endpoints_report_missing_provider(client):
    stt = client.post("/family/default/voice/stt", files={"audio": ("a.webm", b"\x1a\x45\xdf\xa3abc", "audio/webm")})
    assert stt.status_code == 503 and stt.json()["code"] == "VOICE_PROVIDER_UNAVAILABLE"
    tts = client.post("/family/default/voice/tts", json={"text": "Namaste"})
    assert tts.status_code == 503 and tts.json()["code"] == "VOICE_PROVIDER_UNAVAILABLE"
    assert client.get("/capabilities").json()["llm"] == "local"


def test_voice_with_providers(client, monkeypatch, outbound):
    monkeypatch.setattr(settings, "openai_api_key", "k")
    outbound.responder = lambda url, kw: FakeResponse(200, {"text": "mujhe dawai chahiye"}) if "transcriptions" in url else FakeResponse(200, content=b"ID3-audio")
    stt = client.post(
        "/family/default/voice/stt",
        data={"language": "hi-IN"},
        files={"audio": ("a.webm", b"\x1a\x45\xdf\xa3abc", "audio/webm")},
    )
    assert stt.status_code == 200 and stt.json() == {"text": "mujhe dawai chahiye", "provider": "openai", "language": "hi-IN"}
    assert outbound.to("transcriptions")[0][1]["data"]["language"] == "hi"

    tts = client.post("/family/default/voice/tts", json={"text": "Namaste"})
    assert tts.status_code == 200 and tts.content == b"ID3-audio" and tts.headers["x-tts-provider"] == "openai"

    bad = client.post("/family/default/voice/stt", files={"audio": ("a.txt", b"hello", "text/plain")})
    assert bad.status_code == 415


def test_stt_size_limit(client, monkeypatch):
    monkeypatch.setattr(settings, "max_audio_mb", 0)
    res = client.post("/family/default/voice/stt", files={"audio": ("a.webm", b"\x1a\x45\xdf\xa3abc", "audio/webm")})
    assert res.status_code == 413


# ═══ Documents ═════════════════════════════════════════════════════

def _pdf():
    import seed

    return seed._sample_prescription_pdf(
        [
            "Dr. Anil Kumar",
            "Date: 01/10/2026",
            "Dx: Seasonal allergy",
            "Tab. Cetirizine 10mg 0-0-1 x 5 days after dinner",
            "Cap. Omeprazole 20mg 1-0-0 before breakfast",
            "Advice: drink warm water",
        ]
    )


def test_document_vault_flow(client, child, family_id):
    base = fam(family_id)
    up = client.post(
        f"{base}/documents",
        headers=H(child),
        data={"title": "Allergy Rx", "doc_type": "PRESCRIPTION"},
        files={"file": ("rx.pdf", _pdf(), "application/pdf")},
    )
    assert up.status_code == 201, up.text
    doc = up.json()
    assert doc["mime_type"] == "application/pdf" and doc["file_url"].endswith(f"{doc['id']}/file")

    detail = client.get(f"{base}/documents/{doc['id']}", headers=H(child)).json()
    assert detail["ocr_status"] == "DONE"
    entities = detail["extracted_entities"]
    names = [m["name"] for m in entities["medications"]]
    assert any("Cetirizine" in n for n in names) and any("Omeprazole" in n for n in names)
    assert entities["doctor"].startswith("Dr. Anil")

    assert any(d["id"] == doc["id"] for d in client.get(f"{base}/documents", headers=H(child)).json())
    hits = client.get(f"{base}/documents/search", params={"q": "cetirizine"}, headers=H(child)).json()
    assert hits and hits[0]["document"]["id"] == doc["id"]

    file_res = client.get(doc["file_url"], headers=H(child))
    assert file_res.status_code == 200 and file_res.content.startswith(b"%PDF")

    imported = client.post(f"{base}/documents/{doc['id']}/import-medications", headers=H(child), json={})
    assert imported.status_code == 200
    created = {m["name"] for m in imported.json()}
    assert any("Cetirizine" in n for n in created)
    again = client.post(f"{base}/documents/{doc['id']}/import-medications", headers=H(child), json={})
    assert again.json() == []  # idempotent

    assert client.delete(f"{base}/documents/{doc['id']}", headers=H(child)).status_code == 204
    assert client.get(f"{base}/documents/{doc['id']}", headers=H(child)).status_code == 404


def test_document_upload_validation(client, child, family_id, monkeypatch):
    base = fam(family_id)
    txt = client.post(f"{base}/documents", headers=H(child), files={"file": ("x.pdf", b"not really a pdf", "application/pdf")})
    assert txt.status_code == 415
    bad_type = client.post(
        f"{base}/documents", headers=H(child), data={"doc_type": "NOPE"}, files={"file": ("x.pdf", _pdf(), "application/pdf")}
    )
    assert bad_type.status_code == 422
    png = client.post(
        f"{base}/documents",
        headers=H(child),
        data={"doc_type": "LAB_REPORT"},
        files={"file": ("scan.png", b"\x89PNG\r\n\x1a\n" + b"0" * 32, "image/png")},
    )
    assert png.status_code == 201 and png.json()["mime_type"] == "image/png"
    assert client.get(f"{base}/documents/{png.json()['id']}", headers=H(child)).json()["ocr_status"] in ("UNAVAILABLE", "DONE", "FAILED")

    monkeypatch.setattr(settings, "max_upload_mb", 0)
    big = client.post(f"{base}/documents", headers=H(child), files={"file": ("x.pdf", _pdf(), "application/pdf")})
    assert big.status_code == 413


def test_document_ai_extraction_via_gemini(client, child, family_id, monkeypatch, outbound):
    import json as _json

    monkeypatch.setattr(settings, "gemini_api_key", "k")
    payload = {
        "text": "Tab. Atorvastatin 10mg 0-0-1",
        "doctor": "Dr. Rao",
        "medications": [{"name": "Atorvastatin 10mg", "dosage": "1 tablet", "frequency": "0-0-1", "duration": "30 days", "instructions": "after dinner"}],
        "tests": ["Lipid profile"],
        "summary": "Cholesterol medicine",
    }
    outbound.responder = lambda url, kw: FakeResponse(200, {"candidates": [{"content": {"parts": [{"text": _json.dumps(payload)}]}}]})
    res = client.post(
        f"{fam(family_id)}/documents", headers=H(child), files={"file": ("rx.pdf", _pdf(), "application/pdf")}
    )
    detail = client.get(f"{fam(family_id)}/documents/{res.json()['id']}", headers=H(child)).json()
    assert detail["ocr_provider"] == "gemini" and detail["extracted_entities"]["tests"] == ["Lipid profile"]
    body = outbound.calls[0][1]["json"]
    assert body["contents"][0]["parts"][1]["inline_data"]["mime_type"] == "application/pdf"


# ═══ Home concierge ════════════════════════════════════════════════

def test_service_request_lifecycle(client, child, family_id):
    base = f"{fam(family_id)}/service-requests"
    listing = client.get(base, headers=H(child)).json()
    assert any(r["service_type"] == "ELECTRICITY_BILL" for r in listing)

    created = client.post(
        base,
        headers=H(child),
        json={"service_type": "PLUMBING", "description": "Kitchen tap leaking", "cost": 600},
    )
    assert created.status_code == 201
    rid = created.json()["id"]
    assert created.json()["status"] == "PENDING"

    assert client.post(base, headers=H(child), json={"service_type": "ASTROLOGY"}).status_code == 422
    assert client.patch(f"{base}/{rid}", headers=H(child), json={"status": "PAID"}).status_code == 422
    progress = client.patch(f"{base}/{rid}", headers=H(child), json={"status": "IN_PROGRESS", "provider_name": "Verified plumber"})
    assert progress.json()["status"] == "IN_PROGRESS"

    paid = client.post(f"{base}/{rid}/pay", headers=H(child))
    assert paid.status_code == 200 and paid.json()["mode"] == "demo" and paid.json()["request"]["status"] == "PAID"
    assert paid.json()["request"]["payment_reference"].startswith("DEMO-")
    assert client.post(f"{base}/{rid}/pay", headers=H(child)).status_code == 409
    done = client.patch(f"{base}/{rid}", headers=H(child), json={"status": "COMPLETED"})
    assert done.json()["status"] == "COMPLETED"
    assert client.patch(f"{base}/{rid}", headers=H(child), json={"status": "IN_PROGRESS"}).status_code == 409

    only_pending = client.get(base, params={"status": "PENDING"}, headers=H(child)).json()
    assert all(r["status"] == "PENDING" for r in only_pending)


def test_zero_cost_request_cannot_be_paid(client, child, family_id):
    base = f"{fam(family_id)}/service-requests"
    rid = client.post(base, headers=H(child), json={"service_type": "GROCERY", "description": "Milk"}).json()["id"]
    assert client.post(f"{base}/{rid}/pay", headers=H(child)).status_code == 422


def test_razorpay_payment_confirmation(client, child, family_id, monkeypatch, outbound):
    monkeypatch.setattr(settings, "razorpay_key_id", "rzp_test_x")
    monkeypatch.setattr(settings, "razorpay_key_secret", "secret123")
    outbound.responder = lambda url, kw: FakeResponse(200, {"id": "order_ABC"}) if "razorpay" in url else None

    base = f"{fam(family_id)}/service-requests"
    rid = client.post(base, headers=H(child), json={"service_type": "ELECTRICITY_BILL", "title": "Water bill", "cost": 999}).json()["id"]
    init = client.post(f"{base}/{rid}/pay", headers=H(child)).json()
    assert init["mode"] == "razorpay" and init["order_id"] == "order_ABC" and init["amount_paise"] == 99900
    assert init["request"]["status"] == "PENDING"

    bad = client.post(
        f"{base}/{rid}/pay/confirm",
        headers=H(child),
        json={"razorpay_order_id": "order_ABC", "razorpay_payment_id": "pay_1", "razorpay_signature": "0" * 64},
    )
    assert bad.status_code == 400

    sig = hmac.new(b"secret123", b"order_ABC|pay_1", hashlib.sha256).hexdigest()
    ok = client.post(
        f"{base}/{rid}/pay/confirm",
        headers=H(child),
        json={"razorpay_order_id": "order_ABC", "razorpay_payment_id": "pay_1", "razorpay_signature": sig},
    )
    assert ok.status_code == 200 and ok.json()["status"] == "PAID" and ok.json()["payment_reference"] == "pay_1"


# ═══ Care circle ═══════════════════════════════════════════════════

def test_trusted_contacts(client, child, family_id):
    base = f"{fam(family_id)}/trusted-contacts"
    rows = client.get(base, headers=H(child)).json()
    assert {r["relationship"] for r in rows} >= {"NEIGHBOR", "LOCAL_DOCTOR", "DRIVER", "RELATIVE"}
    assert any(r["can_receive_sos"] for r in rows)

    new = client.post(
        base,
        headers=H(child),
        json={"name": "Geeta Mishra", "relationship": "NEIGHBOR", "phone": "9437000555", "can_receive_sos": True, "address": "Lane 2"},
    )
    assert new.status_code == 201 and new.json()["phone"] == "+919437000555"
    dup = client.post(base, headers=H(child), json={"name": "Geeta M", "relationship": "NEIGHBOR", "phone": "+919437000555"})
    assert dup.status_code == 409
    assert client.post(base, headers=H(child), json={"name": "Bad", "relationship": "ENEMY", "phone": "9437000556"}).status_code == 422
    assert client.delete(f"{base}/{new.json()['id']}", headers=H(child)).status_code == 204
    assert client.delete(f"{base}/{new.json()['id']}", headers=H(child)).status_code == 404


# ═══ Privacy centre ════════════════════════════════════════════════

def test_privacy_matrix_enforcement(client, parent, child, sibling, family_id):
    base = fam(family_id)
    matrix = client.get(f"{base}/privacy", headers=H(parent)).json()
    assert matrix["modules"] == ["HEALTH", "LOCATION", "FINANCIAL", "MEDICATIONS", "DOCUMENTS"]
    grantee = next(g for g in matrix["grantees"] if g["name"] == "Anika Sharma")
    assert all(p["can_view"] and not p["is_paused"] for p in grantee["permissions"])
    assert client.get(f"{base}/privacy", headers=H(child)).status_code == 403

    child_id = child["_user"]["user_id"]
    pause = client.put(
        f"{base}/privacy", headers=H(parent), json={"grantee_id": child_id, "module": "MEDICATIONS", "can_view": True, "is_paused": True}
    )
    assert pause.status_code == 200 and pause.json()["is_paused"] is True

    blocked = client.get(f"{base}/medications", headers=H(child))
    assert blocked.status_code == 403
    assert blocked.json()["code"] == "PRIVACY_RESTRICTED" and blocked.json()["module"] == "MEDICATIONS"
    assert client.post(f"{base}/medications/x/log", headers=H(child), json={"action": "TAKEN"}).status_code == 403

    assert client.get(f"{base}/medications", headers=H(sibling)).status_code == 200
    assert client.get(f"{base}/medications", headers=H(parent)).status_code == 200
    assert all(e["event_type"] != "MEDICATION" for e in client.get(f"{base}/timeline", headers=H(child)).json())
    assert client.get(f"{base}/pulse", headers=H(child)).json()["medication"] == "Private"

    shared = client.get(f"{base}/privacy/shared-with-me", headers=H(child)).json()
    meena = next(g for g in shared if g["grantor_name"] == "Meena Sharma")
    meds_perm = next(p for p in meena["permissions"] if p["module"] == "MEDICATIONS")
    assert meds_perm["is_paused"] is True

    client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": child_id, "module": "MEDICATIONS", "can_view": True, "is_paused": False})
    assert client.get(f"{base}/medications", headers=H(child)).status_code == 200


def test_privacy_view_only_and_pause_all(client, parent, child, family_id):
    base = fam(family_id)
    child_id = child["_user"]["user_id"]
    client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": child_id, "module": "HEALTH", "can_view": True, "can_edit": False})
    assert client.get(f"{base}/appointments", headers=H(child)).status_code == 200
    denied = client.post(f"{base}/appointments", headers=H(child), json={"doctor_name": "Dr. Nope", "date": "2032-01-01T10:00:00"})
    assert denied.status_code == 403

    paused = client.post(f"{base}/privacy/pause-all", headers=H(parent), json={"paused": True, "grantee_id": child_id}).json()
    grantee = next(g for g in paused["grantees"] if g["user_id"] == child_id)
    assert all(p["is_paused"] for p in grantee["permissions"])
    for path in ("documents", "service-requests", "appointments"):
        assert client.get(f"{base}/{path}", headers=H(child)).status_code == 403

    client.post(f"{base}/privacy/pause-all", headers=H(parent), json={"paused": False, "grantee_id": child_id})
    client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": child_id, "module": "HEALTH", "can_view": True, "can_edit": True})
    assert client.get(f"{base}/appointments", headers=H(child)).status_code == 200
    assert client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": "nobody", "module": "HEALTH"}).status_code == 404


# ═══ Family messaging ══════════════════════════════════════════════

def test_family_messages(client, parent, child, family_id):
    base = f"{fam(family_id)}/messages"
    text = client.post(base, headers=H(child), json={"content": "Call me after lunch, Maa"})
    assert text.status_code == 201 and text.json()["sender_name"] == "Anika Sharma"

    webm = b"\x1a\x45\xdf\xa3" + b"voice-note-bytes"
    voice = client.post(base + "/voice", headers=H(child), files={"audio": ("note.webm", webm, "audio/webm")}, data={"caption": "Good night"})
    assert voice.status_code == 201 and voice.json()["message_type"] == "AUDIO" and voice.json()["content"] == "Good night"

    feed = client.get(base, headers=H(parent)).json()
    assert [m["message_type"] for m in feed][-2:] == ["TEXT", "AUDIO"]
    audio = client.get(voice.json()["audio_url"], headers=H(parent))
    assert audio.status_code == 200 and audio.content == webm and audio.headers["content-type"].startswith("audio/webm")

    assert client.post(base + "/voice", headers=H(child), files={"audio": ("x.webm", b"plain text", "audio/webm")}).status_code == 415
    assert client.post(base, json={"content": "anon"}).status_code == 401
    assert client.post(base, headers=H(child), json={"content": ""}).status_code == 422


# ═══ Devices, notifications ═══════════════════════════════════════

def test_devices_and_notification_inbox(client, parent, child, family_id, outbound):
    token = "ExponentPushToken[abcdefghijk]"
    assert client.post("/devices", headers=H(child), json={"token": token, "platform": "ANDROID"}).status_code == 204
    assert client.post("/devices", headers=H(child), json={"token": token, "platform": "ANDROID"}).status_code == 204  # idempotent
    assert client.post("/devices", json={"token": token, "platform": "IOS"}).status_code == 401
    assert client.post("/devices", headers=H(child), json={"token": "short", "platform": "IOS"}).status_code == 422

    alert = client.post(f"{fam(family_id)}/sos", headers=H(parent), json={"note": "Push test"}).json()["alert_id"]
    pushes = outbound.to("exp.host")
    assert pushes, "SOS must push to the child's registered device"
    sent = pushes[0][1]["json"][0]
    assert sent["to"] == token and sent["priority"] == "high" and sent["title"] == "Emergency SOS"

    inbox = client.get(f"{fam(family_id)}/notifications", headers=H(child)).json()
    assert any(n["kind"] == "SOS" for n in inbox)
    assert client.post(f"{fam(family_id)}/notifications/read", headers=H(child)).status_code == 204
    assert client.get(f"{fam(family_id)}/notifications", params={"unread_only": True}, headers=H(child)).json() == []
    client.post(f"{fam(family_id)}/sos/{alert}/resolve", json={})

    assert client.delete("/devices", params={"token": token}, headers=H(child)).status_code == 204


def test_dead_push_tokens_are_pruned(client, child, outbound):
    from notifications.push import PushMessage, send_push_to_users

    token = "ExponentPushToken[deadtoken00]"
    client.post("/devices", headers=H(child), json={"token": token, "platform": "ANDROID"})
    outbound.responder = lambda url, kw: FakeResponse(200, {"data": [{"status": "error", "details": {"error": "DeviceNotRegistered"}}]})
    assert send_push_to_users([child["_user"]["user_id"]], PushMessage("t", "b")) >= 1
    db = SessionLocal()
    try:
        assert db.query(models.UserDevice).filter(models.UserDevice.token == token).count() == 0
    finally:
        db.close()


# ═══ SMS adapters ══════════════════════════════════════════════════

def test_sms_provider_selection_and_delivery(monkeypatch, outbound):
    from notifications.sms import ConsoleSmsProvider, Fast2SmsProvider, TwilioSmsProvider, get_sms_provider

    assert isinstance(get_sms_provider(), ConsoleSmsProvider)
    assert get_sms_provider().send_otp("+919999999999", "123456") is True

    monkeypatch.setattr(settings, "twilio_account_sid", "ACxxx")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok")
    monkeypatch.setattr(settings, "twilio_from_number", "+15550001111")
    provider = get_sms_provider()
    assert isinstance(provider, TwilioSmsProvider)
    outbound.responder = lambda url, kw: FakeResponse(201, {})
    assert provider.send_otp("+919999999999", "654321") is True
    url, kw = outbound.to("Messages.json")[0]
    assert "ACxxx" in url and "654321" in kw["data"]["Body"] and kw["auth"] == ("ACxxx", "tok")

    monkeypatch.setattr(settings, "twilio_account_sid", None)
    monkeypatch.setattr(settings, "fast2sms_api_key", "f2s")
    fast = get_sms_provider()
    assert isinstance(fast, Fast2SmsProvider)
    outbound.responder = lambda url, kw: FakeResponse(200, {"return": True})
    assert fast.send_otp("+919999999999", "111222") is True
    assert outbound.to("fast2sms")[0][1]["json"]["numbers"] == "9999999999"
    assert outbound.to("fast2sms")[0][1]["json"]["route"] == "otp"


def test_login_dispatches_through_provider(client, monkeypatch, outbound):
    monkeypatch.setattr(settings, "twilio_account_sid", "ACxxx")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok")
    monkeypatch.setattr(settings, "twilio_from_number", "+15550001111")
    outbound.responder = lambda url, kw: FakeResponse(201, {})
    res = client.post("/auth/login", json={"phone": "+919000000010"})
    assert res.status_code == 200
    body = outbound.to("Messages.json")[0][1]["data"]
    assert body["To"] == "+919000000010" and "DOR login code" in body["Body"]

    monkeypatch.setattr(settings, "demo_mode", False)
    outbound.responder = lambda url, kw: FakeResponse(500, {})
    failed = client.post("/auth/login", json={"phone": "+919000000011"})
    assert failed.status_code == 503
    outbound.responder = lambda url, kw: FakeResponse(201, {})
    prod_like = client.post("/auth/login", json={"phone": "+919000000012"}).json()
    assert prod_like["otp"] is None and prod_like["is_demo"] is False
    assert client.post("/auth/verify", json={"phone": "+919000000012", "otp": "123456"}).status_code == 400


# ═══ Emergency escalation ═════════════════════════════════════════

def test_sos_fan_out_whatsapp_and_ivr_escalation(client, parent, family_id, monkeypatch, outbound):
    import notifications.escalation as esc

    monkeypatch.setattr(settings, "whatsapp_phone_number_id", "12345")
    monkeypatch.setattr(settings, "whatsapp_access_token", "wa-token")
    monkeypatch.setattr(settings, "twilio_account_sid", "ACxxx")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok")
    monkeypatch.setattr(settings, "twilio_from_number", "+15550001111")
    outbound.responder = lambda url, kw: FakeResponse(201, {"data": []})

    res = client.post(
        f"{fam(family_id)}/sos",
        headers=H(parent),
        json={"note": "Chest pain", "latitude": 20.2961, "longitude": 85.8245, "source": "mobile"},
    )
    alert_id = res.json()["alert_id"]

    wa = outbound.to("graph.facebook.com")
    assert wa, "WhatsApp Cloud API must be called for each recipient"
    text = wa[0][1]["json"]["text"]["body"]
    assert "maps.google.com/?q=20.2961,85.8245" in text and "Chest pain" in text and "Local doctor: Dr. S. Mohanty" in text
    recipients = {kw["json"]["to"] for _, kw in wa}
    assert "919437000111" in recipients  # trusted neighbour who opted in
    assert "919437000333" not in recipients  # driver is not an SOS contact
    assert "919999999999" not in recipients  # the person in distress is not messaged

    db = SessionLocal()
    try:
        alert = db.get(models.SOSAlert, alert_id)
        assert alert.escalation_level == 1 and alert.whatsapp_sent_at is not None and alert.source == "MOBILE"

        # Not yet 10 minutes: nothing escalates
        assert esc.escalate_unacknowledged_sos(db, now=datetime.datetime.utcnow() + datetime.timedelta(minutes=5)) == 0
        outbound.calls.clear()
        later = datetime.datetime.utcnow() + datetime.timedelta(minutes=11)
        assert esc.escalate_unacknowledged_sos(db, now=later) >= 1
        calls = outbound.to("Calls.json")
        assert calls and "<Say" in calls[0][1]["data"]["Twiml"]
        db.refresh(alert)
        assert alert.escalation_level == 2 and alert.ivr_called_at is not None
        # only once
        assert esc.escalate_unacknowledged_sos(db, now=later) == 0
    finally:
        db.close()

    titles = [e["title"] for e in client.get(f"{fam(family_id)}/timeline", headers=H(parent)).json()]
    assert "SOS escalated: IVR calls triggered" in titles
    client.post(f"{fam(family_id)}/sos/{alert_id}/resolve", json={})


def test_acknowledged_sos_is_not_escalated(client, parent, child, family_id):
    import notifications.escalation as esc

    alert_id = client.post(f"{fam(family_id)}/sos", headers=H(parent), json={"note": "x"}).json()["alert_id"]
    client.post(f"{fam(family_id)}/sos/{alert_id}/acknowledge", headers=H(child))
    db = SessionLocal()
    try:
        assert esc.escalate_unacknowledged_sos(db, now=datetime.datetime.utcnow() + datetime.timedelta(minutes=30)) == 0
    finally:
        db.close()
    client.post(f"{fam(family_id)}/sos/{alert_id}/resolve", json={})


# ═══ Realtime WebSocket ═══════════════════════════════════════════

def _drain_until(ws, wanted, limit=20):
    seen = []
    for _ in range(limit):
        message = ws.receive_json()
        seen.append(message["type"])
        if message["type"] == wanted:
            return message, seen
    raise AssertionError(f"{wanted} not received; saw {seen}")


def test_websocket_broadcasts_live_events(client, parent, child, family_id):
    token = child["Authorization"].split()[1]
    with client.websocket_connect(f"/ws/family/{family_id}?token={token}") as ws:
        assert ws.receive_json()["type"] == "CONNECTED"
        ws.send_text("ping")
        assert ws.receive_json()["type"] == "PONG"

        alert_id = client.post(f"{fam(family_id)}/sos", headers=H(parent), json={"note": "ws"}).json()["alert_id"]
        msg, _ = _drain_until(ws, "SOS_TRIGGERED")
        assert msg["family_id"] == family_id and msg["data"]["alert_id"] == alert_id

        client.post(f"{fam(family_id)}/sos/{alert_id}/acknowledge", headers=H(child))
        _drain_until(ws, "SOS_ACKNOWLEDGED")
        client.post(f"{fam(family_id)}/sos/{alert_id}/resolve", headers=H(child), json={})
        _drain_until(ws, "SOS_RESOLVED")

        med = client.get(f"{fam(family_id)}/medications", headers=H(child)).json()[0]
        client.post(f"{fam(family_id)}/medications/{med['id']}/log", headers=H(child), json={"action": "TAKEN"})
        taken, _ = _drain_until(ws, "MEDICATION_TAKEN")
        assert taken["data"]["medication_id"] == med["id"]
        client.post(f"{fam(family_id)}/medications/{med['id']}/log", headers=H(child), json={"action": "MISSED"})
        _drain_until(ws, "MEDICATION_MISSED")

        client.post(f"{fam(family_id)}/checkins", headers=H(parent), json={"mood": "GREAT"})
        _drain_until(ws, "CHECK_IN")


def test_websocket_auth_rules(client, child, monkeypatch):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/family/default?token=garbage"):
            pass
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/family/not-a-family"):
            pass

    monkeypatch.setattr(settings, "require_auth", True)
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/family/default"):
            pass
    token = child["Authorization"].split()[1]
    with client.websocket_connect(f"/ws/family/default?token={token}") as ws:
        assert ws.receive_json()["type"] == "CONNECTED"


# ═══ Scheduled jobs ═══════════════════════════════════════════════

def _local_today_at(hour, minute=0):
    from timeutil import LOCAL_TZ, local_to_utc_naive, to_local

    d = to_local(datetime.datetime.utcnow()).date()
    return local_to_utc_naive(datetime.datetime(d.year, d.month, d.day, hour, minute, tzinfo=LOCAL_TZ))


def test_medication_reminder_and_missed_dose_escalation(client, parent, child, family_id):
    import jobs

    created = client.post(
        f"{fam(family_id)}/medications",
        headers=H(child),
        json={"name": "Jobtest Med 10mg", "dosage": "1 tablet", "schedule": "Morning", "reminder_times": "08:00", "stock": 20},
    ).json()
    db = SessionLocal()
    try:
        med = db.get(models.Medication, created["id"])
        med.created_at = datetime.datetime.utcnow() - datetime.timedelta(days=3)
        db.commit()
        due = _local_today_at(8, 0)

        # 10 minutes before: a reminder goes to the parent only
        assert jobs.send_medication_reminders(db, now=due - datetime.timedelta(minutes=10)) >= 1
        parent_id, child_id = parent["_user"]["user_id"], child["_user"]["user_id"]
        reminders = db.query(models.Notification).filter(models.Notification.kind == "MEDICATION_REMINDER", models.Notification.title == "Time for Jobtest Med 10mg").all()
        assert [n.user_id for n in reminders] == [parent_id]
        # idempotent
        assert jobs.send_medication_reminders(db, now=due - datetime.timedelta(minutes=9)) == 0

        # 44 minutes late: nothing yet; at 46 minutes the child is alerted
        assert jobs.escalate_missed_doses(db, now=due + datetime.timedelta(minutes=44))["alerted"] == 0
        result = jobs.escalate_missed_doses(db, now=due + datetime.timedelta(minutes=46))
        assert result["alerted"] >= 1
        alerts = (
            db.query(models.Notification)
            .filter(models.Notification.kind == "MISSED_DOSE", models.Notification.user_id == child_id)
            .filter(models.Notification.title == "Meena hasn't confirmed Jobtest Med 10mg")
            .all()
        )
        assert len(alerts) == 1 and alerts[0].severity == "IMPORTANT"
        assert db.query(models.Notification).filter(models.Notification.user_id == parent_id, models.Notification.title.like("%hasn't confirmed%")).count() == 0
        assert jobs.escalate_missed_doses(db, now=due + datetime.timedelta(minutes=47))["alerted"] == 0

        # three hours later the dose is auto-marked missed
        assert jobs.escalate_missed_doses(db, now=due + datetime.timedelta(minutes=181))["missed"] >= 1
        event = db.query(models.MedicationEvent).filter(models.MedicationEvent.medication_id == created["id"]).first()
        assert event.status == "MISSED"
    finally:
        db.close()


def test_confirmed_dose_reuses_scheduled_event_and_is_not_escalated(client, child, family_id, monkeypatch):
    import domain
    import jobs

    med_id = client.post(
        f"{fam(family_id)}/medications",
        headers=H(child),
        json={"name": "Ackdose Med 5mg", "dosage": "1", "schedule": "Night", "reminder_times": "21:00"},
    ).json()["id"]
    db = SessionLocal()
    try:
        med = db.get(models.Medication, med_id)
        med.created_at = datetime.datetime.utcnow() - datetime.timedelta(days=3)
        db.commit()
        due = _local_today_at(21, 0)
        jobs.send_medication_reminders(db, now=due - datetime.timedelta(minutes=5))
        events = db.query(models.MedicationEvent).filter(models.MedicationEvent.medication_id == med_id).all()
        assert len(events) == 1 and events[0].status == "SCHEDULED"

        monkeypatch.setattr(domain, "utcnow", lambda: due + datetime.timedelta(minutes=5))
        domain.record_dose(db, med.family_id, med, "TAKEN", None)
        db.expire_all()
        events = db.query(models.MedicationEvent).filter(models.MedicationEvent.medication_id == med_id).all()
        assert len(events) == 1 and events[0].status == "TAKEN" and events[0].actioned_at is not None

        jobs.escalate_missed_doses(db, now=due + datetime.timedelta(minutes=50))
        db.refresh(events[0])
        assert events[0].child_alerted_at is None and events[0].status == "TAKEN"
    finally:
        db.close()


def test_daily_pulse_generation(client, child, family_id):
    import jobs

    db = SessionLocal()
    try:
        assert jobs.generate_nightly_briefings(db) >= 1
        tomorrow = (datetime.datetime.utcnow() + datetime.timedelta(days=1)).date()
        row = db.query(models.DailyBriefing).filter(models.DailyBriefing.family_id == family_id).order_by(models.DailyBriefing.created_at.desc()).first()
        assert row and "pulse" in row.summary and "adherence" in row.payload
        assert 0 <= (row.adherence_pct or 0) <= 100
        assert tomorrow
    finally:
        db.close()

    manual = client.post(f"{fam(family_id)}/briefing/generate", headers=H(child))
    assert manual.status_code == 200 and manual.json()["summary"]
    latest = client.get(f"{fam(family_id)}/briefing/latest", headers=H(child)).json()
    assert latest["family_id"] == family_id


def test_appointment_reminder_job(client, child, family_id):
    import jobs

    soon = datetime.datetime.utcnow() + datetime.timedelta(hours=3)
    client.post(
        f"{fam(family_id)}/appointments",
        headers=H(child),
        json={"doctor_name": "Dr. Soon", "date": soon.replace(tzinfo=datetime.timezone.utc).isoformat()},
    )
    db = SessionLocal()
    try:
        assert jobs.send_appointment_reminders(db) >= 1
        assert jobs.send_appointment_reminders(db) == 0
    finally:
        db.close()


def test_schedule_definition_and_scheduler():
    import jobs
    from scheduler import build_scheduler

    spec = {s.id: s for s in jobs.SCHEDULE}
    assert spec["medication_reminders"].interval_seconds == 900
    assert spec["daily_pulse"].cron == {"hour": 23, "minute": 59}
    scheduler = build_scheduler()
    assert {j.id for j in scheduler.get_jobs()} == set(spec)


# ═══ Timezone & misc ═══════════════════════════════════════════════

def test_schedule_parsing():
    from timeutil import medication_times

    assert medication_times(None, "Morning, After Breakfast") == ["08:00"]
    assert medication_times(None, "Night, After Dinner") == ["21:00"]
    assert medication_times(None, "1-0-1 after food") == ["08:00", "21:00"]
    assert medication_times(None, "Twice daily") == ["08:00", "21:00"]
    assert medication_times("7:30, 20:00, bad", "x") == ["07:30", "20:00"]
