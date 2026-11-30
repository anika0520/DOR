# DOR Security Architecture & Enforcement

DOR handles sensitive medical data, elderly emergency requests, and private family communications. Security is enforced through multi-layered defense in depth.

---

## 1. Authentication & Session Management
- **Phone OTP Verification:** 6-digit numeric OTP with rate limiting on login endpoints (`POST /auth/login` and `POST /auth/verify`).
- **Cryptographic JWT:** Signed with HMAC-SHA256 (`HS256`) using a cryptographically secure 256-bit secret key.
- **Payload Claims:**
  - `sub`: User UUID
  - `role`: Role (`PARENT`, `CHILD`, `FAMILY_MEMBER`, `ADMIN`)
  - `family_id`: Verified Family UUID
  - `exp`: 30-day token lifetime with explicit expiration validation
- **Mobile Session Persistence:** Token storage in iOS Keychain and Android Keystore via `expo-secure-store`.

---

## 2. Multi-Tenant Authorization & Zero Data Leakage
- **Server-Side Verification:** Every family resource endpoint verifies that the calling user possesses an active `family_members` association with the requested `family_id`.
- **Dependency Guard (`deps.py`):**
  ```python
  def verify_family_access(user: models.User, family_id: str, db: Session) -> bool:
      if not is_family_member(user, family_id, db):
          raise HTTPException(
              status_code=status.HTTP_403_FORBIDDEN,
              detail="You are not authorized to access this family's data",
          )
      return True
  ```
- **Isolated RAG Namespaces:** All document chunk embeddings and vector similarity queries are strictly filtered by `family_id == ctx.family_id`. It is mathematically impossible for documents from Family A to enter Family B's search index.

---

## 3. Parent Consent & Privacy Matrix
- Parents retain sovereign control over data sharing.
- Granular permission matrix per family member across modules:
  - `HEALTH` (Vitals, conditions, clinic notes)
  - `MEDICATIONS` (Prescription schedules, adherence logs)
  - `LOCATION` (Live GPS coordinates, geofence status)
  - `DOCUMENTS` (Prescriptions, lab reports, insurance)
  - `FINANCIAL` (Concierge invoices, service payments)
- **Master Kill Switch:** "Pause Sharing" button allows a parent to temporarily freeze all child visibility with a single tap.

---

## 4. Input Validation & Safe File Handling
- **Pydantic v2 Strict Types:** All API payloads pass schema validation with strict bounds (e.g. coordinates bounded to [-90, 90] and [-180, 180]).
- **Magic Number File Sniffing:** Uploaded files are inspected by byte header sniffing (`%PDF`, `\x89PNG`, `\xFF\xD8\xFF`) rather than trusting user-supplied `Content-Type` headers or file extensions.
- **Path Traversal Protection:** Files are stored in UUID-keyed directory structures with sanitized names to eliminate directory traversal risks (`../`).
- **File Size Caps:** Uploads strictly capped at 15 MB.

---

## 5. Security Testing & Verification
Automated test suite validates:
1. `test_tenant_isolation_and_cross_family_boundaries`: Asserts that Family B cannot access Family A pulse, medications, appointments, documents, location, or SOS.
2. `test_invalid_token_rejected`: Rejects forged, expired, and tampered JWT tokens.
3. `test_privacy_matrix_enforcement`: Asserts that withheld modules immediately return 403 or masked data.
