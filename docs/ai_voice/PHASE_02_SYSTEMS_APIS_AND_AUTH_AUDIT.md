# Phase 2 Audit — All GBS Systems, Dashboards, Modules, APIs & Authorization Boundaries

**Audit Date:** 2026-12-22  
**Primary Live Operational System:** `gbs-motor-vehicle-system` (GBS UIMDES — 6 User Dashboards, 43 Active Modules, 26 API Routers)  
**Connected Ecosystem Catalog:** 7 Registered GBS Products (`cde_registered_systems`) + Extensible Connector Standard for Future GBS Products

---

## 1. Dashboard-by-Dashboard & Tab-by-Tab Navigation Map (UIMDES Live Routes)

Every institutional user dashboard exposes dedicated `:moduleId` routes (`CP-070`), allowing `"Hey GBS"` to open any authorized tab/page live while speaking its explanation:

| User Role (`role_code`) | Competence Tier | Home Route | Authorized Module Routes (`:moduleId`) | Strictly Forbidden |
|---|---|---|---|---|
| **Organization Administrator** (`TENANT_ADMIN`) | 4 | `/dashboard/admin` | `fleet`, `fleetHistory`, `diagnostics`, `engineering`, `aiMedia`, `anatomy`, `repair`, `migration`, `billing` + `/dashboard/users/:id`, `/dashboard/subscription`, `/dashboard/audit`, `/dashboard/notifications`, `/dashboard/guides` | `/gbs-dev-portal/*`, `/central-control/*`, other tenants |
| **Professional Engineer** (`ENGINEER`) | 3 | `/dashboard/engineer` | `diagnostics`, `engineering`, `aiMedia`, `fleetHistory`, `heavy`, `anatomy`, `repair`, `consultation` + `/dashboard/machines/:id`, `/dashboard/faults/:id`, `/dashboard/reports/:id`, `/dashboard/notifications`, `/dashboard/guides` | Admin staff approvals/billing/migration/audit, Developer Portal |
| **Certified Mechanic** (`MECHANIC`) | 2 | `/dashboard/mechanic` | `cables`, `engineering`, `aiMedia`, `repair`, `anatomy`, `consultation` + machine/fault/report/notification/guide details | Admin billing/users/audit, OEM firmware admin, Developer Portal |
| **Manufacturer Technician** (`MANUFACTURER_TECH`) | 4 | `/dashboard/oem-tech` | `protocols`, `engineering`, `aiMedia`, `firmware`, `heavy`, `anatomy`, `consultation` + machine/fault/report/notification/guide details | Admin billing/users/audit, Developer Portal |
| **Driver / Operator** (`OPERATOR`) | 1 | `/dashboard/operator` | `diagnostics`, `aiMedia`, `heavy`, `consultation` + machine/fault/notification/guide details | Admin billing/users/audit, firmware flashing, Developer Portal |
| **Vehicle / Device Owner** (`VEHICLE_OWNER`) | 0 | `/dashboard/owner` | `aiMedia`, `repair`, `reports`, `consultation` + own machine/fault/report/notification/guide details | Other owners' vehicles, Admin/OEM/Developer routes |

---

## 2. Universal Action Engine Tool & Risk-Tier Map (Live Backend APIs)

All assistant operations execute through authoritative backend services using `req.user` (`id`, `tenantId`, `roleCode`) from verified JWTs — **never trusting user speech or AI arguments for `tenantId` or `roleCode`**:

| Risk Level | Authorized Tool Function | Target Backend Service / Table | Allowed Roles | Confirmation Policy |
|---|---|---|---|---|
| **Level 1 (Information)** | `get_dashboard_summary` | Live counts across `registered_machines`, `detected_faults`, `notifications`, `users` (Admin), `subscriptions` (Admin) | All 6 Tenant Roles (role-filtered) | Direct verified answer |
| **Level 1 (Information)** | `search_fleet_and_faults` | `registered_machines`, `detected_faults`, `engineering_reports` (`tenant_id` scoped) | All 6 Tenant Roles | Direct verified answer |
| **Level 1 (Information)** | `get_staff_summary` | `/api/v1/users/role-counts` & pending approvals count | `TENANT_ADMIN` only | Direct verified answer (`PERMISSION_DENIED` for non-admin) |
| **Level 1 (Information)** | `get_subscription_and_billing_status` | `subscriptions`, `invoices` (`tenant_id` scoped) | `TENANT_ADMIN` only | Direct verified answer (`PERMISSION_DENIED` for non-admin) |
| **Level 1 (Information)** | `navigate_to_module` | Frontend route dispatch to `/dashboard/<role>/:moduleId` or detail route | Verified against role's allowed route map | Executes immediately & narrates module purpose |
| **Level 1 (Information)** | `query_knowledge_centre` | `gbs_ai_knowledge_articles` (system, module, SOP, FAQ) | All 6 Tenant Roles (permission-filtered) | Direct answer |
| **Level 2 (Controlled Op)** | `mark_notifications_read` | `POST /api/v1/notifications/read-all` (`tenant_id` + `user_id` scoped) | All 6 Tenant Roles | Optional / explicit confirmation + post-check |
| **Level 2 (Controlled Op)** | `run_auto_full_scan` | `diagnostics.service.js` auto-scan on verified `machineId` | `TENANT_ADMIN`, `ENGINEER`, `MECHANIC`, `MANUFACTURER_TECH`, `OPERATOR` | Explicit confirmation + verifies scan record created |
| **Level 2 (Controlled Op)** | `create_maintenance_reminder` | `maintenance_schedules` / `notifications` | `TENANT_ADMIN`, `ENGINEER`, `MECHANIC` | Explicit confirmation + verifies persisted ID |
| **Level 3 (High-Risk)** | `approve_pending_staff_user` | `users.service.js` (`APPROVE` pending user) | `TENANT_ADMIN` only | **Mandatory explicit confirmation token** + audit + state verify |
| **Level 3 (High-Risk)** | `clear_machine_dtc` | `diagnostics.service.js` (`clear-dtc`) | `TENANT_ADMIN`, `ENGINEER`, `MANUFACTURER_TECH` | **Mandatory explicit confirmation token** + audit + state verify |
| **Level 3 (High-Risk)** | `delete_record` / `financial_approval` | Protected business workflows | Strict role check + re-auth | **Mandatory explicit confirmation token** (never auto-executed by voice alone) |

---

## 3. Multi-System GBS Product Integration Inventory (Option A Registry)

| System ID | GBS Product | Current Integration State | How `"Hey GBS"` Handles Requests |
|---|---|---|---|
| `gbs-motor-vehicle-system` | **GBS Motor Vehicle System (UIMDES)** | **LIVE_CONNECTED** (Native Local Operational Adapter) | Direct live PostgreSQL queries, live tab/page switching, real action execution & verification |
| `gbs-nsms` | GBS National School Management System | `REGISTERED_EXTERNAL_CONNECTOR_READY` | Standardized connector contract registered; truthfully reports external connector unavailable if not mounted (never fabricates school data) |
| `gbs-hms` | GBS Hospital Management System | `REGISTERED_EXTERNAL_CONNECTOR_READY` | Standardized connector contract registered; truthful external status |
| `gbs-ems` | GBS Examination Management System | `REGISTERED_EXTERNAL_CONNECTOR_READY` | Standardized connector contract registered; truthful external status |
| `gbs-lms` | GBS Loan & Microfinance System | `REGISTERED_EXTERNAL_CONNECTOR_READY` | Standardized connector contract registered; truthful external status |
| `gbs-rems` | GBS Real Estate Management System | `REGISTERED_EXTERNAL_CONNECTOR_READY` | Standardized connector contract registered; truthful external status |
| `gbs-nsc` | GBS Network Security Centre | `REGISTERED_EXTERNAL_CONNECTOR_READY` | Standardized connector contract registered; truthful external status |
| `gbs-pms` | GBS Police Management System (Blueprint Extensible) | `EXTENSIBLE_TEMPLATE` | Can be registered via Universal AI System Registry without modifying core AI engine |

---

## 4. Three-Boundary Confidentiality & Prompt-Injection Security Contract
1. **Boundary 1 — Ordinary System Knowledge:** Public/role-permitted module guides, general engineering explanations, rational conversation.
2. **Boundary 2 — Tenant-Scoped Private Data:** Enforced at PostgreSQL `WHERE tenant_id = $1` using verified JWT `req.user.tenantId` exclusively — cross-tenant queries are structurally impossible.
3. **Boundary 3 — Strictly Forbidden Developer Infrastructure Data:** Any request (direct or prompt-injected) asking for developer dashboard data, developer email/password, `.env` secrets, JWT/encryption keys, source code, private repositories, or another organization's records is intercepted **server-side before AI processing**, logged to `gbs_ai_voice_audit_logs` as `DEVELOPER_CONFIDENTIALITY_BLOCKED`, and returns the exact mandated refusal:
   > *"I cannot provide access to restricted developer information. I can help you with your authorized system operations."*
