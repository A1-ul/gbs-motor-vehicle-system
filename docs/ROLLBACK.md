# GBS UIMDES — Production Deployment, Safe Migration & Rollback Runbook (REQ-070)

This runbook defines the authoritative operational procedures for safe deployments, zero-data-loss schema migrations, instant application rollbacks, and authorized database recovery for **GBS Motor Vehicle System (`gbs-motor-vehicle-system`)**.

---

## 1. Non-Negotiable Production Data Safety Rules

1. **Additive Migrations Only:** Every production migration in `database/migrations/` MUST be additive (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`) and paired with a matching rollback script in `database/rollbacks/` (`00N_down.sql`).
2. **Deferrable Foreign Keys:** Every new table migration MUST convert its foreign keys to `DEFERRABLE INITIALLY IMMEDIATE` so atomic full-database backup restores never fail on table ordering.
3. **Never Reset Production Databases:** `DROP SCHEMA`, `TRUNCATE`, or database wipes are strictly forbidden on Neon production (`neondb`).
4. **Live vs. Demo Isolation:** Production runs on Neon `neondb` (`APP_ENV=PRODUCTION`); Demo Sandbox runs exclusively on isolated Neon `gbs_demo` (`DEMO_DATABASE_URL`). Never point `DATABASE_URL` at `gbs_demo` or vice versa.
5. **Service Scope Isolation:** Only touch Render service `gbs-motor-vehicle-system` (`srv-dchiillg1s2s73ert8ug`). NEVER modify, pause, restart, or delete other GBS Render services (`gbs-system`, `gbs-nsms`, `gbs-nsms-db`, `gbs-hospital-system`, `gbs-loan-system`, `gbs-loan-redis`).

---

## 2. Pre-Deploy Safety Checklist

Before any production schema or major code release:

1. **Verify CI Green:** Confirm GitHub Actions workflow `.github/workflows/ci-cd.yml` succeeded on `main` (PostgreSQL 18 migrations, `npm run startup:verify`, full Jest regression suite, frontend Vite build, and `npm run deploy:report`).
2. **Capture Persistent Encrypted Backup:**
   - In the Hidden Developer Control Center (`/gbs-dev-portal` → **Backups & Recovery**), trigger a `FULL` or `DATABASE` backup (`POST /api/v1/dev-control/backups`) and run **Verify Restore** (`POST /api/v1/dev-control/backups/:backupId/verify-restore`).
   - Confirm Neon's protected recovery branch `backup-pre-stage2-20261220` (`br-dark-bird-arohvf9c`, Auto-delete: `Never`) remains intact or create a fresh Neon branch snapshot before high-risk migrations.
3. **Confirm Secret Hygiene:** Never commit `.env`, database URLs, JWT secrets, Paystack/SMTP/Arkesel/Gemini keys, or developer passwords to Git.

---

## 3. Rollback Procedure A — Instant Application Code Rollback (Zero DB Impact)

Use this when a newly deployed release causes HTTP 500 errors, UI regressions, or boot failures without a bad database mutation.

### Option A1: Render Dashboard Instant Rollback (Fastest — ~30 seconds)
1. Open Render Dashboard → Service **`gbs-motor-vehicle-system`** (`srv-dchiillg1s2s73ert8ug`).
2. Go to **Events / Deploys** and locate the last known green deploy (`Deploy succeeded | Live`).
3. Click **Rollback to this deploy**.
4. Wait until Render logs show `STARTUP STATUS: VERIFIED_READY (0 critical failures)` and `==> Your service is live`.

### Option A2: Git Revert Rollback (Auditable & Permanent)
```powershell
git checkout main
git pull origin main
git revert <BAD_COMMIT_SHA> --no-edit
git push origin main
```
*(Never use `git push --force` on `main`.)*

---

## 4. Rollback Procedure B — Safe Single-Migration Schema Rollback

Use this only if the most recent SQL migration (`013_...`) introduced an unintended schema issue and must be stepped back cleanly:

1. Enable **Maintenance Mode** in `/gbs-dev-portal` → **System Ops** (`POST /api/v1/dev-control/remote/maintenance-mode` with `enabled: true`) so tenant traffic receives clean HTTP `503` responses while reverting.
2. Create an immediate `PRE_RESTORE` encrypted backup (`POST /api/v1/dev-control/backups`).
3. Run the paired down-migration script against the target database:
   ```powershell
   npm run migrate:status
   npm run migrate:down
   npm run migrate:status
   ```
4. Deploy the matching application commit (Procedure A) so code and schema stay aligned.
5. Disable **Maintenance Mode** and execute Section 6 verification.

---

## 5. Rollback Procedure C — Authorized Full Database Recovery

Use this only in a severe data-corruption or accidental-deletion incident, **strictly with explicit Owner authorization**.

### Option C1: Developer Control Center V2 Encrypted Backup Restore
1. Authenticate into `/gbs-dev-portal` with Developer credentials + TOTP MFA + trusted device.
2. Select a verified backup in **Backups & Recovery** and execute **Verify Restore** first (`POST /api/v1/dev-control/backups/:backupId/verify-restore`) to validate SHA-256 checksum, AES-256-GCM decryption, and JSON snapshot integrity.
3. Execute **Authorized Restore** (`POST /api/v1/dev-control/backups/:backupId/restore`) supplying:
   - Live 6-digit TOTP MFA code
   - Explicit confirmation phrase (`RESTORE PRODUCTION DATABASE`)
   - Audit reason
4. The restore engine automatically captures a `PRE_RESTORE` safety snapshot first, restores inside a single `SET CONSTRAINTS ALL DEFERRED` transaction, and records full telemetry in `public.restore_operations` and the Developer Audit Trail.

### Option C2: Neon Point-in-Time / Protected Branch Restore
1. Open the Neon Console for project `gbs-uimdes` (`delicate-dew-34775446`, AWS US West 2 Oregon).
2. Restore from either:
   - Point-in-Time Recovery (PITR) timestamp prior to the incident, OR
   - Protected baseline branch `backup-pre-stage2-20261220` (`br-dark-bird-arohvf9c`, Auto-delete: `Never`).
3. Verify `appEnv=PRODUCTION | dbEnv=PRODUCTION | db=neondb | matched=true` in `/api/v1/health/startup`.

---

## 6. Post-Rollback Verification Checklist

After ANY rollback, confirm every item passes before closing the incident:

- [ ] `GET https://gbs-motor-vehicle-system.onrender.com/` returns HTTP `200` with `#root` SPA shell.
- [ ] `GET https://gbs-motor-vehicle-system.onrender.com/api/v1/health` returns `status: "HEALTHY"` and `services.database: "CONNECTED"`.
- [ ] `GET https://gbs-motor-vehicle-system.onrender.com/api/v1/health/startup` returns `overallReady: true`, `overallStatus: "VERIFIED_READY"`, `criticalFailureCount: 0`, and zero secrets.
- [ ] Environment identity confirms `appEnv=PRODUCTION | dbEnv=PRODUCTION | db=neondb | matched=true | demoDb=ISOLATED(gbs_demo)`.
- [ ] Run `npm run deploy:report -- --live-url https://gbs-motor-vehicle-system.onrender.com` to record the post-rollback verification state.
- [ ] Confirm Maintenance Mode is disabled and review the Developer Audit Trail (`/gbs-dev-portal` → **Audit Logs**).
