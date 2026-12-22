# GBS Universal Institutional Onboarding Engine (UIOE) — Architecture & Certification Report

**Project Owner:** GBS Company of Management Systems  
**Motto:** *Intelligence Talks to Wisdom*  
**Design Principle:** *One Central Engine. Multiple Institutions. Multiple Products. Independent Tenants. Unified Management.*  
**Live Production URL:** https://gbs-motor-vehicle-system.onrender.com  
**Exclusive Cloud Hosting:** Render (`RENDER_ONLY`) + External Neon PostgreSQL 18 (`neondb`)

---

## 1. Core Architectural Separation
The UIOE separates **reusable verified institutional identity** (`institution_profiles`) from **independent product registrations** (`onboarding_applications`, `tenant_product_connections`, `subscriptions`, `payment_records`).
- An institution (e.g., a School, Hospital, Police Command, Prison, University, Automotive Center, or Company) verifies its core identity **once**.
- Subscribing to an additional GBS product (e.g., a School adding `GBS_EXAMINATION` or a Hospital adding `GBS_FINANCIAL`) reuses the verified profile while maintaining separate product-specific requirements, Developer approvals, subscriptions, and tenant product connections.

## 2. Subscription, 3-Month Usage & Data-Safe Auto-Lock Policy
- **Initial Active Usage Window:** **3 Months (`90` Days)** by default upon Developer approval & provisioning.
- **Automatic Data-Preserving Lockout:** On Day 0 expiry, `countdown.engine.js` preserves **100% of tenant records intact** (zero data deletion) and automatically locks operational workspace access (`is_locked = TRUE`, `data_preserved_locked_at = NOW()`), permitting the locked `TENANT_ADMIN` to access renewal checkout only.
- **Official GBS Renewal Plans:**
  - `4_MONTHS` — 4 Months (`120` Days)
  - `8_MONTHS` — 8 Months (`240` Days)
  - `12_MONTHS` — 12 Months (`365` Days)
  - `LIFETIME` — Permanent Lifetime Subscription (`is_lifetime = TRUE`, never expires or locks)

## 3. Centralized GBS Product Registry (10 Seeded Systems + Infinite Future Expansion)
1. `GBS_UIMDES` — GBS Motor Vehicle & Heavy-Duty Diagnostic System
2. `GBS_SCHOOL` — GBS School Management System
3. `GBS_HOSPITAL` — GBS Hospital Management System
4. `GBS_POLICE` — GBS Police Management System *(Restricted Access Tier — excludes classified operational records)*
5. `GBS_PRISON` — GBS Prison Management System *(Restricted Access Tier — excludes classified operational records)*
6. `GBS_UNIVERSITY` — GBS University Management System
7. `GBS_EXAMINATION` — GBS Examination System
8. `GBS_NSMS` — GBS Network Security Monitoring System
9. `GBS_COMPANY` — GBS Company Management System
10. `GBS_FINANCIAL` — GBS Financial Management System

New future GBS products can be registered, configured with versioned templates, previewed, published, rolled back, and activated directly inside the Hidden Developer Control Center (**Onboarding Engine (UIOE)** tab) without rebuilding the onboarding engine.

## 4. 15-Scenario Final Acceptance Matrix (Section 20 — Certified by `phase42-uioe-15-acceptance-certification.test.js`)
| Test | Scenario | Certification Status |
|---|---|---|
| **TEST 1** | School → `GBS_SCHOOL` school-specific form & conditional rules | CERTIFIED PASS |
| **TEST 2** | Hospital → `GBS_HOSPITAL` healthcare-specific form & multi-branch logic | CERTIFIED PASS |
| **TEST 3** | Police → `GBS_POLICE` approved organizational form + restricted advisory | CERTIFIED PASS |
| **TEST 4** | Prison → `GBS_PRISON` facility-specific form + restricted advisory | CERTIFIED PASS |
| **TEST 5** | Company → `GBS_COMPANY` business-specific form & branches | CERTIFIED PASS |
| **TEST 6** | Save incomplete draft and resume later with zero data loss | CERTIFIED PASS |
| **TEST 7** | Submit application & receive unique `GBS-ONB-...` reference number | CERTIFIED PASS |
| **TEST 8** | Developer reviews application & requests corrections (`CORRECTION_REQUIRED`) | CERTIFIED PASS |
| **TEST 9** | Applicant updates draft & resubmits (`RESUBMITTED`) | CERTIFIED PASS |
| **TEST 10** | Developer approves & confirms verified payment (rejecting screenshot-only proof) | CERTIFIED PASS |
| **TEST 11** | Automated tenant provisioning & independent product connection | CERTIFIED PASS |
| **TEST 12** | Existing verified institution adds 2nd GBS product reusing verified profile | CERTIFIED PASS |
| **TEST 13** | Developer registers & activates new future GBS product + template without code rebuild | CERTIFIED PASS |
| **TEST 14** | Unauthorized users blocked from applications, private vault docs, tenants & approvals | CERTIFIED PASS |
| **TEST 15** | Clean recovery from interrupted provisioning (`PARTIAL_FAILED`) & idempotent duplicate replay | CERTIFIED PASS |
