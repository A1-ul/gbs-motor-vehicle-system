# 16. Developer Operating Manual

**Authorized Owner:** `gabosei48@gmail.com`  
**Live Portal URL:** `https://gbs-motor-vehicle-system.onrender.com/login` → Blueprint `</> Developer Access` button → `/gbs-dev-portal`

---

## 1. Accessing the Central Developer Ecosystem
1. Navigate to the Main Login Page (`/login`).
2. Click the **`</> Developer Access`** button at the bottom of the Sign-In Card (labeled *For authorised developers only*).
3. Sign in with your permanent Developer Gmail (`gabosei48@gmail.com`) and permanent Developer Password (direct access — no 6-digit TOTP MFA required). The portal automatically initializes both Layer B (`/dev-control`) and Layer A (`/central-control`) developer sessions.
4. Clicking **Sign Out** from any dashboard or detail page always terminates the session and returns cleanly to `/login`.

## 2. Rotating / Setting the Permanent Developer Password on Live Render
Never store plaintext passwords in Git. To set or rotate the permanent developer password in production:
1. Log into the **Render Dashboard** and open service `gbs-motor-vehicle-system` (`srv-dchiillg1s2s73ert8ug`).
2. Open **Environment** → edit `DEVELOPER_INITIAL_PASSWORD` → click **Save Changes**.
3. On automatic restart, `scripts/init-developer.js` and `cde-identity.service.js` securely hash and synchronize the password into both `developer_accounts` (Layer B) and `cde_developer_identities` (Layer A).

## 3. Core Day-to-Day Developer Operations
- **System Registry & External GBS Products:** View all 7 products under `/central-control/registry/integration-plan`, issue/rotate/revoke independent HMAC-SHA256 keys, run signed handshakes (`verify-handshake`), and promote verified products to `ACTIVE_PRODUCTION`.
- **Onboarding & Tenant Lifecycle:** Review institutional applications, verify contact/payment evidence, approve & provision tenants, or execute signed lifecycle commands (`LOCK`, `UNLOCK`, `SUSPEND`, `REACTIVATE`, `RENEW`, `REVOKE_SESSION`, `CONTROLLED_DELETION`).
- **SOC & Intrusion Response:** Review automatic 2-failure early security warnings (always treated as monitoring signals, never presuming criminal intent), investigate incidents (`OPEN -> INVESTIGATING -> RESOLVED`), preserve SHA-256 evidence, and coordinate dual-approval emergency lockdowns when required.
- **Pricing, Payments & Licensing:** Manage multi-product pricing plans (existing tenant agreements are never silently altered), confirm 4-stage backend payment settlements, issue/verify/revoke canonical HMAC-SHA256 licenses, and approve tenant branding requests.
- **Global Operations:** Manage currencies/FX rates, multilingual packs (including RTL `ar-SA` and `tw-GH`), verified tenant HQ map locations, WebRTC conferencing rooms, targeted company policies, and revocable minimum-scope Gmail OAuth.
- **Audit, Monitoring & DR:** Verify hash-chain integrity (`GET /observability/audit/verify-integrity`), inspect live infrastructure & pool telemetry, verify off-site encrypted backups, execute periodic restore drills, and approve staged deployments.
