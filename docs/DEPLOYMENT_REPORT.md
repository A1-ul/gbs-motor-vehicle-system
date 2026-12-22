# GBS UIMDES — Automated Deployment Verification Report

> Generated automatically at `2026-12-22T16:07:48.442Z` by `scripts/deploy-report.js` (REQ-070 & Second Command Section 5.5).

## 1. Mandatory 8-Field Automatic Deployment Report

| # | Required Field | Verified Value |
|---|---|---|
| 1 | **Completed Changes** | feat(phase58): CDE Phase 10 — Global Configurable Pricing Engine (JHS GH₵5, SHS GH₵10, Uni GH₵20 + multi-product) & 4-Stage Backend Payment Verification (Migration 019) (58/58 suites, 175/175 tests) (CP-058) |
| 2 | **GitHub Push Status** | `COMMITTED_ON_MAIN` |
| 3 | **Commit ID** | `0325ad1 (0325ad1dcad8b158852d2800e9a8645cdf8c071c)` on `main` |
| 4 | **Render Deployment Status** | `LIVE_VERIFIED_HEALTHY` (`gbs-motor-vehicle-system` / `srv-dchiillg1s2s73ert8ug`) |
| 5 | **Frontend Deployment Status** | `LIVE_VERIFIED (COMPILED_READY, 2 dist assets)` |
| 6 | **Backend Deployment Status** | `LIVE_VERIFIED_READY (db=CONNECTED, migrations=19)` |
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

- **Forward Migrations:** `19` (latest: `019_cde_pricing_payments.sql`)
- **Paired Rollback Scripts (`database/rollbacks/*_down.sql`):** `19` (all paired: `true`)
- **Build Phases Completed:** `58 / 68`
- **Core Requirements Complete:** `93 / 93` (Pending: `0`)

## 4. Live Production Probe Details

- **Target URL:** https://gbs-motor-vehicle-system.onrender.com
- **Public SPA (`/`):** PASS (HTTP 200)
- **API Health (`/api/v1/health`):** PASS (HEALTHY) (Database: `CONNECTED`)
- **Startup Verification (`/api/v1/health/startup`):** PASS (VERIFIED_READY)
- **PWA Manifest (`/manifest.webmanifest`):** PASS (HTTP 200)
