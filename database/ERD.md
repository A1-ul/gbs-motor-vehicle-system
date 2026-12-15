# GBS UIMDES (`GBS_MOTOR_VEHICLE_SYSTEM`) — PostgreSQL Enterprise ERD

**Authoritative Database Engine:** PostgreSQL 18 (`gbs_uimdes`)  
**Total Versioned Migrations:** 8 (`001`–`008`) with 1:1 Rollback Scripts (`001_down`–`008_down`)  
**Multi-Tenant Isolation:** Every tenant-owned table enforces `tenant_id UUID NOT NULL REFERENCES tenants(id)` with composite `(tenant_id, ...)` indexes and strict `ON DELETE RESTRICT` on audit, billing, and engineering records.

```mermaid
erDiagram
    SUBSCRIPTION_PLANS ||--o{ SUBSCRIPTIONS : defines
    TENANTS ||--|| INSTITUTIONS : has_profile
    TENANTS ||--o{ DEPARTMENTS : organizes
    TENANTS ||--o{ USERS : employs
    ROLES ||--o{ USERS : assigns_role
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : mapped_to
    USERS ||--o{ USER_SESSIONS : authenticates
    TENANTS ||--o{ SUBSCRIPTIONS : subscribes
    SUBSCRIPTIONS ||--o{ SUBSCRIPTION_HISTORY : tracks
    TENANTS ||--o{ INVOICES : billed
    INVOICES ||--o{ BILLING_TRANSACTIONS : paid_by

    DEVELOPER_ACCOUNTS ||--o{ DEVELOPER_DEVICES : verifies
    DEVELOPER_ACCOUNTS ||--o{ DEVELOPER_SESSIONS : establishes
    DEVELOPER_ACCOUNTS ||--o{ DEVELOPER_AUDIT_LOGS : records
    TENANTS ||--o{ TENANT_LOCATIONS : tracked_dev_only
    TENANT_LOCATIONS ||--o{ LOCATION_HISTORY : logs_route
    TENANTS ||--o{ GEOFENCES : bounded_by
    BACKUP_RECORDS ||--o{ RECOVERY_VALIDATIONS : verified_by

    MANUFACTURERS ||--o{ MACHINE_MODELS : produces
    MACHINE_MODELS ||--o{ MACHINE_GENERATIONS : versions
    MACHINE_GENERATIONS ||--o{ REGISTERED_MACHINES : instantiates
    TENANTS ||--o{ REGISTERED_MACHINES : owns
    MACHINE_GENERATIONS ||--o{ MACHINE_SYSTEMS : structured_into
    MACHINE_SYSTEMS ||--o{ COMPONENTS : contains
    COMPONENTS ||--o{ COMPONENT_CONNECTIONS : connects_to
    MACHINE_GENERATIONS ||--o{ MANUFACTURING_BLUEPRINTS : documents
    MACHINE_GENERATIONS ||--o{ ASSEMBLY_SEQUENCES : orders
    ASSEMBLY_SEQUENCES ||--o{ FASTENER_TORQUE_SPECS : specifies
    REGISTERED_MACHINES ||--|| DIGITAL_TWINS : mirrors

    DIAGNOSTIC_CABLES ||--o{ DEVICE_CONNECTIONS : connects_via
    COMMUNICATION_PROTOCOLS ||--o{ MANUFACTURER_PROTOCOL_PROFILES : profiles
    HARDWARE_DEVICES ||--o{ DEVICE_CONNECTIONS : bridges
    REGISTERED_MACHINES ||--o{ DEVICE_CONNECTIONS : establishes
    REGISTERED_MACHINES ||--o{ DIAGNOSTIC_SCANS : scanned_by
    DIAGNOSTIC_SCANS ||--o{ SCAN_SUBSYSTEM_RESULTS : details
    DIAGNOSTIC_SCANS ||--o{ DETECTED_FAULTS : identifies
    DETECTED_FAULTS ||--o{ ROOT_CAUSE_INVESTIGATIONS : investigated_by
    DETECTED_FAULTS ||--o{ FAULT_RESPONSE_CASES : managed_by
    FAULT_RESPONSE_CASES ||--o{ WRONG_ACTION_ALERTS : guards
    FAULT_RESPONSE_CASES ||--o{ REPAIR_WORKFLOWS : guides
    REPAIR_WORKFLOWS ||--o{ REPAIR_WORKFLOW_STEPS : tracks
    REPAIR_WORKFLOWS ||--o{ REPAIR_VERIFICATIONS : verified_by
    DETECTED_FAULTS ||--o{ REPLACEMENT_DECISIONS : recommends
    SPARE_PARTS_CATALOG ||--o{ PART_COMPATIBILITY_MATRIX : matches
    REGISTERED_MACHINES ||--o{ ENGINEERING_REPORTS : reports
    REGISTERED_MACHINES ||--o{ CONSULTATIONS : live_video_call
    TENANTS ||--o{ MIGRATION_JOBS : imports_data
```

## Migration Manifest
| Migration | Rollback | Core Domain |
| :--- | :--- | :--- |
| `001_enterprise_tenants_auth.sql` | `001_down.sql` | Multi-tenant SaaS, Institutions, RBAC Roles/Permissions, Users, Sessions, 13-state Subscriptions, Invoices & Billing |
| `002_developer_platform_locations.sql` | `002_down.sql` | Hidden Developer Accounts/MFA/Devices/Logs, Developer-Only Live GPS Locations/Geofences, Telemetry, Remote Controls, Encrypted Backups & Recovery Validations |
| `003_machines_anatomy_blueprints.sql` | `003_down.sql` | Manufacturers, Models, Versioned Generations, Registered Machines, MAAIE Anatomy Systems, Blueprints, Components, Connections, Digital Twins, Assembly Sequences & Torque Specs |
| `004_connectors_protocols_hardware.sql` | `004_down.sql` | Visual Diagnostic Cables, Port Locations, Protocols (OBD-II/CAN/CAN-FD/UDS/DoIP/J1939), Hardware Safety Devices, Motherboard & Signal Captures, Active Test Authorizations |
| `005_diagnostics_faults_heavy_duty.sql` | `005_down.sql` | Auto Full-System Scans, Engine Health Restoration, Sensors, Deep Faults, Early Warnings, Root-Cause Matrices, Heavy Equipment & 15-Point Excavator Checklists, Hydraulics, Wear, Load, Structural, Predictive & Lifespan |
| `006_ai_repair_guidance_verification.sql` | `006_down.sql` | AI Fault Response Cases, Wrong-Action Prevention Alerts, Escalations, Step-by-Step Repair Workflows, Mandatory Repair Verifications & Role Operating Guides |
| `007_parts_firmware_reports_consultation.sql` | `007_down.sql` | Spare Parts Catalog & Compatibility, Replacement Decisions, Firmware Diagnostics/Updates, Tamper-Evident Engineering Reports, Maintenance Schedules, Service History, Live Video/Voice Mesh Consultations |
| `008_migration_service_audit_history.sql` | `008_down.sql` | 12-Stage Data Migration Jobs/Templates/Row Logs, Durable PostgreSQL Job Queue, Notifications & Delivery Logs, Immutable Audit, Security & Activity Logs |
