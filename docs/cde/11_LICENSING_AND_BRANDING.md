# 11. Central Digital Licensing & Developer-Approved Tenant Branding Documentation

**Module:** `backend/src/central_control/licensing/cde-licensing.service.js` (`Migration 020`)  
**Endpoints:** `/api/v1/central-control/licensing/*`

---

## 1. Central Digital License Issuance & Cryptographic Verification
- Licenses are issued per global tenant & registered GBS system in `cde_digital_licenses` with explicit entitlements (`maxUsers`, `maxSeats`, `enabledModules`, `validFrom`, `validUntil`, `licenseTier`).
- **Deterministic Canonical Signing:** Because PostgreSQL `JSONB` re-sorts object keys on storage, all license payloads are canonicalized with recursive key-sorted `stableStringify()` before signing with **HMAC-SHA256**.
- **Tamper & Forgery Detection (`POST /licensing/verify`):**
  - Re-computes the canonical HMAC-SHA256 signature and compares via `crypto.timingSafeEqual`.
  - Detects forged keys, modified entitlements, expired licenses, and revoked licenses.
  - Automatically files a high-severity `LICENSE_TAMPERING` signal into the Phase 9 SOC (`cde_security_signals`).
- **Revocation Safeguard (`POST /licensing/licenses/:id/revoke`):** Requires a verified, unused Dual Approval token (`requester <> approver`) before revoking an active production license.

## 2. Developer-Approved Tenant Branding Governance
- Tenants may request institutional branding (`logoUrl`, `brandName`, `primaryColor`, `secondaryColor`, `supportContact`) via `cde_tenant_branding_requests`.
- **Anti-Impersonation Guard:** Automatically rejects branding requests attempting to impersonate GBS Company itself or another registered tenant (`403 BRANDING_IMPERSONATION_FORBIDDEN`).
- **Mandatory GBS Attribution:** Every approved tenant branding profile in `cde_tenant_branding_profiles` enforces immutable attribution (`Powered by GBS Company of Management Systems` — `mandatoryGbsAttribution: true`), which cannot be disabled by tenants.
- **Explicit Developer Approval:** Branding changes never take effect in production until reviewed and approved by an authorized Central Developer.
