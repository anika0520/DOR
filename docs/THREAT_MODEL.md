# DOR Threat Model & Security Analysis

This threat model follows the **STRIDE** methodology (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege) tailored to DOR's family care architecture.

---

## 1. Threat Analysis & Mitigations

### A. Spoofing Identity
- **Threat:** Malicious actor attempts to impersonate a family member or trigger false emergency alerts.
- **Mitigation:**
  - Phone numbers verified via one-time passwords (OTP).
  - Cryptographic JWT bearer tokens with expiration (`exp`).
  - Strict parent role verification required on location reporting (`POST /family/{id}/location`).

### B. Tampering with Data
- **Threat:** Unauthorized modification of medication dosages or injection of malicious files.
- **Mitigation:**
  - Pydantic v2 strict typing and bounds validation.
  - Server-side byte-level magic number validation on uploaded files (preventing executable uploads).
  - Database foreign key constraints and transactional atomic commits in SQLAlchemy.

### C. Repudiation
- **Threat:** User denies triggering or resolving an emergency SOS alert.
- **Mitigation:**
  - Immutable audit logs (`models.AuditLog`) capture `family_id`, `actor_id`, `action`, `resource_id`, and UTC timestamp.
  - SOS resolutions mandate explanatory resolution notes.

### D. Information Disclosure (Cross-Tenant Leakage)
- **Threat:** Child in Family A accesses health records or prescriptions belonging to Family B.
- **Mitigation:**
  - Dependency-level family membership verification (`auth.verify_family_access`) executed on every route.
  - RAG vector search queries strictly partitioned by `family_id`.
  - Automated integration test `test_tenant_isolation_and_cross_family_boundaries` verifies zero cross-family leakage.

### E. Denial of Service (DoS)
- **Threat:** Automated bot spams OTP generation or floods emergency SOS endpoints.
- **Mitigation:**
  - Rate limiting enforced on authentication endpoints via client IP / phone buckets.
  - Upload file size caps at 15 MB.
  - WebSocket connection limits per family.

### F. Elevation of Privilege
- **Threat:** Child user overrides parent's privacy settings or claims parent-only capabilities.
- **Mitigation:**
  - Role-based access control (RBAC) checks in FastAPI dependencies.
  - Privacy matrix modification restricted exclusively to the parent user.
