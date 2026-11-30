# DOR (डोर)
> **“दूरियों के पार, अपनों से जुड़ी एक डोर.”**  
> *A family presence & healthcare orchestration platform connecting distant children with aging parents.*

---

## 🌟 Overview

DOR is an elder-care and family-connection platform designed specifically for children who live in different cities or countries from their aging parents. Rather than invasive surveillance cameras, DOR creates continuous, respectful, and intelligent presence through:

1. **Family Pulse:** Live, aggregated health indicators (Medication adherence, doctor appointments, home check-ins, vitals).
2. **Medication State Machine:** Dose scheduling, stock depletion tracking, refill alerts, and Taken / Missed logs.
3. **Emergency SOS System:** Instant family broadcast, acknowledgement tracking, and documented resolution lifecycle.
4. **Context-Aware AI Voice Companion:** Caring Hindi/English conversational assistant capable of answering questions about medicines and doctor visits while logging actions directly to the family timeline.
5. **DOR Activity Timeline:** Chronological family event log with severity indicators and actor attribution.

---

## 📁 Repository Structure

```
DOR/
├── apps/
│   ├── web/                    # Next.js 16 (Turbopack) web application for children & family
│   │   ├── src/app/
│   │   │   ├── page.tsx        # One-tap demo login with OTP verification
│   │   │   ├── dashboard/      # Full interactive family dashboard
│   │   │   └── family/setup/   # Create or join family groups via invite code
│   │   └── package.json
│   └── mobile/                 # React Native / Expo app for parents
│       └── App.tsx             # Large touch targets, voice interface, and SOS button
├── services/
│   └── api/                    # FastAPI backend
│       ├── main.py             # Core API endpoints & workflows
│       ├── models.py           # SQLAlchemy domain models
│       ├── schemas.py          # Pydantic v2 schemas & validations
│       ├── auth.py             # JWT authentication & access verification
│       ├── database.py         # Database engine & session setup
│       ├── seed.py             # High-fidelity realistic demo data seeder
│       └── dor.db              # SQLite database (clean schema)
├── tests/
│   └── test_api.py             # Automated unit & workflow integration test suite
└── README.md
```

---

## 🚀 Quick Start Guide

### 1. Prerequisites
- Python 3.9+
- Node.js 18+ & npm

### 2. Backend Setup & Run

```bash
cd services/api

# Create & activate virtual environment (if not already done)
python3 -m venv .venv
source .venv/bin/activate

# Install requirements
pip install -r <(echo "fastapi uvicorn sqlalchemy pydantic PyJWT pytest httpx")

# Seed database with demo family data
python seed.py

# Start FastAPI server
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

The backend API will be running at `http://localhost:8000`.  
- Interactive API Docs: `http://localhost:8000/docs`
- Health check: `http://localhost:8000/health`

### 3. Frontend Setup & Run

```bash
cd apps/web

# Install dependencies
npm install

# Start development server
npm run dev
```

Open your browser at `http://localhost:3000`.

---

## 🔑 Demo Login Accounts

On the login page (`http://localhost:3000`), you can click either pre-configured account:

| Role | Name | Phone Number | Demo OTP |
|---|---|---|---|
| **Child (Daughter)** | Anika Sharma | `+918888888888` | `123456` |
| **Parent (Mother)** | Meena Sharma | `+919999999999` | `123456` |

**Family Invite Code:** `DOR-1234`

---

## 🧪 Running Automated Tests

Run the backend test suite:

```bash
cd services/api
source .venv/bin/activate
pytest -v ../../tests/test_api.py
```

Tests cover:
- Health and database readiness
- Phone OTP login & JWT token generation
- Family dynamic pulse aggregation
- Medication logging & stock decrement
- Appointment scheduling & lifecycle transitions
- Emergency SOS trigger, acknowledgement, and resolution
- Real context-aware AI Companion intent resolution

---

## 🛡️ Security & Architecture Highlights

- **JWT Authentication:** Stateless, signed bearer tokens with configurable expiration.
- **Role Verification:** Family-scoped membership checks preventing insecure direct object references (IDOR).
- **Graceful Fallbacks:** Backward-compatible endpoints supporting both mobile companion apps and web portals.
- **Clean Separation:** Pydantic v2 validation contracts, SQLAlchemy ORM persistence, and clean decoupled services.

---

## Production deployment

### Configuration
| File | Purpose |
|------|---------|
| `services/api/.env` (from `.env.example`) | API secrets and provider keys (`SECRET_KEY` 32+ chars, `ENVIRONMENT=production`, `CORS_ORIGINS`/`PRODUCTION_DOMAIN`, SMS/AI/voice/push/WhatsApp/Razorpay keys). All providers are optional and fall back to local behaviour. |
| `.env` (from `.env.example`) | Compose values: `POSTGRES_PASSWORD`, `PUBLIC_API_URL`. |
| `apps/web/.env.local` | `NEXT_PUBLIC_API_URL` |
| `apps/mobile/.env` | `EXPO_PUBLIC_API_URL` (use your LAN IP or public URL on a physical device) |

### Docker Compose (API + worker + web + PostgreSQL + Redis)
```bash
cp .env.example .env && cp services/api/.env.example services/api/.env
# edit both files: set ENVIRONMENT=production, SECRET_KEY, POSTGRES_PASSWORD, CORS_ORIGINS
docker compose up --build
```
The API container runs Alembic migrations on start. Web is served on `:3000`, API on `:8000`.

### Mobile
```bash
cd apps/mobile && npx expo start
```
Sign in with a phone number + OTP. Push tokens are registered with `/devices`; replies from DOR are spoken with `expo-speech`.

### Tests and checks
```bash
cd services/api && .venv/bin/python -m pytest ../../tests   # backend
cd apps/web && npx tsc --noEmit && npx eslint src && npm run build  # web
cd apps/mobile && npx tsc --noEmit                                   # mobile
```
