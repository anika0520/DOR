# DOR QA & Testing Strategy

DOR enforces strict automated testing gates across backend services, frontend web applications, and mobile clients.

---

## 1. Test Architecture Overview

```
                      ┌────────────────────────┐
                      │    Playwright E2E      │  (Browser Automation)
                      │  Critical User Journeys│
                      └───────────┬────────────┘
                                  │
                      ┌───────────┴────────────┐
                      │  Pytest Integration    │  (API + Database + RAG)
                      │    68 Passing Tests    │
                      └───────────┬────────────┘
                                  │
                      ┌───────────┴────────────┐
                      │   TypeScript Typing    │  (Zero Type Errors)
                      │ Web & Mobile Compiles  │
                      └────────────────────────┘
```

---

## 2. Running Test Suites

### A. Backend Pytest Suite
Runs 68 unit, integration, and security tests against an isolated SQLite test database:

```bash
cd services/api
source .venv/bin/activate
pytest -v ../../tests/
```

### Coverage Includes:
- **Authentication:** OTP issuance, verification, JWT decoding, invalid token rejection, rate limiting.
- **Family Lifecycle:** Create family, join by invite code, member roster, role assignment.
- **Daily Family Pulse:** Health aggregation, privacy filtering, needs-attention generation.
- **Medications:** Scheduling, adherence logging (`TAKEN`/`MISSED`), stock decrement, escalation jobs.
- **Emergency SOS:** Triggering, multi-channel fan-out, acknowledgement, resolution with audit notes.
- **AI Companion:** Context awareness, Hindi intent parsing, tool loop execution, provider fallback.
- **Document Vault & RAG:** Boundary chunking, embedding generation, cosine similarity search, medication import.
- **GPS Location & Geofencing:** Coordinate updates, home geofence detection, proximity calculations.
- **Multi-Tenant Security:** Strict isolation between Family A and Family B; prevention of cross-family data leakage.

### B. Playwright Browser E2E Tests
Automated headless Chromium tests verifying the full frontend user experience:

```bash
cd apps/web
npx playwright test
```

### Critical End-to-End Specs:
1. `e2e/login.spec.ts`: Onboarding, phone OTP verification, and redirection to the family dashboard.
2. `e2e/medication.spec.ts`: Tab navigation, dose confirmation (`TAKEN`), toast notification, and stock update.
3. `e2e/sos.spec.ts`: Emergency SOS trigger, banner display, acknowledgement, and resolution modal with notes.

### C. TypeScript Type Compilation
Zero tolerance for TypeScript compiler errors:

```bash
# Web application
cd apps/web && npx tsc --noEmit

# Mobile application
cd apps/mobile && npx tsc --noEmit
```

---

## 3. Quality Gates for CI/CD
A build is considered green only when:
1. `pytest` passes with 100% success rate (0 failures).
2. `npx playwright test` passes all critical user journeys.
3. `tsc --noEmit` exits with status 0 on both `apps/web` and `apps/mobile`.
4. Tenant isolation tests pass with zero cross-tenant leakage.
