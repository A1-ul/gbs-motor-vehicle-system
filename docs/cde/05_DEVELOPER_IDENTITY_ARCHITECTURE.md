# 05. Developer Identity Architecture

**Permanent Developer Owner Email:** `gabosei48@gmail.com`  
**Owner Access Policy:** Direct permanent Gmail + Password access on `/gbs-dev-portal` (accessible via the Blueprint `Developer Access` button on `/login`), with **no 6-digit TOTP MFA friction** as mandated by the system owner, while preserving optional WebAuthn Passkeys, Hardware Security Keys, Recovery Codes, and Dual Approval for destructive operations.

---

## 1. Cryptographic & Session Architecture
- **Password Hashing:** `argon2id` (`backend/src/central_control/identity/cde-identity.service.js`) with seamless verification compatibility for existing `bcrypt` hashes during dual Layer A + Layer B synchronization (`scripts/init-developer.js`).
- **Runtime Secret Synchronization:** `DEVELOPER_EMAIL` and `DEVELOPER_INITIAL_PASSWORD` are supplied exclusively via runtime environment variables (`.env` locally, Render Environment Variables in production) and synchronized into both `developer_accounts` (Layer B) and `cde_developer_identities` (Layer A) on startup. Plaintext passwords are **never** stored in source code, Git commits, logs, or frontend bundles.
- **Short-Lived Access Tokens:** 15-minute JWTs signed with dedicated secret and scoped strictly to Central Control (`scope: 'CDE_DEVELOPER'`).
- **Rotating Refresh Cookies:** `HttpOnly`, `SameSite=Strict`, `Secure` (production) cookies hashed in `cde_developer_sessions`. Presenting an already-rotated refresh token triggers **reuse-attack detection**, revoking the entire session family and filing a SOC security signal.
- **Recovery Codes:** 8 single-use cryptographically random recovery codes stored strictly as one-way hashes in `cde_developer_recovery_codes`.
- **Google OIDC:** Truthfully reports `UNCONFIGURED` unless `GOOGLE_OIDC_CLIENT_ID` and `GOOGLE_OIDC_CLIENT_SECRET` are configured at runtime.

## 2. Five-Role Least-Privilege RBAC (`cde_developer_roles`)
1. `DEVELOPER_OWNER` — Supreme owner authority: production system approvals, pricing/release approvals, emergency lockdown, role assignment, dual-approval co-sign.
2. `SECURITY_ADMIN` — SOC incident investigation, security verification gates, credential revocation, audit compliance.
3. `SYSTEM_ADMIN` — Technical verification gates, credential rotation, backup/restore drills, staged release preparation.
4. `BILLING_ADMIN` — Pricing plan creation/approval, invoicing, 4-stage payment settlement verification.
5. `AUDITOR` — Read-only compliance inspection across audit ledger, monitoring, and locations (with sensitive contact fields automatically redacted).

## 3. Anti-Abuse & Dual Approval Safeguards
- **Anti-Self-Promotion:** No developer may promote their own role.
- **Sole-Owner Lockout Guard:** The last active `DEVELOPER_OWNER` cannot be demoted or deactivated.
- **Dual Approval (`cde_dual_approval_requests`):** Destructive operations (`CONTROLLED_DELETION`, `REVOKE_LICENSE`, `EMERGENCY_LOCKDOWN`, production recovery) require a distinct approver (`requester_id <> approver_id`), payload SHA-256 hash binding (preventing bait-and-switch), and single-use consumption.
