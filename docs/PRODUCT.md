# DOR Product Specification

> **“दूरियों के पार, अपनों से जुड़ी एक डोर.”**
> *Bridging distances, connecting generations.*

---

## 1. Product Vision & Mission
DOR is an intelligent **Family Presence Platform** designed for adult children living away from their aging parents in India. Unlike transactional emergency buttons or invasive nanny-cams, DOR fosters continuous emotional connection, health orchestration, and reliable safety without compromising parental independence or dignity.

---

## 2. Target Personas

### Persona A: The Aging Parent (Age 60–78)
- **Profile:** Meena Sharma, 68, living in Bhubaneswar. Tech-comfortable with WhatsApp and voice notes, but overwhelmed by complex multi-step mobile apps.
- **Pain Points:** Forgetting medication schedules, feeling isolated, fearing being a burden to children, managing multiple doctors and paper prescriptions.
- **Needs:** Single-tap voice interaction, large high-contrast typography, zero cognitive overhead, reassurance that children are kept informed without being surveilled.

### Persona B: The Remote Adult Child (Age 24–40)
- **Profile:** Anika Sharma, 28, Senior Product Engineer living in Bengaluru. High-pressure job, daily anxiety regarding parents' health and daily routine.
- **Pain Points:** Distance-induced helplessness, sporadic WhatsApp check-ins that only yield superficial "everything is fine" answers, delayed awareness of medical issues.
- **Needs:** Ambient daily summary (**Family Pulse**), real-time medication adherence tracking, immediate emergency alert fan-out, shared family timeline.

---

## 3. Core Differentiators

| Traditional Solutions | Invasive Surveillance (Cams/Trackers) | **DOR Family Presence Platform** |
| :--- | :--- | :--- |
| Disconnected point solutions (med box, pill tracker, WhatsApp) | Violates parental privacy, creates tension | Non-invasive, consent-driven connection |
| Manual, anxiety-inducing reminder calls | Constant live video feeds | Dynamic aggregated **Family Pulse** |
| Fragmented paper prescriptions | No medical intelligence | Document OCR + Semantic RAG Vault |
| Panic buttons prone to false triggers | Rigid tracking | 3-Second Hold Haptic SOS with escalation |

---

## 4. Key Product Pillars & Features

### A. Family Pulse (Ambient Intelligence)
A single aggregated daily summary card updated continuously in real-time from active family events:
- **Health & Adherence:** Morning & evening medication status.
- **Appointments:** Upcoming hospital and clinic visits with specialists.
- **Home & Environment:** Smart monitoring and ambient environmental indicators.
- **Needs Attention:** Actionable card highlighting high-priority tasks (e.g. prescription refills, unpaid bills).

### B. Prescription & Medication Management
- Scheduling with flexible frequencies (OD, BD, TDS, SOS).
- Stock level tracking with automated decrement on confirmation.
- Adherence logging (`TAKEN`, `MISSED`, `SKIPPED`).
- Escalation engine notifying children if critical doses remain unconfirmed.

### C. Emergency SOS Lifecycle
- **Native Mobile Trigger:** 3-second accidental-press hold guard with haptic feedback (`expo-haptics`).
- **Dashboard Banner:** Sticky, pulsing broadcast across family web dashboards.
- **Multi-channel Fan-out:** Push notifications, SMS, WhatsApp fallback, and IVR voice escalation.
- **State Machine:** `ACTIVE` -> `ACKNOWLEDGED` -> `RESOLVED` with mandatory audit notes.

### D. DOR AI Voice Companion
- Real-time conversational interface in **Hindi, English, and Hinglish**.
- Grounded in the family's actual database (medicines, appointments, contacts).
- Capable of triggering functional tools: recording taken doses, scheduling alerts, initiating calls.
- Strict medical safety guardrails prohibiting disease diagnosis.

### E. Personal Family Document Vault (RAG)
- Medical prescription and lab report upload (PDF, PNG, JPG).
- Automated OCR extraction extracting doctor names, diagnosis, and drug lists.
- Boundary-aware text chunking and vector embeddings (`pgvector` / cosine similarity).
- Strict multi-tenant isolation ensuring confidential records never leak across families.

### F. Privacy Center (Anti-Surveillance)
- Parents control granular visibility permissions per child: `HEALTH`, `MEDICATION`, `LOCATION`, `DOCUMENTS`, `FINANCIAL`.
- "Pause Sharing" master switch for temporary total privacy.
- Complete audit logging of who viewed what medical records.

---

## 5. Tata Ecosystem Integration Opportunities
- **Tata 1mg:** Direct prescription refill fulfillment and lab test bookings from DOR Document Vault.
- **Tata Digital / Neu:** Unified family loyalty benefits, home utility payments, and health insurance integration.
- **Tata AIG:** Health insurance policy vault, emergency claim assistance, and wellness tracking incentives.
- **Tata Motors / Mobility:** Scheduled emergency and routine hospital cab transport for senior citizens.
