# DOR Architecture Decision Records (ADR)

This document captures key technical, architectural, and design decisions made throughout the evolution of the DOR platform.

---

## ADR-001: Monorepo Codebase Structure
- **Status:** Accepted
- **Context:** DOR includes web, mobile, core API, and background workers sharing common domain concepts (roles, events, data models).
- **Decision:** Use a single monorepo (`apps/web`, `apps/mobile`, `services/api`, `services/workers`, `infra/`).
- **Consequence:** Simplifies coordinated cross-service changes, unified Git history, and centralized end-to-end testing.

---

## ADR-002: Dual Database Strategy (SQLite Locally, PostgreSQL + pgvector in Production)
- **Status:** Accepted
- **Context:** Developers and automated CI runners need immediate, zero-dependency local execution, while production requires robust vector search and concurrency.
- **Decision:** Support SQLite with WAL mode locally and PostgreSQL with `pgvector` in production through SQLAlchemy 2 ORM abstraction.
- **Consequence:** 68 backend tests run in under 2 seconds without requiring an external database daemon, while production benefits from pgvector indexing.

---

## ADR-003: Multi-Tiered AI Fallback (Gemini / OpenAI -> Deterministic Local Engine)
- **Status:** Accepted
- **Context:** Cloud LLMs can fail due to network outages, API quota exhaustion, or latency spikes. Older adults cannot experience broken interfaces during medical queries.
- **Decision:** Implement a three-tier fallback: Google Gemini 1.5 Flash -> OpenAI GPT-4o -> Local deterministic regex and database query engine.
- **Consequence:** DOR's voice and AI companion remains functional even during cloud API outages.

---

## ADR-004: 3-Second Hold Guard with Haptic Feedback for Mobile SOS
- **Status:** Accepted
- **Context:** Older adults frequently trigger accidental panic alarms with single-tap buttons, causing severe unnecessary anxiety for remote children. Conversely, complex multi-step dialogs are dangerous during genuine emergencies.
- **Decision:** Implement a 3-second continuous press-and-hold requirement with progressive tactile haptics (`expo-haptics`) and animated visual progress circle.
- **Consequence:** False alarms are virtually eliminated while genuine emergencies remain effortless to trigger.

---

## ADR-005: Boundary-Aware Document Chunking & Semantic Search
- **Status:** Accepted
- **Context:** Medical prescriptions and diagnostic reports contain discrete medication sections, doctor advice, and clinical notes that should be individually retrievable.
- **Decision:** Implement overlapping boundary-aware chunking with cosine similarity search and fallback to keyword matching.
- **Consequence:** Prescriptions can be queried semantically (e.g. *"cardiology"*, *"blood pressure medicine"*) with high precision.

---

## ADR-006: Server-Side Tenant Isolation via Dependency Injection
- **Status:** Accepted
- **Context:** Multi-family privacy is paramount. Hiding elements on the frontend is insufficient.
- **Decision:** Enforce family membership validation (`auth.verify_family_access`) in FastAPI dependencies (`deps.py`) on every family-scoped route.
- **Consequence:** Direct unauthorized API attempts immediately yield HTTP 403 Forbidden.
