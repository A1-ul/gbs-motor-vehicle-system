# 08. Signed Command Orchestration Documentation

**Modules:**
- Layer A Issuer: `backend/src/central_control/commands/cde-commands.service.js` (`/api/v1/central-control/commands/*`)
- Canonical SDK: `backend/src/central_control/registry/gbs-integration.sdk.js`
- Layer B Executor: `backend/src/integration_adapter/layer-b-adapter.service.js` (`/api/v1/integration-adapter/*`)

---

## 1. All 14 Authorized Central Operations
1. `LOCK` — Transitions Layer B operational tenant to `LOCKED` (`is_locked = TRUE`, records `lock_reason`).
2. `UNLOCK` — Transitions `LOCKED` tenant back to `ACTIVE_PAID` (blocked by Layer B `409 LAYER_B_POLICY_VIOLATION` if tenant is not locked).
3. `SUSPEND` — Transitions tenant to `SUSPENDED`.
4. `REACTIVATE` — Restores `SUSPENDED`/`TRIAL_EXPIRED`/`GRACE_PERIOD`/`LOCKED` tenant to `ACTIVE_PAID`.
5. `RENEW` — Extends `subscriptions.subscription_end_at` by validated `validDays` (1..3650) and activates tenant.
6. `CHANGE_LICENSE` — Updates active digital license tier/scope.
7. `REVOKE_LICENSE` — Revokes digital license (**Dual Approval required**).
8. `APPROVE` — Approves pending tenant onboarding application.
9. `REJECT` — Rejects pending tenant onboarding application with recorded reason.
10. `REQUEST_CORRECTIONS` — Returns application for applicant corrections.
11. `REQUEST_MAINTENANCE` — Queries/coordinates controlled product maintenance window.
12. `REVOKE_SESSION` — Immediately revokes all active Layer B `user_sessions` for the tenant.
13. `REVOKE_INTEGRATION_CREDENTIAL` — Immediately revokes compromised per-system signing credential.
14. `CONTROLLED_DELETION` — Safeguarded controlled deletion (**Dual Approval required**).

## 2. Signed Envelope Format & Security Controls
Every command envelope carries:
- `commandId`, `developerId`, `systemId`, `tenantId`, `operation`, `permissionScope`, `issuedAt`, `expiresAt`, `nonce`, `idempotencyKey`, `approvalReference`, `payload`.
- Signed via **HMAC-SHA256** over canonical deterministic JSON using the target product's independent active signing secret.

| Defense | Rejection Code |
|---|---|
| Unsigned request | `400 UNSIGNED_COMMAND_REJECTED` |
| Forged/tampered HMAC signature | `403 INVALID_COMMAND_SIGNATURE` |
| Target `systemId` mismatch | `403 SYSTEM_ID_MISMATCH` |
| Expired TTL (`expiresAt < NOW()`) | `410 COMMAND_EXPIRED` |
| Replayed `nonce` (atomic PostgreSQL insert) | `409 REPLAYED_COMMAND_REJECTED` |
| Arbitrary SQL keys (`sql`, `rawSql`, `ddl`, `statement`) | `400 ARBITRARY_SQL_FORBIDDEN` |
| Unapproved destructive op | `403 DUAL_APPROVAL_REQUIRED` |
| Violated Layer B local state-machine rule | `409 LAYER_B_POLICY_VIOLATION` |

## 3. Idempotency & Immutable Audit Trail
- Duplicate `idempotencyKey` returns the original recorded command result without re-executing side effects.
- Every Layer A dispatch and Layer B execution appends an entry to `cde_immutable_audit_ledger`.
