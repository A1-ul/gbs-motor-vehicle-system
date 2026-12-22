# 02. Database Relationship Diagram & Schema Inventory

**Engine:** PostgreSQL 18 (Authoritative Production DB: Neon `neondb`; Isolated Demo DB: Neon `gbs_demo`)  
**Total Versioned Migrations:** `26` (`001` through `026`), each with a verified paired rollback in `database/rollbacks/001_down.sql`..`026_down.sql` and `DEFERRABLE INITIALLY IMMEDIATE` foreign keys for safe alphabetical V2 backup restoration.

---

## 1. Entity-Relationship Diagram (Layer A CDE + Layer B Operational Link)

```mermaid
erDiagram
  cde_developer_identities ||--o{ cde_developer_sessions : "owns sessions"
  cde_developer_identities ||--o{ cde_developer_passkeys : "registers passkeys"
  cde_developer_identities ||--o{ cde_developer_recovery_codes : "holds hashed codes"
  cde_developer_identities ||--o{ cde_dual_approval_requests : "requests / approves"
  cde_developer_identities ||--o{ cde_security_incidents : "investigates"

  cde_registered_systems ||--o{ cde_system_credentials : "independent HMAC keys"
  cde_registered_systems ||--o{ cde_global_tenants : "hosts tenants"
  cde_registered_systems ||--o{ cde_pricing_plans : "defines pricing"
  cde_registered_systems ||--o{ cde_system_health_snapshots : "reports health"
  cde_registered_systems ||--o{ cde_dr_policies : "defines RPO/RTO"
  cde_registered_systems ||--o{ cde_backup_governance_records : "stores encrypted backups"
  cde_registered_systems ||--o{ cde_controlled_deployments : "tracks staged releases"

  cde_global_tenants ||--o{ cde_signed_commands : "receives signed ops"
  cde_global_tenants ||--o{ cde_tenant_agreements : "locks pricing snapshot"
  cde_global_tenants ||--o{ cde_digital_licenses : "holds signed license"
  cde_global_tenants ||--o| cde_tenant_branding_profiles : "approved branding"
  cde_global_tenants ||--o| cde_tenant_registered_locations : "verified HQ location"
  cde_global_tenants ||--o{ cde_policy_deliveries : "acknowledges policies"

  cde_tenant_agreements ||--o{ cde_central_invoices : "generates invoices"
  cde_central_invoices ||--o{ cde_payment_transactions : "4-stage verification"
  cde_payment_transactions ||--o| cde_payment_receipts : "issues SHA-256 RCPT"

  cde_backup_governance_records ||--o{ cde_restore_drills : "verified restore drills"

  tenants ||--o{ users : "Layer B tenant users"
  tenants ||--o| subscriptions : "Layer B 13-state sub"
  tenants ||--o{ registered_machines : "Layer B fleet assets"
```

## 2. Complete 26-Migration Inventory

| Migration | Scope | Core Tables & Protections |
|---|---|---|
| `001`–`009` | Layer B UIMDES Core | Multi-tenant `tenants`, `institutions`, `users`, `user_sessions`, `subscriptions`, `invoices`, `registered_machines`, MAAIE anatomy, diagnostics, heavy-duty, repair, parts, firmware, reports, consultations, migrations, audit |
| `010`–`013` | Production Safety & Integrations | Environment identity (`system_environment`), record provenance, V2 backups, physical tests, persistent PostgreSQL BYTEA media vault, AI visual/audio diagnostics, OTP verification & Paystack receipts |
| `014` | Pool Engine Phase 2 | 11 composite multi-tenant performance indexes |
| `015` | UIOE Onboarding Engine | 21 normalized institutional onboarding, template studio, document vault & 3-month expiry lock tables |
| `016` | CDE Identity & Auth | `cde_developer_roles`, `cde_developer_identities`, `cde_developer_sessions`, `cde_developer_recovery_codes`, `cde_developer_passkeys`, `cde_camera_verification_logs`, `cde_dual_approval_requests`, `cde_managed_secrets_registry` |
| `017` | CDE System Registry & Commands | `cde_registered_systems`, `cde_system_credentials`, `cde_global_tenants`, `cde_signed_commands`, `cde_command_nonces` |
| `018` | CDE Intrusion Detection & SOC | `cde_soc_risk_policies`, `cde_security_signals`, `cde_security_incidents`, `cde_soc_evidence_records` |
| `019` | CDE Pricing & 4-Stage Payments | `cde_pricing_plans`, `cde_tenant_agreements`, `cde_central_invoices`, `cde_payment_transactions`, `cde_payment_receipts` |
| `020` | CDE Licensing & Branding | `cde_digital_licenses`, `cde_tenant_branding_profiles`, `cde_tenant_branding_requests` |
| `021` | CDE Currency & Multilingual | `cde_currencies`, `cde_exchange_rates`, `cde_language_packs`, `cde_translations`, `cde_tenant_locale_preferences` |
| `022` | CDE Mapping & Locations | `cde_tenant_registered_locations`, `cde_tenant_location_history` |
| `023` | CDE Conferencing Centre | `cde_conference_rooms`, `cde_conference_participants`, `cde_conference_events` |
| `024` | CDE Policies, Notifications & Gmail | `cde_company_policies`, `cde_policy_deliveries`, `cde_central_notifications`, `cde_gmail_oauth_connections` |
| `025` | CDE Immutable Audit & Monitoring | `cde_immutable_audit_ledger` (with `BEFORE UPDATE OR DELETE` tamper-blocking trigger), `cde_system_health_snapshots`, `cde_monitoring_alerts` |
| `026` | CDE Backup, DR & Deployments | `cde_dr_policies`, `cde_backup_governance_records`, `cde_restore_drills`, `cde_controlled_deployments` |

## 3. Referential & Tamper Integrity
- Every migration `001`–`026` is checksum-verified in `schema_migrations`.
- `database-migrations.test.js` proves full rollback (`026_down` → `001_down`) and clean re-application (`001` → `026`).
- `cde_immutable_audit_ledger` enforces PostgreSQL trigger `trg_cde_immutable_audit_no_modify` rejecting any `UPDATE` or `DELETE` at the database engine layer.
