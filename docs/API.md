# DOR REST API Specification

DOR API is built on FastAPI, utilizing Pydantic v2 schemas and SQLAlchemy 2 ORM.

- **Base URL:** `http://localhost:8000` (Dev) / `https://api.dor.care` (Prod)
- **Authentication:** Bearer token (`Authorization: Bearer <JWT_ACCESS_TOKEN>`)
- **Format:** `application/json` (except multipart document uploads)

---

## 1. System & Health

### `GET /health`
Returns service status, version, and server timestamp.
- **Response `200`:**
  ```json
  {
    "status": "healthy",
    "service": "DOR Backend API",
    "version": "1.0.0",
    "timestamp": "2026-10-07T12:00:00Z"
  }
  ```

### `GET /readiness`
Checks database connectivity and readiness.
- **Response `200`:** `{"ready": true, "database": "connected"}`

---

## 2. Authentication & Identity

### `POST /auth/login`
Requests a 6-digit OTP for phone login. In demo mode (`ENVIRONMENT != "production"`), OTP defaults to `123456`.
- **Request:** `{"phone": "+918888888888"}`
- **Response `200`:** `{"message": "OTP sent successfully", "otp": "123456"}`

### `POST /auth/verify`
Verifies OTP and returns user profile with JWT access token.
- **Request:** `{"phone": "+918888888888", "otp": "123456", "name": "Anika Sharma", "role": "CHILD"}`
- **Response `200`:**
  ```json
  {
    "access_token": "eyJhbGciOi...",
    "token_type": "bearer",
    "user_id": "uuid",
    "role": "CHILD",
    "name": "Anika Sharma",
    "family_id": "uuid"
  }
  ```

### `GET /auth/me`
Fetches current authenticated user profile and family association.
- **Headers:** `Authorization: Bearer <token>`
- **Response `200`:** Profile object.

---

## 3. Family Management

### `POST /family/create`
Creates a new family circle and generates a unique invite code (`DOR-XXXX`).
- **Request:** `{"user_id": "uuid", "name": "Sharma Family", "city": "Bhubaneswar"}`
- **Response `200`:**
  ```json
  {
    "message": "Family created successfully",
    "family_id": "uuid",
    "family_name": "Sharma Family",
    "invite_code": "DOR-1234"
  }
  ```

### `POST /family/join`
Joins an existing family circle using an invite code.
- **Request:** `{"user_id": "uuid", "invite_code": "DOR-1234"}`
- **Response `200`:** `{"message": "Joined family successfully", "family_id": "uuid"}`

### `GET /family/{family_id}/members`
Lists all members in the family.
- **Response `200`:** Array of `FamilyMemberResponse`.

### `GET /family/{family_id}/pulse`
Computes the dynamic aggregated Daily Family Pulse.
- **Response `200`:**
  ```json
  {
    "health": "Healthy",
    "medication": "All doses taken",
    "medication_detail": "Morning BP medicine confirmed",
    "appointments": "Doctor visit tomorrow at 11:00 AM",
    "home": "Normal",
    "active_alerts": 0,
    "needs_attention": null
  }
  ```

---

## 4. Medication Management

### `GET /family/{family_id}/medications`
Lists active family medications and stock levels.

### `POST /family/{family_id}/medications`
Adds a new prescription schedule.
- **Request:**
  ```json
  {
    "name": "Telmisartan 40mg",
    "dosage": "1 tablet",
    "schedule": "Morning, after breakfast",
    "stock": 30
  }
  ```

### `POST /family/{family_id}/medications/{id}/log`
Records medication adherence. Automatically decrements stock when action is `TAKEN`.
- **Request:** `{"action": "TAKEN", "notes": "Taken with warm water"}`
- **Response `200`:** Updated `MedicationLog` record.

---

## 5. Emergency SOS System

### `POST /family/{family_id}/sos`
Triggers an immediate emergency broadcast.
- **Request:** `{"note": "Fall detected in living room", "latitude": 20.2961, "longitude": 85.8245}`
- **Response `201`:** Created `SOSAlertResponse` (Status: `ACTIVE`).

### `GET /family/{family_id}/sos/active`
Retrieves all currently active or unacknowledged emergency incidents.

### `POST /family/{family_id}/sos/{id}/acknowledge`
Family member acknowledges receipt of emergency alert. Transitions status to `ACKNOWLEDGED`.

### `POST /family/{family_id}/sos/{id}/resolve`
Marks incident safe and resolved with audit notes.
- **Request:** `{"resolution_notes": "Spoke to Mom, false alarm confirmed."}`
- **Response `200`:** Updated incident (Status: `RESOLVED`).

---

## 6. Personal Family RAG & Document Vault

### `POST /family/{family_id}/documents`
Uploads a medical prescription or lab report (multipart/form-data). Triggers background OCR extraction and chunk indexing.
- **Body:** `file` (binary), `title` (string), `doc_type` (`PRESCRIPTION` | `LAB_REPORT` | `BILL`)

### `GET /family/{family_id}/documents/search?query={q}&mode={auto|semantic|keyword}`
Performs semantic cosine similarity search across indexed document chunks.
- **Response `200`:**
  ```json
  [
    {
      "document": { "id": "uuid", "title": "Dr. Mohanty Prescription" },
      "score": 0.884,
      "snippet": "Tab Telmisartan 40mg 1 tablet OD morning after food",
      "chunk_index": 0,
      "match": "semantic"
    }
  ]
  ```

---

## 7. GPS Location & Care Directories

### `POST /family/{family_id}/location`
Parent device reports live GPS coordinates. Evaluates home geofence.
- **Request:** `{"latitude": 20.2961, "longitude": 85.8245, "accuracy_m": 5.0}`
- **Response `200`:**
  ```json
  {
    "parent_name": "Meena Sharma",
    "latitude": 20.2961,
    "longitude": 85.8245,
    "status": "HOME",
    "distance_from_home_m": 4,
    "is_stale": false,
    "geofence": { "configured": true, "radius_meters": 200 }
  }
  ```

### `GET /family/{family_id}/directory/hospitals?lat={lat}&lng={lng}&emergency_only={bool}`
Lists hospitals with Haversine distance sorting and specialty filtering.

### `GET /family/{family_id}/directory/doctors?specialty={specialty}`
Lists specialist doctors associated with family care facilities.

---

## 8. AI Companion & Voice

### `POST /family/{family_id}/ai/chat`
Conversational interaction with DOR assistant. Supports tool calling (`log_dose`, `trigger_sos`, `query_schedule`).
- **Request:** `{"message": "Meri subah ki BP ki dawai maine le li hai"}`
- **Response `200`:**
  ```json
  {
    "response": "Bahut accha! Maine Telmisartan 40mg dose log kar diya hai.",
    "actions_taken": ["Logged medication dose as TAKEN"]
  }
  ```

### `POST /family/{family_id}/voice/stt`
Accepts `.m4a` or `.wav` audio upload and returns transcribed text.

---

## 9. Real-Time WebSockets

### `WS /ws/family/{family_id}?token={token}`
Bi-directional WebSocket connection for instant event broadcasting (`SOS_TRIGGERED`, `DOSE_LOGGED`, `LOCATION_UPDATED`).

---

## 10. Family Voice Alarm

All paths are under `/family/{family_id}` and require a family member's token.

| Method & path | Who | Purpose |
|---|---|---|
| `GET /voice/capabilities` | member | Consent statement + version, phrase scripts, whether synthesis is available |
| `GET /voice/profiles` | member | Voice profiles; `audio_url` only for the owner and parents |
| `POST /voice/profiles` | voice owner | Create **your own** profile. Body: `display_name`, `relationship_label?`, `address_term?`, `consent: {agreed: true, statement_version}` |
| `PATCH /voice/profiles/{id}` | owner / parent | Rename; parents may set `is_active` |
| `DELETE /voice/profiles/{id}` | owner / parent | Delete profile and erase all audio |
| `POST /voice/profiles/{id}/revoke-consent` | owner | Withdraw consent: erase recordings, generated clips and provider voice |
| `POST /voice/profiles/{id}/clips` | owner | Multipart `audio`, `kind` (`PHRASE`/`SAMPLE`), `phrase_key` (`MEDICATION`/`APPOINTMENT`/`FAMILY_REMINDER`/`CHECK_IN`), `transcript`. A new take replaces the old phrase |
| `DELETE /voice/profiles/{id}/clips/{clip_id}` | owner / parent | Delete one recording |
| `GET /voice/clips/{clip_id}/audio` | owner / parent | Decrypted audio, `no-store` |
| `POST /voice/profiles/{id}/synthesis` / `DELETE` | owner | Enable (`{consent: true}`, 503 when not configured) / disable consented custom voice |
| `GET` / `PUT /voice/alarm-settings` | parent | Per-parent settings: enabled, per-category voice and on/off, default voice, tone, vibrate, snooze, repeats, interval, escalation, quiet hours (PUT replaces the object) |
| `GET /voice/alarm-plan?hours=48` | parent | Upcoming reminders with absolute `due_at`, message text, voice mode (`RECORDED`/`SYNTHESIZED`/`FALLBACK`), clip id and completion target |
| `POST /voice/alarm-plan/render` | parent | `{key}` → audio of that planned reminder in the consented custom voice (409 when not applicable) |
| `POST /voice/alarm-events` | parent | `{reminder_key, category, action, client_id}` — `FIRED`/`SNOOZED`/`DISMISSED`/`COMPLETED`/`ESCALATED`/`FALLBACK_USED`; idempotent per `client_id`; `ESCALATED` notifies children |
| `GET /voice/alarm-events` | member | Recent alarm activity (medicine events hidden without medicine access) |
| `GET` / `POST /reminders`, `POST /reminders/{id}/complete`, `DELETE /reminders/{id}` | member | Everyday family reminders (`NONE`/`DAILY`/`WEEKLY`) that ring on the parent's phone |

Realtime events: `VOICE_CHANGED`, `VOICE_ALARM_EVENT`, `REMINDERS_CHANGED`. Migration: `alembic/versions/20261207_0003_family_voice_alarm.py`.

---

## 11. Wellbeing, refills, payments and help cards (migration `0004`)

All paths are under `/family/{family_id}`.

| Method & path | Who | Purpose |
|---|---|---|
| `GET /vitals?kind&days=30` | HEALTH read | Readings (BP, sugar, weight) with `flag` (`HIGH`/`LOW`) and a display `label` |
| `GET /vitals/summary` | HEALTH read | Latest per kind, count this week, trend `alerts`, disclaimer |
| `POST /vitals` | HEALTH write | `{kind, systolic+diastolic \| value, context?, measured_at?, client_id?}`; idempotent per `client_id`; future times rejected. Repeated out-of-range readings notify children who can see HEALTH |
| `DELETE /vitals/{id}` | parent or whoever logged it | Remove a reading |
| `POST /presence/heartbeat` | member | Parent opened DOR → "Active today". No location, no duration. Any parent action (dose, check-in, message, Ask DOR, alarm answered, vitals) also counts |
| `PUT /location/sharing` | that parent only | `{enabled}`. Off clears the stored position and makes `POST /location` return 409; audited as `LOCATION_SHARING_ON/OFF` |
| `POST /documents/ask` | DOCUMENTS read | `{question}` → `{found, answer, sources[], intent}`. Answers only from extracted fields; `found:false` never carries sources |
| `GET /documents/{id}/medication-diff` | DOCUMENTS + MEDICATIONS read | `start[]`, `continue[]` (with `changed`, strengths, timings), `stop[]` ("not on this prescription") |
| `POST /documents/{id}/apply-medication-diff` | MEDICATIONS write | `{start: names, update: ids, stop: ids}` — only what was ticked; nothing is stopped implicitly |
| `GET /refill/preview?medication_ids=a,b` | FINANCIAL read + MEDICATIONS | Pre-filled order (default: low stock): exact name, dosage, a month's quantity, matching prescription |
| `POST /refill-orders` | FINANCIAL write + MEDICATIONS | `{medication_ids, quantities?, document_id?, note?, address?}` → `MEDICINE_DELIVERY` request with `order_items` and `document_id` |
| `GET /helpers/today` | FINANCIAL read | `coming[]` (assigned / in progress / awaiting confirmation, helper name + phone) and unpaid `bills[]` |
| `POST /service-requests/{id}/done` | parent or requester | "Work is done": completes and confirms in one step |
| `POST /payment-requests` | FINANCIAL write | Parent adds a bill and asks children to pay (`PAYMENT_REQUEST` notification) |
| `POST /service-requests/{id}/request-payment` | FINANCIAL write | Ask children to pay an existing request. Children pay with the existing `/pay` flow (Razorpay Checkout incl. UPI when keys are set; demo settlement otherwise) |

`GET /timeline` now accepts `before` + `before_id` (cursor) and hides `HEALTH` events from people without HEALTH access. `GET /pulse` adds `activity` (hidden only when every module is paused for the viewer) and `vitals_alerts` (HEALTH access only). Realtime: `VITALS_LOGGED`.

In demo mode the seeded Sharma family's timestamps are moved forward by whole days on every start (`seed.rebase_demo_dates`), so the demo never looks stale. Other families are never touched.
