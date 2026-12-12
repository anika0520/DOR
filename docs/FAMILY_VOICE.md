# Family Voice Alarm

Familiar voices for everyday reminders — designed so parents feel accompanied, not monitored.

## How a reminder sounds
1. **Alarm tone** (Chime, Bell or Soft — bundled, generated in-house).
2. **The family member's own recorded phrase**, e.g. *"Maa, it's time for your medicine. Please take it!"*
3. **The phone's ordinary speech voice** for variable details ("Metformin 500 mg, 9:00 PM"). The UI always labels this as the phone's voice.

If an administrator has enabled consented voice synthesis **and** the voice owner opted in separately, the whole personalised sentence is spoken in their custom voice instead. DOR never presents a generic voice as a relative's voice.

If a recording is unavailable (offline first run, consent withdrawn, voice switched off) the reminder still rings: tone + phone voice, with the reason shown.

## Consent & data protection
| Rule | Where enforced |
|---|---|
| A profile is created only by the person whose voice it is, after agreeing to the versioned consent statement | `POST /voice/profiles` (422/409 otherwise) |
| Only the voice owner can upload audio or enable synthesis (parents and siblings get 403) | `routers/family_voice.py` |
| Synthesis needs `VOICE_CLONING_ENABLED`, a provider key and a second, separate consent; only DOR's own reminder templates are ever rendered | `voice_synthesis.py`, `POST /voice/alarm-plan/render` |
| Recordings encrypted at rest (Fernet: AES-CBC + HMAC), served with `Cache-Control: private, no-store` | `voice_vault.py` |
| Recordings audible only to the owner and parents; never anonymous | `GET /voice/clips/{id}/audio` |
| Withdrawing consent overwrites and deletes every recording and generated clip, deletes the provider voice, detaches the voice from all alarm settings; the phone deletes its cached copy at the next sync | `POST /voice/profiles/{id}/revoke-consent`, `voice/cache.ts` |
| Parents can switch a voice off, rename it or remove it (deletes audio) | `PATCH`/`DELETE /voice/profiles/{id}` |
| Every consent, upload, deletion and synthesis change is in the parent's access history | `audit_logs` |

## Scheduling on the phone (`apps/mobile/src/voice`)
- The API returns a 48-hour **plan** at absolute UTC instants; the phone schedules one local notification per ring (first ring + configurable repeats) with stable identifiers `dor-voice:{key}:{ring}`, so re-syncs never duplicate alarms. Changed settings reschedule only what changed.
- Works with the app in the background or closed (OS local notifications with a bundled tone; action buttons **Done / Snooze / Dismiss**). Opening the notification, or receiving it in the foreground, opens the full-screen alarm that plays the familiar voice. *Platform limit:* a closed app cannot play a downloaded recording from a notification on its own, so the familiar voice plays when the alarm is opened.
- Plans and voice clips are cached on the device; offline the cached plan is used and answers (dose taken, events) go to an idempotent outbox.
- Quiet hours are evaluated in the phone's **current** time zone: family/check-in reminders wait until quiet hours end; medicine and appointment reminders still ring once, softly. A time-zone change triggers a re-check; alarm instants never shift.
- iOS's 64 pending-notification limit is respected (nearest 60 rings).
- Escalation: if the last ring passes without a response and the parent allowed it, an `ESCALATED` event notifies children once (medicine names are hidden from members without medicine access). Missed doses are also still escalated server-side by the existing job.
- Emergency SOS is a separate flow and never waits on voice generation.

## API
See [API.md § Family Voice](API.md#10-family-voice-alarm).
