# DOR Architecture

## 1. System Overview

DOR is a family orchestration platform designed to seamlessly connect remote families with health, safety, home assistance, and trusted human support. The architecture prioritizes reliability, real-time updates, strict privacy boundaries, and intelligent automation.

## 2. Monorepo Structure

The project is structured as a monorepo to promote code reuse and maintain a consistent domain model across clients and backend services.

```
dor/
├── apps/
│   ├── mobile/         # Expo SDK 57 parent app (React Navigation, expo-notifications/audio/location)
│   └── web/            # Next.js 16 app: sign-in, family setup, child dashboard (/dashboard), parent app (/parent)
├── services/
│   ├── api/            # Python FastAPI core backend
│   └── workers/        # Python background workers (Celery/ARQ) for async tasks
├── packages/
│   ├── ui/             # Shared UI components (React/React Native)
│   ├── types/          # Shared TypeScript type definitions
│   └── config/         # Shared configuration (ESLint, Prettier, TSConfig)
├── infra/              # Infrastructure as Code (Terraform/Docker)
├── docs/               # Architecture, API, and Product documentation
└── scripts/            # Utility scripts for database seeding, migrations, etc.
```

## 3. Technology Stack

### Client Applications
*   **Mobile (Parent):** Expo SDK 57, React Native 0.86, TypeScript, React Navigation (tabs + stack), StyleSheet design tokens (`src/theme.ts`), expo-notifications (local voice alarms), expo-audio (recording/playback), expo-file-system (offline cache + outbox), expo-location (SOS consent), expo-secure-store (session).
*   **Web (Child dashboard & Parent app):** Next.js 16 (App Router, client components), React 19, Tailwind CSS 4 design tokens in `globals.css`, lucide icons, self-hosted variable fonts. Data via `src/lib/api.ts` + `useResource` (localStorage cache for offline viewing) and a WebSocket live-refresh hook; the dashboard is split into section modules under `src/components/dashboard/`.
*   **Family Voice Alarm:** see [FAMILY_VOICE.md](FAMILY_VOICE.md).

### Backend Services
*   **API Framework:** Python, FastAPI, Pydantic (Validation), SQLAlchemy (ORM).
*   **Database:** PostgreSQL (with `pgvector` for AI similarity search).
*   **Caching & Queues:** Redis (for session caching, rate limiting, and background task queues).
*   **Background Jobs:** Celery or ARQ for handling event processing, notifications, and scheduled tasks (e.g., medication reminders).

### Infrastructure & BaaS (Backend-as-a-Service)
*   **Supabase:** Utilized for core infrastructure to accelerate development:
    *   Authentication (OTP, secure sessions)
    *   Managed PostgreSQL + pgvector
    *   Object Storage (Prescriptions, Voice Notes, Documents)
    *   Realtime (WebSocket subscriptions for family pulse and emergency tracking)

### AI Architecture
*   **Orchestration:** LangGraph (for stateful multi-agent workflows).
*   **RAG (Retrieval-Augmented Generation):** pgvector for storing document and timeline embeddings.
*   **Voice Processing:** External Speech-to-Text (STT) and Text-to-Speech (TTS) APIs (e.g., OpenAI Whisper, Google Cloud Speech) with support for Indian regional languages.
*   **LLM Provider:** OpenAI or Google Gemini for intent detection, summarization (Daily Pulse), and conversational AI.

## 4. Event-Driven Architecture

To decouple services and support complex workflows (like the Smart Alert Engine), DOR uses an event-driven model.

**Event Structure Example:**
```json
{
  "event_id": "uuid",
  "event_type": "MEDICATION_MISSED",
  "family_id": "uuid",
  "actor_id": "uuid",
  "timestamp": "ISO-8601",
  "metadata": {
    "medication_id": "uuid",
    "schedule_id": "uuid"
  }
}
```

**Workflow Example (Smart Alert):**
1. `MedicationMissedEvent` is published to the Redis queue.
2. The `Smart Alert Worker` consumes the event.
3. It checks the parent's acknowledgement status.
4. If unresolved, it schedules a secondary push notification to the parent.
5. If still unresolved after X minutes, it publishes a `FamilyEscalationEvent`.
6. The Notification service sends an alert to the configured Child.

## 5. Security & Privacy

*   **Authentication:** JWT-based stateless authentication via Supabase Auth.
*   **Authorization:** Role-Based Access Control (RBAC) enforced via FastAPI dependencies.
*   **Row-Level Security (RLS):** Implemented at the database level (Supabase) to ensure families can only access their own data.
*   **Privacy Matrix:** A dynamic consent system where relationships dictate exactly which modules (Health, Location, Financial) a family member can access.

## 6. Deployment Strategy

*   **API:** Containerized via Docker, deployable to AWS ECS/EKS, Google Cloud Run, or Render.
*   **Web:** Deployed to Vercel or AWS Amplify.
*   **Mobile:** Deployed via Expo Application Services (EAS) for seamless OTA (Over-The-Air) updates and app store submissions.
*   **Database:** Managed Supabase instance (AWS backbone).
