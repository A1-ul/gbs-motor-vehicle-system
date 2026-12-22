# 04. GBS Central Developer Ecosystem — Security Threat Model

**Methodology:** STRIDE (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege) across Layer A, Layer B, and External Integration Boundaries.

---

## 1. Threat Matrix & Implemented Controls

| Threat | Attack Scenario | Enforced Control in Production | Verification Suite |
|---|---|---|---|
| **Spoofing (Auth)** | Brute-force developer login or forged JWT | Argon2id password hashing, 15m JWT signed with dedicated secret, automatic SOC early warning after **2 failed attempts**, rate limiter (`25/15m`), ECDSA P-256 WebAuthn passkeys | `phase51`, `phase52`, `phase57`, `phase67` |
| **Spoofing (Commands)** | Rogue service sends unsigned or forged command to Layer B | HMAC-SHA256 canonical signature check, per-system independent secret, `systemId` check, `400 UNSIGNED_COMMAND_REJECTED`, `403 INVALID_COMMAND_SIGNATURE` | `phase56`, `phase66` |
| **Tampering (Replay)** | Attacker replays a captured signed `LOCK`/`RENEW` envelope | Atomic PostgreSQL `INSERT ... ON CONFLICT DO NOTHING` on `cde_command_nonces` (`409 REPLAYED_COMMAND_REJECTED`) + strict `expiresAt` TTL (`410`) | `phase56`, `phase66` |
| **Tampering (Payments)** | Attacker sends `{ frontendSuccess: true }` or alters amount | Strict 4-stage backend verification (`403 FRONTEND_PAYMENT_TRUST_FORBIDDEN`), HMAC provider webhook verification, amount/currency mismatch rejection | `phase58`, `phase67` |
| **Tampering (Licenses)** | Tenant modifies license payload or expiry | Canonical key-sorted `stableStringify` HMAC-SHA256 verification; forgery automatically creates `LICENSE_TAMPERING` SOC signal | `phase59`, `phase67` |
| **Tampering (Audit Logs)** | Compromised account tries `UPDATE`/`DELETE` on audit history | PostgreSQL `BEFORE UPDATE OR DELETE` trigger `trg_cde_immutable_audit_no_modify` + advisory-locked SHA-256 hash chain + integrity verifier | `phase64` |
| **Repudiation** | Disputed destructive command or emergency lockdown | Dual Approval (`requester <> approver`, payload-hash binding, single-use consumption) + immutable audit ledger entry with actor/IP/commandUid | `phase53`, `phase56`, `phase57`, `phase64` |
| **Information Disclosure** | Cross-tenant read via spoofed `X-Tenant-Id`, secret leak, or SSRF | 6-layer `tenant_id` scoping, SSRF private/metadata IP blocker (`169.254.169.254`, `127.0.0.1`, `10/8`, `file://`), zero plaintext secrets in tracked source/API manifests | `phase67`, `developer-commands` |
| **Privacy Abuse** | Covert webcam/mic capture, worker GPS stalking, raw face storage | Camera/mic covert surveillance payloads rejected (`400`), worker tracking rejected (`400`), `Permissions-Policy` restricts to `(self)`, zero raw face image persistence | `phase52`, `phase57`, `phase61`, `phase62` |
| **Denial of Service** | Concurrent request flood or PostgreSQL pool exhaustion | Bounded multi-instance pools (`pool-monitor.js`), leak guard, rate limiting, `5s` cached `maintenanceGuard`, verified 60-request burst with `0` 5xx & `0` pool leaks | `phase30`, `phase33`, `phase67` |
| **Elevation of Privilege** | Tenant JWT or non-owner developer attempting owner action or self-promotion | 5-role least-privilege RBAC, anti-self-promotion, sole-owner lockout guard, prototype pollution blocker (`400`), `DEVELOPER` forbidden inside Layer B `users` CHECK constraint | `phase53`, `phase67`, `database-migrations` |

## 2. Prohibited Patterns (Verified Absent)
- Zero hardcoded developer or Gmail passwords in tracked repository files.
- Zero `eval()` or `dangerouslySetInnerHTML` XSS sinks in `frontend/src/`.
- Zero arbitrary SQL execution payloads permitted over command orchestration or Layer B adapter (`400 ARBITRARY_SQL_FORBIDDEN`).
