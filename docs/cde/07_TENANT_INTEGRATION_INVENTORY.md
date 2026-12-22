# 07. Tenant & GBS Product Integration Inventory

**Policy:** **ZERO AUTOMATIC TRUST.** Every GBS product is registered independently in `cde_registered_systems`, receives its own rotatable per-product HMAC-SHA256 signing credential in `cde_system_credentials`, and must individually pass all 4 verification gates (`1_INDEPENDENT_CREDENTIAL`, `2_TECHNICAL_VERIFICATION`, `3_SECURITY_VERIFICATION`, `4_DEVELOPER_OWNER_PRODUCTION_APPROVAL`).

---

## 1. Registered GBS Product Portfolio (Live Inventory)

| System ID | Product Name | Category | Deployment & Adapter Mode | Verification Status |
|---|---|---|---|---|
| `gbs-motor-vehicle-system` | GBS Motor Vehicle System (UIMDES) | `AUTOMOTIVE` | `IN_REPO_LAYER_B_ADAPTER_INSTALLED` (`/api/v1/integration-adapter/*`) | Verified via live signed handshake (`phase66`) |
| `gbs-nsms` | GBS National School Management System | `EDUCATION` | `EXTERNAL_REPOSITORY_SEPARATE_SERVICE` | `AWAITING_EXTERNAL_ADAPTER_INSTALLATION` |
| `gbs-hms` | GBS Hospital Management System | `HEALTHCARE` | `EXTERNAL_REPOSITORY_SEPARATE_SERVICE` | `AWAITING_EXTERNAL_ADAPTER_INSTALLATION` |
| `gbs-ems` | GBS Examination Management System | `EXAMINATIONS` | `EXTERNAL_REPOSITORY_SEPARATE_SERVICE` | `AWAITING_EXTERNAL_ADAPTER_INSTALLATION` |
| `gbs-lms` | GBS Loan & Microfinance System | `FINANCE` | `EXTERNAL_REPOSITORY_SEPARATE_SERVICE` | `AWAITING_EXTERNAL_ADAPTER_INSTALLATION` |
| `gbs-rems` | GBS Real Estate Management System | `REAL_ESTATE` | `EXTERNAL_REPOSITORY_SEPARATE_SERVICE` | `AWAITING_EXTERNAL_ADAPTER_INSTALLATION` |
| `gbs-nsc` | GBS Network Security Centre | `CYBERSECURITY` | `EXTERNAL_REPOSITORY_SEPARATE_SERVICE` | `AWAITING_EXTERNAL_ADAPTER_INSTALLATION` |

## 2. How External GBS Products Integrate (Zero Fabricated Handshakes)
1. Issue a unique per-product credential via `POST /api/v1/central-control/registry/systems/:systemId/credentials`.
2. Download the secret-free SDK contract via `GET /api/v1/central-control/registry/systems/:systemId/sdk-manifest`.
3. Install `gbs-integration.sdk.js` (or compatible HMAC-SHA256 verifier) in the target product's repository and mount its own `/api/v1/integration-adapter/*` endpoints with its independent signing secret stored in its own runtime secrets manager.
4. Run `POST /api/v1/central-control/registry/systems/:systemId/verify-handshake`, `verify-technical`, `verify-security`, and `approve-production` (`DEVELOPER_OWNER` only).

## 3. Global Tenant Registry & Local Continuity
- `cde_global_tenants` registers institutions across all GBS products with explicit location consent (and manual address fallback), developer review/correction/approval workflow, and signed local continuity entitlement tokens so operational products never stall if Layer A is temporarily unreachable.

## 4. Workshop Hardware Integration (Layer B UIMDES)
- **WebSerial USB / WebBluetooth BLE + Local J2534/ELM327/CAN Bridge Agent** (`workshop-bridge/gbs-vci-bridge.js`, `obd2-protocol.js`, `POST /api/v1/devices/vci-bridge/ingest-scan`): defaults safely to `READ_ONLY` hardware mode, streams live ECU sensors/DTCs into UIMDES, and provides 1-click fault inspection and guided repair links.
