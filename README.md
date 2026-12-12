# DOR (डोर)

> **“दूरियों के पार, अपनों से जुड़ी एक डोर.”**
> A privacy-first family presence and care-coordination platform for children who live far from their parents.

## Screenshots

<p align="center">
	<img src="docs/screenshots/parent-home.png" alt="DOR parent home with check-in, SOS, medicines, and family updates" width="49%" />
	<img src="docs/screenshots/child-today.png" alt="DOR child dashboard with Family Pulse and Ask DOR" width="49%" />
</p>
<p align="center"><em>Parent home</em> &nbsp; · &nbsp; <em>Family Pulse</em></p>

<p align="center">
	<img src="docs/screenshots/parent-voice.png" alt="Family Voice Alarm settings and upcoming reminders" width="49%" />
	<img src="docs/screenshots/m-home.png" alt="DOR parent mobile app home screen" width="24%" />
</p>
<p align="center"><em>Family Voice Alarm</em> &nbsp; · &nbsp; <em>Parent mobile app</em></p>

## What's in the box

| Surface                                            | Who it's for                  | Highlights                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Child web dashboard** (`/dashboard`)             | Sons, daughters, relatives    | Family Pulse (with _Active today_ and health alerts), paged timeline, health-reading trends, Vault questions and _what this prescription changes_, one-tap medicine refill, pay requests from parents, home-area setup, medicines + adherence charts, appointments & follow-ups, SOS tracking, home-help requests & providers, document vault, messages/voice notes/presence, notifications inbox, family & invitations, trusted contacts, "what's shared with me", **Family Voice studio** |
| **Parent web app** (`/parent`)                     | Parents (large, warm, simple) | Daily overview, today's doses, Ask DOR, SOS, **Who's coming today** (helper, phone, big green _Work is done_), **Pay this bill for me**, health readings (BP / sugar / weight), family messages & check-ins, Privacy Centre, Family Voice Alarm settings, **Display & language** (Hindi, Odia, Marathi, Tamil, Bengali, text-size slider, high contrast, read this page aloud, own location-sharing switch)                                                                                 |
| **Parent mobile app** (`apps/mobile`, Expo SDK 57) | Parents                       | Home (read aloud), dose tracking, Ask DOR (voice/text, explicit confirmations), full SOS flow, help requests with Who's coming / Work is done / Pay this bill for me, health readings, display & language settings, foreground-only location sharing, messages & check-ins, Privacy Centre, **Family Voice Alarm** with local notifications that ring offline                                                                                                                               |
| **API** (`services/api`, FastAPI)                  | Everything above              | OTP auth, families, care workflows, SOS lifecycle, AI tools with confirmations, documents/RAG, realtime WebSocket, Family Voice                                                                                                                                                                                                                                                                                                                                                             |

### Family Voice Alarm

Children and relatives record short reminder phrases **in their own voice, with explicit consent**. When a medicine, doctor visit, family reminder or daily check-in is due, the parent's phone plays a gentle tone, then the familiar recorded phrase, then reads the variable details (medicine name, time) in the phone's ordinary, clearly-labelled voice. A consented custom voice service (ElevenLabs) can speak whole reminders, but only when an administrator enables it **and** the voice owner separately opts in. Recordings are encrypted at rest; only the owner and parents can hear them; withdrawing consent erases every recording, generated clip and provider voice. Details: [docs/FAMILY_VOICE.md](docs/FAMILY_VOICE.md).

## Repository layout

```
apps/web        Next.js 16 web app: sign-in, family setup, child dashboard, parent app
apps/mobile     Expo SDK 57 parent app (React Navigation)
services/api    FastAPI + SQLAlchemy + Alembic (SQLite in dev, PostgreSQL in prod)
services/workers Background jobs (escalations, reminders, briefings)
tests           Backend pytest suite
docs            Architecture, API, privacy, testing, Family Voice, screenshots
```

## Local development

```bash
# 1. API (Python 3.12+)
cd services/api
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt          # includes cryptography (voice encryption)
uvicorn main:app --reload --port 8000        # dev mode seeds the demo Sharma family on first start
#    Existing database? apply the new tables:  alembic upgrade head

# 2. Web
cd apps/web && npm install && npm run dev     # http://localhost:3000

# 3. Mobile (development build required, see below)
cd apps/mobile && npx expo run:android
```

### Demo accounts (demo mode only — the OTP is shown on screen)

| Account                 | Phone      | Lands on                     |
| ----------------------- | ---------- | ---------------------------- |
| Meena Sharma (mother)   | 9999999999 | `/parent` and the mobile app |
| Anika Sharma (daughter) | 8888888888 | `/dashboard`                 |
| Rohan Sharma (son)      | 7777777777 | `/dashboard`                 |

Invite code for the demo family: `DOR-1234`. Each start in demo mode moves the demo family's dates forward to today, so appointments and doses never look stale (`python seed.py --reset` starts over).

**Languages:** Parent Mode's interface is available in English, हिन्दी, ଓଡ଼ିଆ, मराठी, தமிழ் and বাংলা. Odia, Marathi, Tamil and Bengali are first drafts that need review by native speakers; text written by the server (pulse story, DOR's answers) stays in English or Hindi. No voice profiles are seeded — sign in as Anika or Rohan, open **Family Voice**, consent and record.

### Demo walkthrough (10 minutes)

1. Sign in as **Anika** → Family Voice → create your voice profile (consent) → record the medicine phrase.
2. Sign in as **Meena** (another browser profile) → Family Voice → choose Anika for medicine reminders → **Save** → press **Hear it** on an upcoming reminder.
3. As Meena press **SOS** → "I fell" → send. As Anika open **SOS**, press **I'm on it**, assign Sunita Patel, then resolve. Meena's home shows each state live.
4. As Meena open **Privacy** and switch off "Can see" Medicines for Rohan; as Rohan, Medicines now shows a privacy notice (enforced by the API) and Meena's access history records the blocked attempt.
5. On the phone app, sign in as Meena: reminders are scheduled locally; the alarm screen offers **I took it / Snooze / Dismiss**.

## External credentials (all optional; DOR degrades gracefully)

| Capability                                                   | Variables                                           | Without it                                                          |
| ------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------- |
| SMS OTP & SOS SMS                                            | `SMS_PROVIDER`, Twilio / Fast2SMS keys              | Demo mode shows OTP; SMS skipped                                    |
| LLM for Ask DOR                                              | `GEMINI_API_KEY` or `OPENAI_API_KEY`                | Built-in rule-based assistant                                       |
| Speech-to-text                                               | OpenAI / Gemini keys                                | Web uses browser speech recognition; mobile asks the parent to type |
| Custom voice synthesis                                       | `VOICE_CLONING_ENABLED=true` + `ELEVENLABS_API_KEY` | Recorded phrases + phone voice (default)                            |
| Voice encryption key                                         | `VOICE_ENCRYPTION_KEY` (Fernet)                     | Derived from `SECRET_KEY` — set a dedicated key in production       |
| Push                                                         | `EXPO_ACCESS_TOKEN`, FCM / VAPID                    | In-app inbox + realtime only                                        |
| WhatsApp/IVR escalation, Razorpay (cards + UPI via Checkout) | see `services/api/.env.example`                     | Skipped / demo payments (clearly labelled, no money moves)          |

No third-party keys ship with the repo (they are deliberately empty), so a fresh checkout runs everything in demo or local mode.

## Production deployment

### Configuration

| File                                      | Purpose                                                                                                                                                                                                                      |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/api/.env` (from `.env.example`) | API secrets and provider keys (`SECRET_KEY` 32+ chars, `ENVIRONMENT=production`, `CORS_ORIGINS`/`PRODUCTION_DOMAIN`, SMS/AI/voice/push/WhatsApp/Razorpay keys). All providers are optional and fall back to local behaviour. |
| `.env` (from `.env.example`)              | Compose values: `POSTGRES_PASSWORD`, `PUBLIC_API_URL`.                                                                                                                                                                       |
| `apps/web/.env.local`                     | `NEXT_PUBLIC_API_URL`                                                                                                                                                                                                        |
| `apps/mobile/.env`                        | `EXPO_PUBLIC_API_URL` (use your LAN IP or public URL on a physical device)                                                                                                                                                   |

### Docker Compose (API + worker + web + PostgreSQL + Redis)

```bash
cp .env.example .env && cp services/api/.env.example services/api/.env
# edit both files: set ENVIRONMENT=production, SECRET_KEY, POSTGRES_PASSWORD, CORS_ORIGINS
docker compose up --build
```

The API container runs Alembic migrations on start. Web is served on `:3000`, API on `:8000`.

### Mobile

The parent app uses native modules (notifications with custom sounds, audio, location) that **Expo Go does not fully support**; use a development build:

```bash
cd apps/mobile && npx expo run:android   # or: npx expo run:ios, or eas build --profile development
```

Set `EXPO_PUBLIC_API_URL` to an address the phone can reach. Push tokens are registered with `/devices`.

### Tests and checks

See [docs/TESTING.md](docs/TESTING.md).
