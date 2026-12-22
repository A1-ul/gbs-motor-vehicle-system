# 13. Backup & Disaster Recovery Manual

**Modules:**
- Layer A Backup & DR Governance: `backend/src/central_control/dr/cde-dr.service.js` (`Migration 026`)
- Layer B Encrypted V2 Backup & Scratch-Schema Restore Engine: `backend/src/developer/backup.service.js`
- Migration Rollback Suite: `database/rollbacks/001_down.sql` .. `026_down.sql` & `docs/ROLLBACK.md`

---

## 1. Mandatory Backup Governance Rules
1. **AES-256-GCM Encryption at Rest:** Every backup artifact is encrypted using AES-256-GCM with integrity authentication tag and SHA-256 checksum.
2. **Independent Off-Site Credentials Required:** Registering a backup using the same production database credentials (`usesIndependentCredentials: false`) or single-copy production storage (`singleCopyOnProdOnly: true`) is strictly rejected (`400 INDEPENDENT_BACKUP_CREDENTIALS_REQUIRED`).
3. **Never Claim Unverified Backup Success:** Newly registered `FULL` or `INCREMENTAL` backups always start in `PENDING_VERIFICATION` (`claimedSuccess: false`) until cryptographically verified via `POST /api/v1/central-control/dr/backups/:backupId/verify` matching the exact 64-char SHA-256 digest.
4. **Full + Incremental Chain Integrity:** Incremental backups require a valid `baseBackupUid` referencing a prior verified `FULL` backup.

## 2. Verified Restore Drills & RPO/RTO SLA Enforcement
- **Scratch-Schema & Staging Drills (`POST /api/v1/central-control/dr/restore-drills`):**
  - Unverified backups cannot be used for restore drills (`409 BACKUP_NOT_VERIFIED`).
  - Automatically measures `measuredRtoMinutes` and `measuredRpoMinutes` against the registered system's `cde_dr_policies` SLA (`rpo_target_minutes`, `rto_target_minutes`) and flags SLA breaches truthfully.
- **Production Recovery Dual Approval:** Executing `drillType: 'PRODUCTION_RECOVERY_AUTHORIZED'` strictly requires a valid, single-use **Dual Approval** reference (`requester <> approver`, `403 DUAL_APPROVAL_REQUIRED`).

## 3. Database Recovery & Rollback Procedures
- **Neon Production Snapshot:** Pre-Stage-2 permanent Neon branch `backup-pre-stage2-20261220` (`br-dark-bird-arohvf9c`, `autoDelete=Never`) + Neon Point-in-Time Recovery (PITR).
- **Safe Schema Rollback Guard:** `scripts/run-migrations.js` refuses `migrateDown` whenever `APP_ENV=PRODUCTION` unless explicitly overridden in a controlled disaster recovery procedure. Every migration `001`–`026` has a verified `0XX_down.sql` rollback tested in `database-migrations.test.js`.
- **Automatic Pre-Restore Safety Snapshot:** Layer B live restores automatically create a `PRE_RESTORE` encrypted V2 backup before overwriting any operational rows.
