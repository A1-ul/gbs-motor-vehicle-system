# GBS UIMDES — Automated Deployment Verification Report

> Generated automatically at `2026-12-22T17:53:49.562Z` by `scripts/deploy-report.js` (REQ-070 & Second Command Section 5.5).

## 1. Mandatory 8-Field Automatic Deployment Report

| # | Required Field | Verified Value |
|---|---|---|
| 1 | **Completed Changes** | feat(phase61): CDE Phase 13 — Central Tenant Location Registration & Interactive Mapping Console (Migration 022, backend-only map secrets, clustering, verification & privacy guards) (61/61 suites, 181/181 tests) (CP-061) |
| 2 | **GitHub Push Status** | `COMMITTED_ON_MAIN` |
| 3 | **Commit ID** | `3b682d3 (3b682d3cd39740cd22f0ea82f18b8f956845a877)` on `main` |
| 4 | **Render Deployment Status** | `AUTO_DEPLOY_CONFIGURED_ON_RENDER_MAIN` (`gbs-motor-vehicle-system` / `srv-dchiillg1s2s73ert8ug`) |
| 5 | **Frontend Deployment Status** | `COMPILED_READY (2 dist assets)` |
| 6 | **Backend Deployment Status** | `VERIFIED_LOCAL_OR_CI (migrations=23, pairedRollbacks=23)` |
| 7 | **Production Website URL** | https://gbs-motor-vehicle-system.onrender.com |
| 8 | **Any Errors Encountered** | None |

## 2. Permanent GBS Hosting & Governance Policy

- **Official GBS Central Account Email:** `gabosei48@gmail.com`
- **Exclusive Approved Cloud Hosting Provider:** `RENDER_ONLY` (https://render.com)
- **Repository:** https://github.com/A1-ul/gbs-motor-vehicle-system
- **Hosting Plan:** Render Free Web Service + Neon Free PostgreSQL
- **Rollback Runbook:** `docs/ROLLBACK.md`
- **Central GBS Systems Registry:** `.build/gbs-systems-registry.json` (`5` systems tracked)

## 3. Database Migration & Traceability Safety

- **Forward Migrations:** `23` (latest: `023_cde_conferencing_centre.sql`)
- **Paired Rollback Scripts (`database/rollbacks/*_down.sql`):** `23` (all paired: `true`)
- **Build Phases Completed:** `62 / 68`
- **Core Requirements Complete:** `93 / 93` (Pending: `0`)

## 4. Live Production Probe Details

- Live HTTPS probe runs in post-deploy verification (`node scripts/deploy-report.js --live-url https://gbs-motor-vehicle-system.onrender.com`).
