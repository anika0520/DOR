# DOR Privacy Charter: Non-Invasive Family Presence

> **“We help you stay connected, not watch over you.”**

DOR is built on the fundamental ethical premise that caring for aging parents must never devolve into surveillance, infantilization, or erosion of dignity.

---

## 1. Core Privacy Tenets

### 1. Consent-Driven Visibility
Parents possess sovereign control over their data. By default, parents decide which modules are shared with each child or caregiver.

### 2. Granular Module Permissions
Visibility is not an all-or-nothing toggle. Parents can selectively configure access for:
- **Health Data:** Medical conditions, allergies, vital measurements.
- **Medication Adherence:** Schedules, taken/missed dose logs.
- **Location:** Live coordinates vs. high-level geofence state (Home / Away).
- **Documents:** Medical records, prescriptions, and financial invoices.

### 3. The "Pause Sharing" Kill Switch
Parents can temporarily freeze all data sharing to remote family members with a single tap. While paused, children see a respectful status: *"Sharing paused by parent"*, without causing false emergency alarms.

### 4. No Hidden Surveillance
- No covert camera streaming or audio eavesdropping.
- Microphone recording only activates on explicit user tap-to-talk (Ask DOR, voice notes, Family Voice recording).
- **Family Voice:** a voice is recorded only by its owner after explicit, versioned consent; recordings are encrypted at rest, audible only to the owner and parents, and erased (server, provider and phone cache) when consent is withdrawn. Custom voice synthesis is off unless separately enabled and separately consented to. See [FAMILY_VOICE.md](FAMILY_VOICE.md).
- **Location** is the parent's own switch (Parent Mode → Display & language, or the phone's Settings screen). Off by default for new parents; turning it off erases the stored position and the server refuses further reports. Children can set the *home area* but can never switch sharing on. Position is only read while DOR is open (no background tracking); SOS asks separately each time.
- **"Active today"** is a soft signal from any parent interaction (opening DOR, a dose, a message, a check-in, a reading). It carries no location and no duration, and disappears for a child whose sharing is fully paused.
- **Health readings** follow the HEALTH permission: paused HEALTH hides readings, trend alerts, their timeline entries and their notifications.

---

## 2. Data Retention & Deletion
- **Account Deletion:** Users may delete their profile and remove all associated health history upon request.
- **Encrypted Storage:** Personal documents and extracted entities are encrypted at rest and in transit.
- **Audit Logs:** An immutable audit log records every instance where medical documents or emergency details are accessed.
