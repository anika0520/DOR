"""Family Voice Alarm: consent, encrypted recordings, access control, settings, plans and deletion."""
import datetime
import io
import math
import os
import struct
import uuid
import wave

import pytest

import models
from config import settings
from conftest import FakeResponse
from database import SessionLocal

CONSENT = {"agreed": True, "statement_version": "2026-12"}


def H(user):
    return {"Authorization": user["Authorization"]}


def wav_bytes(seconds: float = 0.4, freq: int = 440) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        frames = b"".join(
            struct.pack("<h", int(8000 * math.sin(2 * math.pi * freq * i / 8000))) for i in range(int(8000 * seconds))
        )
        w.writeframes(frames)
    return buf.getvalue()


def upload(client, user, base, profile_id, data=None, kind="PHRASE", phrase_key="MEDICATION", transcript="Maa, it's time for your medicine. Please take it!"):
    form = {"kind": kind, "transcript": transcript}
    if phrase_key:
        form["phrase_key"] = phrase_key
    return client.post(
        f"{base}/voice/profiles/{profile_id}/clips",
        headers=H(user),
        files={"audio": ("phrase.wav", data if data is not None else wav_bytes(), "audio/wav")},
        data=form,
    )


@pytest.fixture(scope="module")
def base(family_id):
    return f"/family/{family_id}"


@pytest.fixture(scope="module")
def child_profile(client, child, base):
    res = client.post(
        f"{base}/voice/profiles",
        headers=H(child),
        json={"display_name": "Anika (daughter)", "relationship_label": "Daughter", "address_term": "Maa", "consent": CONSENT},
    )
    assert res.status_code == 201, res.text
    profile = res.json()
    yield profile
    client.delete(f"{base}/voice/profiles/{profile['id']}", headers=H(child))


@pytest.fixture(autouse=True)
def _reset_parent_settings(client, parent, base):
    yield
    client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={})


def test_capabilities_describe_consent_and_disable_synthesis_by_default(client, child, base):
    caps = client.get(f"{base}/voice/capabilities", headers=H(child)).json()
    assert caps["synthesis_available"] is False
    assert "turned off" in caps["synthesis_unavailable_reason"]
    assert caps["consent_version"] == "2026-12"
    assert {c["key"] for c in caps["categories"]} == {"MEDICATION", "APPOINTMENT", "FAMILY_REMINDER", "CHECK_IN"}


def test_profile_requires_explicit_current_consent(client, sibling, base):
    no = client.post(f"{base}/voice/profiles", headers=H(sibling), json={"display_name": "Rohan", "consent": {"agreed": False, "statement_version": "2026-12"}})
    assert no.status_code == 422
    stale = client.post(f"{base}/voice/profiles", headers=H(sibling), json={"display_name": "Rohan", "consent": {"agreed": True, "statement_version": "2020-01"}})
    assert stale.status_code == 409


def test_only_owner_may_upload_and_one_active_profile_each(client, parent, child, sibling, base, child_profile):
    pid = child_profile["id"]
    assert child_profile["is_mine"] is False or child_profile["owner_name"] == "Anika Sharma"
    dup = client.post(f"{base}/voice/profiles", headers=H(child), json={"display_name": "Anika again", "consent": CONSENT})
    assert dup.status_code == 409
    # A parent or a sibling can never upload audio into someone else's voice (no unconsented cloning).
    assert upload(client, parent, base, pid).status_code == 403
    assert upload(client, sibling, base, pid).status_code == 403
    assert upload(client, child, base, pid, data=b"not audio at all").status_code == 415
    assert upload(client, child, base, pid, phrase_key="BOGUS").status_code == 422


def test_recordings_are_encrypted_at_rest_and_access_restricted(client, parent, child, sibling, base, child_profile):
    pid = child_profile["id"]
    audio = wav_bytes()
    res = upload(client, child, base, pid, data=audio)
    assert res.status_code == 201, res.text
    clip = res.json()
    assert clip["mime_type"] == "audio/wav" and clip["audio_url"]

    db = SessionLocal()
    try:
        row = db.query(models.VoiceClip).filter(models.VoiceClip.id == clip["id"]).first()
        on_disk = open(row.storage_path, "rb").read()
    finally:
        db.close()
    assert b"RIFF" not in on_disk and b"WAVE" not in on_disk  # never plaintext on disk

    for who in (parent, child):
        got = client.get(clip["audio_url"], headers=H(who))
        assert got.status_code == 200 and got.content == audio
        assert got.headers["cache-control"] == "private, no-store"
    assert client.get(clip["audio_url"], headers=H(sibling)).status_code == 403

    listing = client.get(f"{base}/voice/profiles", headers=H(sibling)).json()
    mine = next(p for p in listing if p["id"] == pid)
    assert mine["can_listen"] is False and all(c["audio_url"] is None for c in mine["clips"])


def test_new_take_replaces_old_phrase_and_erases_file(client, child, base, child_profile):
    pid = child_profile["id"]
    first = upload(client, child, base, pid, phrase_key="APPOINTMENT").json()
    db = SessionLocal()
    old_path = db.query(models.VoiceClip).filter(models.VoiceClip.id == first["id"]).first().storage_path
    db.close()
    second = upload(client, child, base, pid, phrase_key="APPOINTMENT", data=wav_bytes(freq=520)).json()
    assert second["id"] != first["id"]
    assert not os.path.exists(old_path)
    profile = next(p for p in client.get(f"{base}/voice/profiles", headers=H(child)).json() if p["id"] == pid)
    assert [c["id"] for c in profile["clips"] if c["phrase_key"] == "APPOINTMENT"] == [second["id"]]


def test_oversized_recording_rejected(client, child, base, child_profile, monkeypatch):
    monkeypatch.setattr(settings, "max_voice_clip_mb", 0)
    assert upload(client, child, base, child_profile["id"]).status_code == 413


def test_alarm_settings_are_parent_only_and_validated(client, parent, child, base, child_profile):
    assert client.get(f"{base}/voice/alarm-settings", headers=H(child)).status_code == 403
    defaults = client.get(f"{base}/voice/alarm-settings", headers=H(parent)).json()
    assert defaults["enabled"] is True and defaults["snooze_minutes"] == 10
    assert defaults["category_enabled"]["MEDICATION"] is True and defaults["category_enabled"]["CHECK_IN"] is False

    bad_profile = client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"category_profiles": {"MEDICATION": "nope"}})
    assert bad_profile.status_code == 422
    bad_tone = client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"alarm_tone": "AIRHORN"})
    assert bad_tone.status_code == 422
    bad_cat = client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"category_enabled": {"SPAM": True}})
    assert bad_cat.status_code == 422

    saved = client.put(
        f"{base}/voice/alarm-settings",
        headers=H(parent),
        json={
            "category_profiles": {"MEDICATION": child_profile["id"]},
            "default_profile_id": child_profile["id"],
            "snooze_minutes": 15,
            "repeat_count": 3,
            "quiet_hours_enabled": True,
            "quiet_start": "22:30",
            "quiet_end": "06:30",
            "alarm_tone": "BELL",
        },
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["category_profiles"]["MEDICATION"] == child_profile["id"] and body["alarm_tone"] == "BELL"


def test_plan_uses_recorded_phrase_and_phone_voice_for_details(client, parent, child, base, child_profile):
    upload(client, child, base, child_profile["id"])  # make sure a MEDICATION phrase exists
    client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"category_profiles": {"MEDICATION": child_profile["id"]}})
    plan = client.get(f"{base}/voice/alarm-plan?hours=48", headers=H(parent)).json()
    meds = [i for i in plan["items"] if i["category"] == "MEDICATION"]
    assert meds, plan
    item = meds[0]
    assert item["due_at"].endswith("Z")
    assert item["speech"]["mode"] == "RECORDED"
    assert item["speech"]["phrase_clip_id"]
    assert item["speech"]["profile_name"] == "Anika (daughter)"
    assert item["body"].startswith("Maa, it's time for your")
    med_name = item["title"].replace("Time for ", "")
    assert med_name in item["speech"]["device_speech_text"]  # details are read by the phone voice
    assert item["completion"]["type"] == "MEDICATION_DOSE"
    keys = [i["key"] for i in plan["items"]]
    assert len(keys) == len(set(keys))  # stable, unique keys -> no duplicate alarms
    assert client.get(f"{base}/voice/alarm-plan", headers=H(child)).status_code == 403


def test_plan_times_are_absolute_utc_for_family_timezone(client, parent, base):
    plan = client.get(f"{base}/voice/alarm-plan?hours=48", headers=H(parent)).json()
    for item in plan["items"]:
        if item["category"] != "MEDICATION":
            continue
        local_hhmm = item["key"].rsplit("T", 1)[1]
        due = datetime.datetime.fromisoformat(item["due_at"].replace("Z", "+00:00"))
        ist = due.astimezone(datetime.timezone(datetime.timedelta(hours=5, minutes=30)))
        assert ist.strftime("%H:%M") == local_hhmm


def test_taken_dose_is_marked_done_in_plan(client, parent, base):
    plan = client.get(f"{base}/voice/alarm-plan?hours=24", headers=H(parent)).json()
    item = next(i for i in plan["items"] if i["category"] == "MEDICATION")
    med_id = item["completion"]["medication_id"]
    res = client.post(f"{base}/medications/{med_id}/log", headers=H(parent), json={"action": "TAKEN", "slot_time": item["completion"]["slot_time"]})
    assert res.status_code == 200, res.text
    again = client.get(f"{base}/voice/alarm-plan?hours=24", headers=H(parent)).json()
    same = next(i for i in again["items"] if i["key"] == item["key"])
    assert same["already_done"] is True


def test_disabled_category_and_switched_off_voice_fall_back(client, parent, base, child_profile):
    client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"category_enabled": {"MEDICATION": False}})
    plan = client.get(f"{base}/voice/alarm-plan", headers=H(parent)).json()
    assert not [i for i in plan["items"] if i["category"] == "MEDICATION"]

    client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"category_profiles": {"MEDICATION": child_profile["id"]}})
    off = client.patch(f"{base}/voice/profiles/{child_profile['id']}", headers=H(parent), json={"is_active": False})
    assert off.status_code == 200 and off.json()["is_active"] is False
    settings_now = client.get(f"{base}/voice/alarm-settings", headers=H(parent)).json()
    assert settings_now["category_profiles"]["MEDICATION"] is None  # detached, never a dangling voice
    plan = client.get(f"{base}/voice/alarm-plan", headers=H(parent)).json()
    med = next(i for i in plan["items"] if i["category"] == "MEDICATION")
    assert med["speech"]["mode"] == "FALLBACK" and med["speech"]["phrase_clip_id"] is None
    assert med["speech"]["device_speech_text"] == med["body"]
    client.patch(f"{base}/voice/profiles/{child_profile['id']}", headers=H(parent), json={"is_active": True})


def test_parent_can_rename_child_cannot_toggle(client, parent, child, base, child_profile):
    renamed = client.patch(f"{base}/voice/profiles/{child_profile['id']}", headers=H(parent), json={"display_name": "Anika beti"})
    assert renamed.status_code == 200 and renamed.json()["display_name"] == "Anika beti"
    assert client.patch(f"{base}/voice/profiles/{child_profile['id']}", headers=H(child), json={"is_active": False}).status_code == 403
    client.patch(f"{base}/voice/profiles/{child_profile['id']}", headers=H(child), json={"display_name": "Anika (daughter)"})


def test_synthesis_requires_configuration_owner_and_separate_consent(client, parent, child, base, child_profile, monkeypatch, outbound):
    pid = child_profile["id"]
    assert client.post(f"{base}/voice/profiles/{pid}/synthesis", headers=H(parent), json={"consent": True}).status_code == 403
    assert client.post(f"{base}/voice/profiles/{pid}/synthesis", headers=H(child), json={"consent": False}).status_code == 422
    off = client.post(f"{base}/voice/profiles/{pid}/synthesis", headers=H(child), json={"consent": True})
    assert off.status_code == 503 and off.json()["code"] == "VOICE_SYNTHESIS_UNAVAILABLE"

    # Rendering is refused when the voice is not synthesised: no pretending a generic voice is Anika.
    client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"category_profiles": {"MEDICATION": pid}})
    item = next(i for i in client.get(f"{base}/voice/alarm-plan", headers=H(parent)).json()["items"] if i["category"] == "MEDICATION")
    refused = client.post(f"{base}/voice/alarm-plan/render", headers=H(parent), json={"key": item["key"]})
    assert refused.status_code == 409

    import httpx

    monkeypatch.setattr(settings, "voice_cloning_enabled", True)
    monkeypatch.setattr(settings, "elevenlabs_api_key", "test-key")
    deleted = []
    monkeypatch.setattr(httpx, "delete", lambda url, **kw: deleted.append(url) or FakeResponse(200, {}))

    def responder(url, kwargs):
        if url.endswith("/voices/add"):
            return FakeResponse(200, {"voice_id": "voice-anika-1"})
        if "/text-to-speech/voice-anika-1" in url:
            assert kwargs["json"]["text"] == item_now["speech"]["full_text"]
            return FakeResponse(200, content=b"ID3fake-mp3-audio")
        return None

    outbound.responder = responder
    on = client.post(f"{base}/voice/profiles/{pid}/synthesis", headers=H(child), json={"consent": True})
    assert on.status_code == 200, on.text
    assert on.json()["synthesis_enabled"] is True

    item_now = next(i for i in client.get(f"{base}/voice/alarm-plan", headers=H(parent)).json()["items"] if i["key"] == item["key"])
    assert item_now["speech"]["mode"] == "SYNTHESIZED" and item_now["speech"]["render_available"] is True
    first = client.post(f"{base}/voice/alarm-plan/render", headers=H(parent), json={"key": item["key"]})
    assert first.status_code == 200 and first.content == b"ID3fake-mp3-audio"
    calls = len(outbound.to("/text-to-speech/"))
    second = client.post(f"{base}/voice/alarm-plan/render", headers=H(parent), json={"key": item["key"]})
    assert second.content == first.content and len(outbound.to("/text-to-speech/")) == calls  # cached, encrypted
    assert client.post(f"{base}/voice/alarm-plan/render", headers=H(child), json={"key": item["key"]}).status_code == 403

    disabled = client.delete(f"{base}/voice/profiles/{pid}/synthesis", headers=H(child))
    assert disabled.status_code == 200 and disabled.json()["synthesis_enabled"] is False
    assert any(u.endswith("/voices/voice-anika-1") for u in deleted)
    db = SessionLocal()
    try:
        assert db.query(models.VoiceClip).filter(models.VoiceClip.profile_id == pid, models.VoiceClip.kind == "GENERATED").count() == 0
    finally:
        db.close()


def test_alarm_events_are_idempotent_and_escalate_with_privacy(client, parent, child, sibling, base):
    child_id = child["_user"]["user_id"]
    client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": sibling["_user"]["user_id"], "module": "MEDICATIONS", "can_view": False})
    try:
        cid = uuid.uuid4().hex
        body = {"reminder_key": "MEDICATION:x:2026-12-07T21:00", "category": "MEDICATION", "action": "ESCALATED", "client_id": cid}
        first = client.post(f"{base}/voice/alarm-events", headers=H(parent), json=body)
        second = client.post(f"{base}/voice/alarm-events", headers=H(parent), json=body)
        assert first.status_code == 201 and second.json()["id"] == first.json()["id"]

        child_inbox = client.get(f"{base}/notifications", headers=H(child)).json()
        sib_inbox = client.get(f"{base}/notifications", headers=H(sibling)).json()
        child_alerts = [n for n in child_inbox if n["kind"] == "VOICE_ALARM"]
        sib_alerts = [n for n in sib_inbox if n["kind"] == "VOICE_ALARM"]
        assert len(child_alerts) == 1 and "medicine reminder" in child_alerts[0]["title"]
        assert len(sib_alerts) == 1 and "medicine" not in sib_alerts[0]["title"]

        assert client.post(f"{base}/voice/alarm-events", headers=H(child), json={**body, "client_id": uuid.uuid4().hex}).status_code == 403
        history = client.get(f"{base}/voice/alarm-events", headers=H(child)).json()
        assert history and history[0]["action"] == "ESCALATED"
        assert not client.get(f"{base}/voice/alarm-events", headers=H(sibling)).json()
        assert child_id
    finally:
        client.put(f"{base}/privacy", headers=H(parent), json={"grantee_id": sibling["_user"]["user_id"], "module": "MEDICATIONS", "can_view": True})


def test_family_reminders_flow_into_plan(client, parent, child, sibling, base):
    soon = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=3)).isoformat()
    past = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=3)).isoformat()
    assert client.post(f"{base}/reminders", headers=H(child), json={"title": "Old", "due_at": past}).status_code == 422
    created = client.post(f"{base}/reminders", headers=H(child), json={"title": "Book the plumber for Tuesday", "due_at": soon})
    assert created.status_code == 201, created.text
    rid = created.json()["id"]
    daily = client.post(f"{base}/reminders", headers=H(child), json={"title": "Evening walk", "due_at": soon, "repeat": "DAILY"}).json()

    plan = client.get(f"{base}/voice/alarm-plan?hours=72", headers=H(parent)).json()
    fam = [i for i in plan["items"] if i["category"] == "FAMILY_REMINDER"]
    assert any("Book the plumber for Tuesday" in i["body"] for i in fam)
    assert len([i for i in fam if "Evening walk" in i["title"]]) == 3  # expands daily repeats in the window

    assert client.post(f"{base}/reminders/{rid}/complete", headers=H(sibling)).status_code == 403
    done = client.post(f"{base}/reminders/{rid}/complete", headers=H(parent))
    assert done.status_code == 200 and done.json()["completed_at"]
    plan = client.get(f"{base}/voice/alarm-plan?hours=72", headers=H(parent)).json()
    assert not any("Book the plumber for Tuesday" in i["body"] for i in plan["items"])
    assert client.delete(f"{base}/reminders/{daily['id']}", headers=H(child)).status_code == 204
    assert all(r["id"] != daily["id"] for r in client.get(f"{base}/reminders", headers=H(child)).json())


def test_outsiders_cannot_reach_family_voice(client, parent, child, base, child_profile):
    upload(client, child, base, child_profile["id"])
    res = client.post("/auth/verify", json={"phone": "+916666666601", "otp": "123456", "name": "Stranger", "role": "CHILD"})
    stranger = {"Authorization": f"Bearer {res.json()['access_token']}"}
    assert client.get(f"{base}/voice/profiles", headers=stranger).status_code == 403
    clip_url = next(c["audio_url"] for p in client.get(f"{base}/voice/profiles", headers=H(parent)).json() for c in p["clips"] if c["audio_url"])
    assert client.get(clip_url, headers=stranger).status_code == 403
    assert client.get(clip_url).status_code in (401, 403)  # anonymous callers never hear family voices


def test_revoking_consent_erases_everything_and_is_audited(client, parent, sibling, base):
    created = client.post(f"{base}/voice/profiles", headers=H(sibling), json={"display_name": "Rohan (son)", "address_term": "Mummy", "consent": CONSENT})
    assert created.status_code == 201
    pid = created.json()["id"]
    clip = upload(client, sibling, base, pid, transcript="Mummy, time for medicine").json()
    client.put(f"{base}/voice/alarm-settings", headers=H(parent), json={"default_profile_id": pid, "category_profiles": {"APPOINTMENT": pid}})
    db = SessionLocal()
    path = db.query(models.VoiceClip).filter(models.VoiceClip.id == clip["id"]).first().storage_path
    db.close()
    assert os.path.exists(path)

    assert client.post(f"{base}/voice/profiles/{pid}/revoke-consent", headers=H(parent)).status_code == 403
    revoked = client.post(f"{base}/voice/profiles/{pid}/revoke-consent", headers=H(sibling))
    assert revoked.status_code == 200
    body = revoked.json()
    assert body["status"] == "REVOKED" and body["clips"] == [] and body["consent_revoked_at"]
    assert not os.path.exists(path)
    assert client.get(clip["audio_url"], headers=H(parent)).status_code == 404
    conf = client.get(f"{base}/voice/alarm-settings", headers=H(parent)).json()
    assert conf["default_profile_id"] is None and conf["category_profiles"]["APPOINTMENT"] is None
    assert all(p["id"] != pid for p in client.get(f"{base}/voice/profiles", headers=H(parent)).json())
    assert upload(client, sibling, base, pid).status_code == 409

    log = client.get(f"{base}/privacy/access-log", headers=H(parent)).json()
    actions = [e["action"] for e in log]
    assert "VOICE_CONSENT_REVOKED" in actions and "VOICE_CONSENT_GIVEN" in actions
    # The person can contribute again later with fresh consent.
    again = client.post(f"{base}/voice/profiles", headers=H(sibling), json={"display_name": "Rohan", "consent": CONSENT})
    assert again.status_code == 201
    assert client.delete(f"{base}/voice/profiles/{again.json()['id']}", headers=H(parent)).status_code == 204


def test_concurrent_first_settings_read_does_not_fail(client, base, monkeypatch):
    """Regression: settings + plan requested in parallel used to race on creating default settings."""
    import voice_alarm

    res = client.post("/auth/verify", json={"phone": "+916666666602", "otp": "123456", "name": "Second Parent", "role": "PARENT"})
    second = res.json()
    client.post("/family/join", headers={"Authorization": f"Bearer {second['access_token']}"}, json={"invite_code": "DOR-1234"})
    db_a, db_b = SessionLocal(), SessionLocal()
    try:
        first = voice_alarm.get_settings(db_a, base.split("/")[2], second["user_id"])
        # A second session that hasn't seen the row yet must recover instead of raising IntegrityError.
        original_query = db_b.query
        calls = {"n": 0}

        def stale_query(*args, **kwargs):
            q = original_query(*args, **kwargs)
            calls["n"] += 1
            if calls["n"] == 1:
                return q.filter(models.VoiceAlarmSettings.id == "missing")
            return q

        monkeypatch.setattr(db_b, "query", stale_query)
        again = voice_alarm.get_settings(db_b, base.split("/")[2], second["user_id"])
        assert again.id == first.id
    finally:
        db_a.close()
        db_b.close()
