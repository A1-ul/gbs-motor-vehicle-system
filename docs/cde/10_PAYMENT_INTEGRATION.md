# 10. Payment Integration & 4-Stage Backend Verification Documentation

**Module:** `backend/src/central_control/billing/cde-billing.service.js` (`Migration 019`) + Layer B Paystack Integration (`Migration 013`)  
**Zero-Trust Payment Rule:** **The backend NEVER trusts frontend payment success callbacks, browser redirects, or uploaded screenshots.**

---

## 1. Strict 4-Stage Verification Pipeline

```mermaid
flowchart LR
  S1["Stage 1: INITIATED\nPOST /billing/payments/initiate\n(Idempotency Key + Invoice Lock)"] --> S2["Stage 2: PROVIDER_CONFIRMED\nPOST /billing/payments/verify-callback\n(HMAC Webhook Signature + Exact Amount & Currency Match)"]
  S2 --> S3["Stage 3: SETTLED\nPOST /billing/payments/:txId/settle\n(SHA-256 Official Receipt RCPT-...)"]
  S3 --> S4["Stage 4: ACTIVATED\nPOST /billing/payments/:txId/activate-subscription\n(Activates Tenant Subscription)"]
```

## 2. Anti-Fraud Rejection Rules Verified by Tests (`phase58`, `phase67`)
- **Frontend-Only Trust Blocked:** Any payload carrying `frontendSuccess: true` or missing a genuine provider webhook signature is rejected immediately with `403 FRONTEND_PAYMENT_TRUST_FORBIDDEN`.
- **Signature Verification:** Provider webhooks verify HMAC signatures (`x-paystack-signature` SHA-512 on Layer B; HMAC-SHA256 provider secret on Layer A). Forged signatures return `403 INVALID_WEBHOOK_SIGNATURE` and log a SOC `PAYMENT_FRAUD_ATTEMPT` signal.
- **Amount & Currency Tampering Blocked:** Confirmed provider amount and currency MUST exactly match the server-side invoice total and currency; any discrepancy is rejected (`409 PAYMENT_AMOUNT_MISMATCH` / `409 PAYMENT_CURRENCY_MISMATCH`).
- **Premature Activation Blocked:** Attempting to settle or activate a transaction still in `INITIATED` state is rejected (`409 PAYMENT_NOT_VERIFIED`).

## 3. Supported Providers & Truthful Credential Status
- `PAYSTACK` (Ghana/Africa cards + Mobile Money) — requires `PAYSTACK_SECRET_KEY` & `PAYSTACK_PUBLIC_KEY` at runtime.
- `GHANA_MOMO` / `BANK_TRANSFER` / `INTERNATIONAL_GATEWAY` / `REGIONAL_PROVIDER` — supported in provider registry; unconfigured external gateway keys truthfully report `UNCONFIGURED` (never fabricated).
- Every settled transaction generates an immutable `cde_payment_receipts` record with SHA-256 verification digest.
