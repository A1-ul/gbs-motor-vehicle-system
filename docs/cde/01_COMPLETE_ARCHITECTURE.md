# 01. GBS Central Developer Ecosystem — Complete Architecture Document

**Organization:** GBS Company of Management Systems  
**Motto:** *Intelligence Talks to Wisdom*  
**Platform:** GBS Central Developer Ecosystem (Layer A) + GBS Motor Vehicle System / UIMDES (Layer B)  
**Architecture Option:** Modular Additive Layer Separation (`backend/src/central_control/` + `backend/src/integration_adapter/`)  
**Hosting & Runtime:** Node.js (CommonJS backend), React + Vite + Tailwind + Three.js + Leaflet SPA, PostgreSQL 18 (Neon), Exclusive Render Cloud Web Service (`https://gbs-motor-vehicle-system.onrender.com`)

---

## 1. Architectural Separation: Layer A vs. Layer B

The platform strictly separates **Central Developer Governance (Layer A)** from **Operational Product Execution (Layer B)** so no operational product is destroyed, bypassed, or given implicit trust:

```mermaid
flowchart TB
  subgraph LayerA["Layer A — GBS Central Developer Ecosystem (/api/v1/central-control/*)"]
    ID["Identity & Passkey/Camera Verification\n(Argon2id, 15m JWT, HttpOnly Rotating Refresh)"]
    GOV["5-Role Least-Privilege RBAC & Dual Approval\n(Secrets Metadata Governance)"]
    REG["GBS System Registry & SDK\n(Zero Automatic Trust, Per-Product HMAC Keys)"]
    TEN["Global Tenant Registry & Onboarding Gateway"]
    CMD["Signed Command Orchestration\n(14 Operations, Nonce Replay Guard, TTL, Idempotency)"]
    SOC["Intrusion Detection & SOC\n(2-Failure Early Warning, 18 Signal Types, Evidence)"]
    FIN["Pricing Engine, 4-Stage Payment Verification,\nDigital Licensing, Currency & Localization"]
    OPS["Mapping, Conferencing, Policy/Gmail Centre,\nHash-Chained Immutable Audit, Monitoring & DR"]
  end

  subgraph Bridge["Zero-Trust Cryptographic Boundary"]
    ENV["Signed Command Envelope\nHMAC-SHA256 + KeyId + Nonce + TTL + ApprovalRef"]
  end

  subgraph LayerB["Layer B — GBS Motor Vehicle System / UIMDES (/api/v1/integration-adapter/*)"]
    ADP["Layer B Signed Integration Adapter\n(Independent Signature, Nonce, SQL-Block & State-Machine Guard)"]
    OPDB["Operational PostgreSQL Tables\n(tenants, subscriptions, users, registered_machines, 43 Modules)"]
    VCI["Local Workshop VCI Hardware Bridge\n(WebSerial USB, WebBluetooth BLE, Local J2534/Wi-Fi Agent)"]
  end

  subgraph External["External GBS Products (Independent Repositories)"]
    EXT["gbs-nsms, gbs-hms, gbs-ems, gbs-lms, gbs-rems, gbs-nsc\n(Awaiting Independent SDK Adapter Installation)"]
  end

  LayerA --> ENV
  ENV --> ADP
  ADP --> OPDB
  VCI --> OPDB
  ENV -. "Zero Automatic Trust\n(Manual Adapter + 4 Gates)" .-> EXT
```

## 2. Core Architectural Principles Enforced in Code
1. **Zero Automatic Trust:** Registering a product starts it in `PENDING_VERIFICATION`; it must hold an independent rotatable HMAC-SHA256 credential, pass technical verification, pass security verification, and obtain `DEVELOPER_OWNER` approval before `ACTIVE_PRODUCTION`.
2. **Operational Continuity & Isolation:** Layer A never executes arbitrary SQL on Layer B and never alters Layer B operational schemas. Every tenant organization is strictly isolated by `tenant_id` across 6 enforcement layers.
3. **Truthful External Integrations:** Every external service (SMTP, SMS, Paystack/Stripe, Google Maps, Gmail OAuth, SFU/TURN, Off-site S3, physical VCI hardware) truthfully reports `UNCONFIGURED` or `AWAITING_*` when runtime credentials are absent — zero fabricated success.
4. **Live vs. Isolated Demo Separation:** Production (`neondb`, `APP_ENV=PRODUCTION`) and Demo (`gbs_demo`, `is_demo_sandbox=TRUE`) run in completely separated databases with `X-GBS-Data-Scope` headers and strict environment-matching guards.
5. **Resilience & Pool Governance:** Bounded multi-instance PostgreSQL connection pools (`pool-monitor.js`), transient read-only retries, client leak detection, `GET /api/v1/health/central-engine` separation, and offline work queue with idempotent cloud sync.

## 3. Core Codebase Map
- `backend/src/central_control/` — All 14 Layer A domain packages (`identity`, `verification`, `governance`, `registry`, `tenants`, `commands`, `soc`, `billing`, `licensing`, `localization`, `mapping`, `conferencing`, `communications`, `observability`, `dr`).
- `backend/src/integration_adapter/` — Independent Layer B signed product adapter for `gbs-motor-vehicle-system`.
- `backend/src/middleware/security-hardening.middleware.js` — Global OWASP Permissions-Policy, prototype pollution blocker, SSRF guard, and XSS plain-text sanitizer.
- `workshop-bridge/` — Local OBD-II / J2534 / ELM327 / CAN hardware bridge agent for live ECU diagnostics.
- `frontend/src/` — React SPA with Royal Crimson & Burnished Gold UI/UX, Light/Dark mode, Main Login Page with Blueprint `Developer Access` button, 6 Role Dashboards, Hidden Developer Control Center, and 22 dedicated `DetailPageLayout` routes.
