# GBS UIMDES — Automated Deployment Verification Report

> Generated automatically at `2026-12-21T22:56:44.602Z` by `scripts/deploy-report.js` (REQ-070 & Second Command Section 5.5).

## 1. Mandatory 8-Field Automatic Deployment Report

| # | Required Field | Verified Value |
|---|---|---|
| 1 | **Completed Changes** | feat(phase27): Second Command Phase 3 — Developer Landlord Perfection: System Users tab, KPI filters, custom Approve/Reject & Approve Device (CP-027) |
| 2 | **GitHub Push Status** | `COMMITTED_ON_MAIN` |
| 3 | **Commit ID** | `541c2bc (541c2bcf170736e7d700ca43d636b82c28ba95f3)` on `main` |
| 4 | **Render Deployment Status** | `AUTO_DEPLOY_CONFIGURED_ON_RENDER_MAIN` (`gbs-motor-vehicle-system` / `srv-dchiillg1s2s73ert8ug`) |
| 5 | **Frontend Deployment Status** | `COMPILED_READY (2 dist assets)` |
| 6 | **Backend Deployment Status** | `VERIFIED_LOCAL_OR_CI (migrations=13, pairedRollbacks=13)` |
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

- **Forward Migrations:** `13` (latest: `013_onboarding_verification_paystack.sql`)
- **Paired Rollback Scripts (`database/rollbacks/*_down.sql`):** `13` (all paired: `true`)
- **Build Phases Completed:** `28 / 29`
- **Core Requirements Complete:** `93 / 93` (Pending: `0`)

## 4. Live Production Probe Details

- Live HTTPS probe runs in post-deploy verification (`node scripts/deploy-report.js --live-url https://gbs-motor-vehicle-system.onrender.com`).
