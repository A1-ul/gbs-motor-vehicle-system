# 12. Controlled Deployment Manual

**Exclusive Cloud Hosting Policy:** **Render ONLY** (Web Service `gbs-motor-vehicle-system`, ID `srv-dchiillg1s2s73ert8ug`, Oregon region, `https://gbs-motor-vehicle-system.onrender.com`) + External **Neon PostgreSQL 18** (`neondb` production + `gbs_demo` isolated demo).  
**Source Repository:** `https://github.com/A1-ul/gbs-motor-vehicle-system` (`main` branch).

---

## 1. Three-Environment Governance Model
1. **DEVELOPMENT:** Local Windows/Linux developer workstation (`APP_ENV=DEVELOPMENT`, local PostgreSQL `gbs_uimdes` + `gbs_uimdes_demo`, `npm run dev` with `node --watch`).
2. **STAGING:** Isolated staging service/branch configured with `APP_ENV=STAGING` and dedicated staging database for pre-production migration and restore drills.
3. **PRODUCTION:** Exclusive Render service (`APP_ENV=PRODUCTION`, `NODE_ENV=production`) connected to Neon PostgreSQL `neondb` (`DATABASE_URL`, `sync: false`) and isolated Demo DB (`DEMO_DATABASE_URL`, `sync: false`).

## 2. Controlled Staged Release Rules (`Migration 026`)
- **Zero Bulk Unverified Pushes:** `POST /api/v1/central-control/dr/deployments` strictly rejects `targetAllSystems: true` (`400 BULK_DEPLOYMENT_FORBIDDEN`). Each GBS system deploys independently.
- **Zero Untested Deployments:** Creating a release with `testsPassed: false`, `migrationValidated: false`, or `rollbackPlanVerified: false` is blocked (`400 RELEASE_PRECHECKS_INCOMPLETE`).
- **Explicit Owner Approval:** Production releases require `DEVELOPER_OWNER` approval (`POST /deployments/:id/approve`) before rollout, post-deploy health check verification (`POST /deployments/:id/mark-deployed`), and one-step audited rollback (`POST /deployments/:id/rollback`).

## 3. Required Runtime Environment Variables (Never Commit Values)
- **Core:** `NODE_ENV=production`, `APP_ENV=PRODUCTION`, `DATABASE_URL`, `DEMO_DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DEVELOPER_JWT_SECRET`, `ENCRYPTION_KEY`.
- **Permanent Developer Identity:** `DEVELOPER_EMAIL=gabosei48@gmail.com`, `DEVELOPER_INITIAL_PASSWORD` (managed exclusively in Render Environment Variables).
- **Pool Tuning:** `PG_POOL_MAX`, `PG_STATEMENT_TIMEOUT_MS`, `APP_INSTANCE_COUNT`.
- **Optional External Adapters (Truthfully `UNCONFIGURED` when absent):** `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `SMTP_HOST/USER/PASS`, `ARKESEL_API_KEY`, `GOOGLE_MAPS_API_KEY`, `GMAIL_OAUTH_CLIENT_ID/SECRET`, `WEBRTC_SFU_URL`, `TURN_SERVER_URL`, `OFFSITE_BACKUP_S3_BUCKET`, `GEMINI_API_KEY`.

## 4. Pre-Deploy & Post-Deploy Verification Commands
1. `npm test` (all 68 Jest suites must pass)
2. `npm run startup:verify` (must output `STARTUP STATUS: VERIFIED_READY`)
3. `npm run deploy:report` (verifies `migrations=26`, `pairedRollback=true`, `errors=0`)
4. Push to `main` → verify GitHub Actions CI `success` → run `node scripts/deploy-report.js --live-url https://gbs-motor-vehicle-system.onrender.com` and live health/OWASP header probe.
