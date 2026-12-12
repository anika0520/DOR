# Testing

## Commands
```bash
# Backend (from repo root; uses an isolated temporary SQLite DB, no network)
python -m pytest tests -q

# Web
cd apps/web
npx tsc --noEmit
npx eslint
npm run build
# E2E: start the API in demo mode with rate limiting off, then the web app, then:
#   (services/api) ENVIRONMENT=development RATE_LIMIT_ENABLED=false uvicorn main:app --port 8000
#   (apps/web)     npm run build && npm start      # or npm run dev
npx playwright test            # CHROME_PATH=/path/to/chrome to use an installed Chrome

# Mobile
cd apps/mobile
npx tsc --noEmit
npm test                       # Jest (jest-expo) — scheduler, alarm service, screen smoke tests
npx expo export --platform android   # bundling smoke test (also: --platform ios)
```

## What is covered
| Suite | Tests | Covers |
|---|---|---|
| `tests/` (pytest) | 111 (79 original + 18 Family Voice + 14 wellbeing) | **Wellbeing** (`test_wellbeing.py`): vitals validation, idempotency, delete rules, repeated-high alerts to children, paused HEALTH hides readings/alerts/timeline; Active today from heartbeat and actions; parent-only location switch, refusal while off, audit copy; grounded Vault answers (no sources when not found, unknown medicine names); prescription diff start/change/stop and selective apply; diff needs medicine access; refill pre-fill and order with prescription; who's coming + Work is done; pay-for-me request → child pays; timeline cursor without overlap; demo date rebase. Earlier suites: | Auth, families, pulse, medicines, appointments, SOS lifecycle, AI confirmations, documents/RAG, location, privacy enforcement, tenant isolation; **Family Voice**: consent required, owner-only uploads, encryption at rest, listen permissions, phrase replacement, size/format limits, parent-only settings & validation, plan voice resolution, UTC/IST timing, taken doses, fallback when a voice is switched off, synthesis gating + caching (mocked provider), idempotent alarm events, privacy-aware escalation, family reminders & repeats, outsider access, consent withdrawal erasing files + audit, concurrent settings creation |
| `apps/web/e2e` (Playwright, 20) | `wellbeing` (8): parent Who's coming + inline phone + Work is done; parent asks to pay a bill → child pays from the banner; parent logs BP → child trend + Active today; Hindi / high contrast / text size; Vault answer + "couldn't find" + prescription diff; one-tap refill; opening the inbox clears the badge; Load older timeline with 35 events and no duplicates. Earlier: `login` (5): branding, validation, child & parent sign-in, new user creates family + invite code. `medication` (2): child adds a medicine, parent marks a dose. `sos` (2): parent SOS → child acknowledges, assigns responder, resolves; parent cancels own SOS. `parent-privacy` (2): parent revokes a module → API blocks the child → access log; message sent exactly once across reload. `family-voice` (1): child consents & records with a fake microphone, parent assigns the voice, plan shows it, consent withdrawal removes it |
| `apps/mobile/tests` (Jest, 28) | New: SOS double tap sends one alert; Help who's coming + Work is done + pay this bill; Health logs BP; Settings switches to Hindi, saves it to the account, and text size scales type. Earlier: Scheduler: repeats, stable ids, no duplicates, quiet hours, time-zone change, pending limit, playback fallback. Alarm service: sync + audio cache, idempotent re-sync, offline cached plan, permission denied, withdrawn voice deleted from phone, tone change reschedules, done/snooze, offline outbox, single escalation. Screens: sign-in OTP, parent home dose action, SOS flow (category → location consent → send → status → cancel), Family Voice settings save, alarm screen "I took it" |

## Not covered automatically
- Real devices: notification delivery while the app is killed, OEM battery optimisation, background audio, real microphone/GPS. These need a development build on Android and iOS hardware.
- Real third-party providers (SMS, LLM, STT, ElevenLabs, push, WhatsApp, Razorpay) — mocked or disabled in tests.

## E2E notes
- Run against a fresh API database (the specs change demo data, e.g. confirm the grocery job). Delete the SQLite file or point `DATABASE_URL` at a new one before each full run.
- `e2e/helpers.ts` sets `localStorage['dor-lang']='en'` because Meena's account prefers Hindi.
