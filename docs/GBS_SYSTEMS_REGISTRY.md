# Central GBS Systems Registry (REQ-071)

- **Authoritative Machine-Readable Registry:** [gbs-systems-registry.json](../.build/gbs-systems-registry.json)
- **Permanent Hosting Policy:** [GBS_HOSTING_POLICY.md](./GBS_HOSTING_POLICY.md)
- **Central Official GBS Account Email:** `gabosei48@gmail.com`
- **Exclusive Approved Cloud Hosting Provider:** **RENDER ONLY** (`https://render.com` / `*.onrender.com`)

> **Isolation Governance Policy:** Only services marked `ACTIVE_TARGET` may be deployed, migrated, or modified by this repository's CI/CD pipeline. All `READ_ONLY_TRACKED_EXTERNAL` GBS services are inventoried strictly for centralized visibility and MUST NEVER be altered from this workspace.

| System | Scope | Repository | Render Service | Live URL | Status | Database Status | Plan |
|---|---|---|---|---|---|---|---|
| **GBS Motor Vehicle System (UIMDES)** | `ACTIVE_TARGET` | `https://github.com/A1-ul/gbs-motor-vehicle-system` (`main`) | `gbs-motor-vehicle-system` (`srv-dchiillg1s2s73ert8ug`) | https://gbs-motor-vehicle-system.onrender.com | `LIVE_VERIFIED` | Neon PostgreSQL 18 (`neondb` LIVE + `gbs_demo` ISOLATED, 13 migrations, protected branch `backup-pre-stage2-20261220`) | Render Free + Neon Free |
| **GBS Core System** | `READ_ONLY_TRACKED_EXTERNAL` | Managed externally | `gbs-system` | https://gbs-system.onrender.com | `EXTERNAL_TRACKED_DO_NOT_TOUCH` | Managed externally | External Render Service |
| **GBS NSMS** | `READ_ONLY_TRACKED_EXTERNAL` | Managed externally | `gbs-nsms` | https://gbs-nsms.onrender.com | `EXTERNAL_TRACKED_DO_NOT_TOUCH` | `gbs-nsms-db` (managed externally) | External Render Service |
| **GBS Hospital Management System** | `READ_ONLY_TRACKED_EXTERNAL` | Managed externally | `gbs-hospital-system` | https://gbs-hospital-system.onrender.com | `EXTERNAL_TRACKED_DO_NOT_TOUCH` | Managed externally | External Render Service |
| **GBS Loan Management System** | `READ_ONLY_TRACKED_EXTERNAL` | Managed externally | `gbs-loan-system` | https://gbs-loan-system.onrender.com | `EXTERNAL_TRACKED_DO_NOT_TOUCH` | `gbs-loan-redis` + external DB (managed externally) | External Render Service |
