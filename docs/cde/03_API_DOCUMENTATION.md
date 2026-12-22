# 03. GBS Central Developer Ecosystem — API Documentation

**Base URL (Production):** `https://gbs-motor-vehicle-system.onrender.com/api/v1`  
**Authentication:** `Authorization: Bearer <accessToken>` (15-minute Central Control JWT) + `HttpOnly; SameSite=Strict` rotating refresh cookie  
**Response Envelope:** `{ "success": true, ... }` or `{ "success": false, "error": { "code": "...", "message": "..." } }`

---

## 1. Layer A Central Control Plane (`/api/v1/central-control/*`)

| Module | Base Path | Key Endpoints |
|---|---|---|
| **Identity & Sessions** | `/central-control/identity` | `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`, `GET /sessions`, `DELETE /sessions/:id`, `POST /recovery-codes/regenerate`, `GET /oidc/status` |
| **Camera & Passkeys** | `/central-control/verification` | `POST /camera-quality/evaluate`, `POST /passkeys/register/challenge`, `POST /passkeys/register/verify`, `POST /passkeys/authenticate/challenge`, `POST /passkeys/authenticate/verify`, `POST /step-up/verify` |
| **Governance & Secrets** | `/central-control/governance` | `PATCH /identities/:id/role`, `PATCH /identities/:id/status`, `GET/POST /dual-approvals`, `POST /dual-approvals/:id/decide`, `GET/POST /secrets`, `POST /secrets/:id/rotate` |
| **System Registry** | `/central-control/registry` | `GET/POST /systems`, `GET /systems/:systemId`, `GET /systems/:systemId/sdk-manifest`, `GET /integration-plan`, `POST /systems/:systemId/verify-handshake`, `POST /systems/:systemId/credentials`, `POST /systems/:systemId/credentials/rotate`, `DELETE /credentials/:id`, `POST /systems/:systemId/verify-technical`, `POST /systems/:systemId/verify-security`, `POST /systems/:systemId/approve-production` |
| **Global Tenants** | `/central-control/tenants` | `GET/POST /`, `GET /:tenantId`, `POST /:tenantId/review`, `POST /:tenantId/approve`, `POST /:tenantId/activate`, `POST /:tenantId/continuity-token` |
| **Signed Commands** | `/central-control/commands` | `GET /`, `POST /execute`, `GET /:commandId`, `POST /verify-envelope` (all 14 authorized operations) |
| **Intrusion & SOC** | `/central-control/soc` | `GET/PUT /policy`, `GET/POST /signals`, `GET /incidents`, `POST /incidents/:id/investigate`, `POST /incidents/:id/evidence`, `POST /emergency-lockdown` |
| **Pricing & Payments** | `/central-control/billing` | `POST /payments/verify-callback` (public HMAC-verified webhook), `GET /providers`, `GET/POST /plans`, `POST /plans/:id/approve`, `POST /quote`, `GET/POST /agreements`, `GET/POST /invoices`, `POST /invoices/evaluate-overdue`, `GET/POST /payments/initiate`, `POST /payments/:txId/settle`, `POST /payments/:txId/activate-subscription`, `GET /receipts` |
| **Licensing & Branding** | `/central-control/licensing` | `GET/POST /licenses`, `POST /verify`, `POST /licenses/:id/revoke`, `GET/POST /branding/requests`, `POST /branding/requests/:id/decide`, `GET /branding/:tenantId` |
| **Currency & Languages** | `/central-control/localization` | `GET/POST /currencies`, `GET/POST /rates`, `POST /convert`, `GET /languages`, `GET/PUT /translations`, `GET/PUT /tenants/:id/locale` |
| **Tenant Mapping** | `/central-control/mapping` | `GET /provider`, `GET /tenants`, `GET /tenants/:tenantId`, `PUT /tenants/:tenantId/location`, `POST /tenants/:tenantId/verify` |
| **Conferencing Centre** | `/central-control/conferencing` | `GET /infrastructure`, `GET/POST /rooms`, `POST /rooms/:id/token`, `POST /rooms/:id/admit`, `POST /rooms/:id/controls`, `POST /rooms/:id/remove`, `POST /rooms/:id/terminate` |
| **Policies & Gmail** | `/central-control/communications` | `GET/POST /policies`, `GET /policies/:policyId`, `GET /policies/tenant/:tenantCode`, `POST /policies/:policyId/acknowledge/:tenantCode`, `GET/POST /notifications`, `GET /gmail-oauth/status`, `POST /gmail-oauth/connect`, `POST /gmail-oauth/revoke` |
| **Audit & Monitoring** | `/central-control/observability` | `GET/POST /audit`, `GET /audit/verify-integrity`, `GET /audit/export`, `GET /monitoring/dashboard`, `POST /monitoring/probe-host`, `POST /monitoring/snapshots`, `POST /monitoring/alerts/:alertId` |
| **Backup, DR & Releases** | `/central-control/dr` | `GET /vault-status`, `GET/PUT /policies/:systemId`, `GET/POST /backups`, `POST /backups/:id/verify`, `GET/POST /restore-drills`, `GET/POST /deployments`, `POST /deployments/:id/approve`, `POST /deployments/:id/mark-deployed`, `POST /deployments/:id/rollback` |

## 2. Layer B Signed Integration Adapter (`/api/v1/integration-adapter/*`)
- `GET /api/v1/integration-adapter/manifest` — Public secret-free adapter capability manifest.
- `POST /api/v1/integration-adapter/handshake` — Signed HMAC-SHA256 `HANDSHAKE` probe with nonce replay protection.
- `POST /api/v1/integration-adapter/commands/receive` — Independently verifies HMAC-SHA256 signature, systemId, TTL, nonce, SQL-block & Layer B 13-state rules before mutating `public.tenants` / `subscriptions` / `user_sessions`.
- `POST /api/v1/integration-adapter/tenants/sync-status` — Signed live operational tenant status synchronization.

## 3. Rate Limiting & OWASP Headers
- Global API limiter: `300 req / 15 min / IP`; Auth limiter: `25 req / 15 min / IP`; Demo creation limiter: `10 req / 15 min / IP`.
- All responses emit `Content-Security-Policy`, `Strict-Transport-Security` (production), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
