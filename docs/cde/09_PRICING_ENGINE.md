# 09. Global Configurable Pricing Engine Documentation

**Module:** `backend/src/central_control/billing/cde-billing.service.js` (`Migration 019`)  
**Endpoints:** `/api/v1/central-control/billing/plans`, `/quote`, `/agreements`, `/invoices`, `/invoices/evaluate-overdue`

---

## 1. Multi-Product Pricing Models Supported
Supports all 13 enterprise pricing models across GBS products:
`PER_STUDENT`, `PER_PATIENT`, `PER_FACILITY`, `PER_EMPLOYEE`, `PER_MEMBER`, `PER_TRANSACTION`, `PER_INSTITUTION`, `FIXED_MONTHLY`, `FIXED_ANNUAL`, `USAGE_BASED`, `HYBRID`, `ENTERPRISE_AGREEMENT`, `CUSTOM_DEVELOPER_APPROVED`.

## 2. Editable Baseline Pricing Catalog (Seeded & Configurable)
Preserves the exact GBS School baseline while remaining 100% configurable via versioned plan approvals:

| Product / Tier | Baseline Plan | Unit Price | Model |
|---|---|---|---|
| **GBS Schools (JHS)** | `SCHOOL_JHS_STD` | **GH₵ 5.00** | `PER_STUDENT` |
| **GBS Schools (SHS)** | `SCHOOL_SHS_STD` | **GH₵ 10.00** | `PER_STUDENT` |
| **GBS Universities** | `SCHOOL_UNI_STD` | **GH₵ 20.00** | `PER_STUDENT` |
| **GBS Hospitals (`gbs-hms`)** | `HOSPITAL_FACILITY_STD` | Configured per facility/patient | `PER_FACILITY` / `PER_PATIENT` |
| **GBS Examinations (`gbs-ems`)** | `EXAMS_CANDIDATE_STD` | Configured per candidate | `PER_TRANSACTION` |
| **GBS Loans (`gbs-lms`)** | `LOANS_BRANCH_STD` | Configured per branch/member | `PER_INSTITUTION` |
| **GBS Real Estate (`gbs-rems`)** | `REALESTATE_PORTFOLIO_STD` | Configured per property/firm | `FIXED_MONTHLY` |
| **GBS UIMDES (`gbs-motor-vehicle-system`)** | `UIMDES_WORKSHOP_PRO` | Configured per workshop/fleet | `FIXED_MONTHLY` / `FIXED_ANNUAL` |
| **GBS NetSec (`gbs-nsc`)** | `NETSEC_ENTERPRISE_STD` | Configured per enterprise | `ENTERPRISE_AGREEMENT` |

## 3. Contractual Integrity & Non-Retroactive Pricing Rule
- When a tenant signs onto a plan (`POST /agreements`), `cde_tenant_agreements` stores an **immutable contractual snapshot** (`snapshot_unit_price`, `snapshot_base_fee`, `snapshot_currency`, `snapshot_tax_rate`).
- Updating or creating a new pricing plan version (`POST /plans` + `POST /plans/:id/approve`) **NEVER silently alters existing active tenant agreements or past invoices**.
- Layer B UIOE also enforces the 3-month (90-day) data-preserving default usage window with `4_MONTHS`, `8_MONTHS`, `12_MONTHS`, and `LIFETIME` renewal options (`GET /api/v1/tenants/renewal-policy`).
