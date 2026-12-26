# GBS Payment Command Engine & Terminal HTTP/HTTPS Status Matrix Verification Engine

**System:** GBS UIMDES (`GBS_MOTOR_VEHICLE_SYSTEM`)  
**Company:** GBS COMPANY OF MANAGEMENT SYSTEMS  
**Procedures Certified:** Procedures 101–105 (`CP-101` through `CP-105`)  
**Authoritative Migrations:** `036_payment_rcce_and_http_matrix.sql` + `037_multi_gateway_payment_engine.sql` (37/37 paired migrations & rollbacks)

---

## 1. Multi-Gateway Payment Architecture & Official Company Agent MoMo

GBS implements a real, modular, server-verified multi-gateway payment engine supporting **9 provider configurations** across **3 payment channels** (`WORKSHOP_SERVICE`, `GBS_SUBSCRIPTION`, `BANK_SETTLEMENT`):

| Provider Code | Display Name | Supported Methods | Currencies | Honest Unconfigured Fallback |
|---|---|---|---|---|
| `PAYSTACK` | Paystack (Cards & Ghana MoMo) | `MTN_MOMO`, `TELECEL_CASH`, `AT_MONEY`, `VISA`, `MASTERCARD`, `BANK_TRANSFER` | `GHS`, `USD` | Truthfully reports `UNCONFIGURED`; never fakes confirmation |
| `HUBTEL` | Hubtel Payment Gateway | `MTN_MOMO`, `TELECEL_CASH`, `AT_MONEY`, `VISA`, `MASTERCARD` | `GHS` | Truthfully reports `UNCONFIGURED`; never fakes confirmation |
| `MTN_MOMO` | MTN Mobile Money (Agent `0554594193`) | `MTN_MOMO` | `GHS` | `AGENT_REFERENCE_ONLY` — directs payer to official Agent MoMo reference review |
| `TELECEL_CASH` | Telecel Cash | `TELECEL_CASH` | `GHS` | `AGENT_REFERENCE_ONLY` |
| `AT_MONEY` | AT Money (AirtelTigo) | `AT_MONEY` | `GHS` | `AGENT_REFERENCE_ONLY` |
| `VISA` | Visa Card Checkout (Tokenized) | `VISA` | `GHS`, `USD` | Requires live gateway keys; never collects raw PAN/CVV |
| `MASTERCARD` | Mastercard Checkout (Tokenized) | `MASTERCARD` | `GHS`, `USD` | Requires live gateway keys; never collects raw PAN/CVV |
| `BANK_TRANSFER` | Bank Transfer Verification | `BANK_TRANSFER` | `GHS`, `USD` | `VERIFICATION_WORKFLOW_READY` (manual reference + review) |
| `BANK_DEPOSIT` | Bank Branch Deposit Slip Verification | `BANK_DEPOSIT` | `GHS`, `USD` | `VERIFICATION_WORKFLOW_READY` (manual reference + review) |

### Official GBS Company Agent Mobile Money Destination
- **Network:** MTN Mobile Money (Ghana)
- **Official Number:** `0554594193`
- **Registered Recipient Name:** `Gabriel Kubi Osei-Appiah`
- **Strict Security Rule:** GBS **never** requests, transmits, or stores Mobile Money PINs, debit/credit card numbers (PAN), CVVs, or banking OTP credentials. Any API payload containing forbidden secret keys is rejected pre-validation with `HTTP 400 PAYMENT_SENSITIVE_FIELD_FORBIDDEN`.

---

## 2. All 11 Authoritative Transaction States & Payment RCCE Contracts

All payment transactions in `payment_transactions_ledger` transition deterministically across 11 states, mapped to official `rcce_response_catalogue` codes (never falling back to `REGISTRATION_SUCCESS`):

1. `CREATED` -> `PAYMENT_CREATED` (`201`)
2. `PENDING` -> `PAYMENT_PENDING` (`202`)
3. `REQUIRES_CUSTOMER_ACTION` -> `PAYMENT_REQUIRES_CUSTOMER_ACTION` (`202`) / `PAYMENT_INITIATED` (`201`)
4. `PROCESSING` -> `PAYMENT_PROCESSING` (`202`)
5. `SUCCESSFUL` -> `PAYMENT_SUCCESSFUL` (`200`) / `PAYMENT_PARTIAL_RECORDED` (`200`)
6. `FAILED` -> `PAYMENT_FAILED` (`402`)
7. `CANCELLED` -> `PAYMENT_CANCELLED` (`200`)
8. `EXPIRED` -> `PAYMENT_EXPIRED` (`408`)
9. `REVERSED` -> `PAYMENT_REVERSED` (`200`)
10. `REFUNDED` -> `PAYMENT_REFUNDED` (`200`)
11. `UNDER_REVIEW` -> `PAYMENT_UNDER_REVIEW` (`202`) / `BANK_REFERENCE_SUBMITTED` (`202`)

Additional hardened payment/security RCCE codes:
- `PAYMENT_DUPLICATE_IGNORED` (`200`) — Idempotent initiation & webhook replay protection (zero double-crediting)
- `PAYMENT_AMOUNT_MISMATCH` (`422`) — Blocks tampered webhook amounts, overpayment, or disallowed partial payments
- `INVALID_WEBHOOK_SIGNATURE` (`401`) — Timing-safe HMAC-SHA512 (Paystack) / HMAC-SHA256 (Hubtel/Generic) rejection logged to `payment_webhook_deliveries`
- `INVALID_GHANA_MOMO_NUMBER` (`400`) — Prefix-validated Ghana MoMo phone normalization (MTN `024/025/053/054/055/059`, Telecel `020/050`, AT `026/027/056/057`)
- `INVALID_PAYMENT_METHOD` (`400`) — Blocks disabled providers or unsupported method pairs
- `PAYMENT_SENSITIVE_FIELD_FORBIDDEN` (`400`) — Blocks MoMo PIN / CVV / PAN / OTP payloads pre-Zod

---

## 3. Authoritative API Endpoints (`/api/v1/payments/*`)

### Tenant & Customer Endpoints (`authenticateAllowLockedBilling`)
- `GET /api/v1/payments/channels` — Live 9-provider readiness, Company Agent MoMo `0554594193`, and 11 state descriptions
- `POST /api/v1/payments/invoices` & `GET /api/v1/payments/invoices` & `GET /api/v1/payments/invoices/:invoiceId`
- `POST /api/v1/payments/initiate` — Atomic row-locked initiation, idempotency protection, Ghana MoMo validation, honest device/app fallback
- `POST /api/v1/payments/bank-submissions` — Submit Bank Transfer, Bank Deposit Slip, or Agent MoMo transfer reference (`UNDER_REVIEW`)
- `POST /api/v1/payments/bank-submissions/:submissionId/review` — `TENANT_ADMIN` review of `WORKSHOP_SERVICE` / `BANK_SETTLEMENT` only (`403 FORBIDDEN_ROLE` if attempting to self-approve `GBS_SUBSCRIPTION`)
- `GET /api/v1/payments/transactions`, `GET /transactions/:idOrRef`, `POST /transactions/:idOrRef/verify`, `/cancel`, `/retry`, `/refund`
- `GET /api/v1/payments/transactions/:idOrRef/receipt.pdf` — Branded PDFKit receipt with SHA-256 verification hash (`402 PAYSTACK_PAYMENT_NOT_CONFIRMED` prior to settlement)
- `GET /api/v1/payments/reports/summary` & `GET /api/v1/payments/reports/export` (CSV)

### Cryptographic Webhook Receiver (Unauthenticated, HMAC-Verified)
- `POST /api/v1/payments/webhooks/:providerCode` — Exempted from maintenance-mode lockout, cryptographically verified via `req.rawBody`, logs every delivery into `payment_webhook_deliveries`, atomically settles `payment_invoices` (`PARTIALLY_PAID` / `PAID`), and deduplicates replays.

### Hidden Developer Platform Payment Console (`/api/v1/payments/developer/*`, `authenticateDeveloper`)
- `GET /api/v1/payments/developer/overview` — Global revenue KPIs, pending `GBS_SUBSCRIPTION` & bank verification queue, gateway status, and webhook audit log
- `PATCH /api/v1/payments/developer/gateways/:providerCode` — Enable/disable provider channels
- `POST /api/v1/payments/developer/bank-submissions/:submissionId/review` — Authoritative Developer settlement/rejection for `GBS_SUBSCRIPTION` (Agent MoMo `0554594193`) and platform submissions
- `POST /api/v1/payments/developer/transactions/:transactionId/refund` — Audited platform refund
- `GET /api/v1/payments/developer/transactions/:idOrRef/receipt.pdf` & `GET /api/v1/payments/developer/reports/export`

---

## 4. Terminal Request HTTP/HTTPS Status Matrix Verification Engine (`200`–`504`)

To verify that every HTTP/HTTPS status code in the RCCE contract returns deterministic JSON envelopes, `X-Request-Id: RCCE-...` headers, and exact status semantics directly from the terminal:

```bash
npm run verify:http
```

- **Backend Probe Engine:** `backend/src/monitoring/http-matrix.service.js`
- **Terminal CLI Script:** `scripts/verify-http-engine.js`
- **Live Health Endpoint:** `GET /api/v1/health/http-matrix`
- **Startup Gate:** Integrated as **Item 13 (`Request HTTP Status Engine (200-504)`)** in `npm run startup:verify`
- **All 22 Verified HTTP Statuses:**
  `200`, `201`, `202`, `204`, `304`, `400`, `401`, `402`, `403`, `404`, `405`, `408`, `409`, `413`, `422`, `423`, `429`, `500`, `501`, `502`, `503`, `504`

---

## 5. Production Environment Variables (Optional Live Gateway Activation)

Set any combination of the following secrets in Render Environment Variables to activate live automated provider collection (never committed to Git):

- `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_CALLBACK_URL`
- `HUBTEL_CLIENT_ID`, `HUBTEL_CLIENT_SECRET`, `HUBTEL_MERCHANT_ACCOUNT`
- `MTN_MOMO_SUBSCRIPTION_KEY`, `MTN_MOMO_API_USER`, `MTN_MOMO_TARGET_ENVIRONMENT`
- `PAYMENT_WEBHOOK_SECRET` (fallback webhook verification secret)
- `GBS_AGENT_MOMO_NUMBER` (defaults to `0554594193`)
- `GBS_AGENT_MOMO_NAME` (defaults to `Gabriel Kubi Osei-Appiah`)
