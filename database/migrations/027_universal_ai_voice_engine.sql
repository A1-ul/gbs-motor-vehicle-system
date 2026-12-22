-- =============================================================================
-- Migration 027: GBS Universal AI Voice Assistant (Option A + Hybrid Option C)
-- Central Rational AI Engine Schema (Zero Raw Audio Storage, Strict Tenant Isolation)
-- =============================================================================

-- 1. Universal AI System Connectors Registry (Pluggable Across All Current & Future GBS Products)
CREATE TABLE IF NOT EXISTS gbs_ai_system_connectors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  system_id VARCHAR(80) NOT NULL UNIQUE,
  system_name VARCHAR(180) NOT NULL,
  product_category VARCHAR(64) NOT NULL,
  description TEXT NOT NULL,
  integration_mode VARCHAR(40) NOT NULL CHECK (integration_mode IN ('NATIVE_LOCAL', 'EXTERNAL_API', 'EXTENSIBLE_TEMPLATE')),
  adapter_status VARCHAR(48) NOT NULL DEFAULT 'REGISTERED_EXTERNAL_CONNECTOR_READY' CHECK (adapter_status IN (
    'LIVE_CONNECTED', 'REGISTERED_EXTERNAL_CONNECTOR_READY', 'DEGRADED', 'OFFLINE'
  )),
  api_base_path VARCHAR(180),
  api_version VARCHAR(24) NOT NULL DEFAULT 'v1',
  supported_modules JSONB NOT NULL DEFAULT '[]'::jsonb,
  supported_operations JSONB NOT NULL DEFAULT '[]'::jsonb,
  role_route_map JSONB NOT NULL DEFAULT '{}'::jsonb,
  permission_requirements JSONB NOT NULL DEFAULT '{}'::jsonb,
  health_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
  version_tag VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_connectors_status ON gbs_ai_system_connectors(adapter_status, is_active);

-- 2. Central Versioned GBS Knowledge Centre (Permission-Filtered Retrieval)
CREATE TABLE IF NOT EXISTS gbs_ai_knowledge_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_code VARCHAR(80) NOT NULL UNIQUE,
  system_id VARCHAR(80) NOT NULL,
  category VARCHAR(32) NOT NULL CHECK (category IN (
    'COMPANY', 'PRODUCT', 'MODULE', 'OPERATIONAL', 'USER_GUIDE', 'TECHNICAL', 'SECURITY'
  )),
  module_key VARCHAR(64),
  title VARCHAR(220) NOT NULL,
  summary_text TEXT NOT NULL,
  detailed_text TEXT NOT NULL,
  keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_roles JSONB NOT NULL DEFAULT '["TENANT_ADMIN","ENGINEER","MECHANIC","MANUFACTURER_TECH","OPERATOR","VEHICLE_OWNER"]'::jsonb,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_knowledge_sys_cat ON gbs_ai_knowledge_articles(system_id, category, is_active);

-- 3. Authenticated Tenant-Isolated Voice & Chat Sessions (Zero Cross-User Leakage)
CREATE TABLE IF NOT EXISTS gbs_ai_voice_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_uid VARCHAR(64) NOT NULL UNIQUE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  role_code VARCHAR(40) NOT NULL,
  active_system_id VARCHAR(80) NOT NULL DEFAULT 'gbs-motor-vehicle-system',
  active_route VARCHAR(240),
  active_machine_id UUID,
  language_code VARCHAR(16) NOT NULL DEFAULT 'en-GH',
  voice_preferences JSONB NOT NULL DEFAULT '{"volume":1,"rate":1,"wakeWordEnabled":false,"voiceName":""}'::jsonb,
  context_memory JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_sessions_tenant_user ON gbs_ai_voice_sessions(tenant_id, user_id, last_activity_at DESC);

-- 4. Privacy-Safe Conversation Turns (Text Transcripts Only — ZERO Raw Audio Stored)
CREATE TABLE IF NOT EXISTS gbs_ai_conversation_turns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES gbs_ai_voice_sessions(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  turn_index INTEGER NOT NULL CHECK (turn_index >= 1),
  input_mode VARCHAR(24) NOT NULL DEFAULT 'TEXT' CHECK (input_mode IN ('VOICE', 'WAKE_WORD', 'TEXT', 'CONFIRMATION')),
  user_utterance TEXT NOT NULL,
  detected_intent VARCHAR(80) NOT NULL,
  risk_level VARCHAR(32) NOT NULL DEFAULT 'LEVEL_1_INFO' CHECK (risk_level IN (
    'LEVEL_1_INFO', 'LEVEL_2_CONTROLLED', 'LEVEL_3_HIGH_RISK', 'BLOCKED_SECURITY'
  )),
  target_system_id VARCHAR(80) NOT NULL DEFAULT 'gbs-motor-vehicle-system',
  reasoning_plan JSONB NOT NULL DEFAULT '{}'::jsonb,
  action_name VARCHAR(80),
  action_status VARCHAR(32) NOT NULL DEFAULT 'CONVERSATION_ONLY' CHECK (action_status IN (
    'CONVERSATION_ONLY', 'SUCCESS', 'FAILED', 'PENDING', 'REQUIRES_CONFIRMATION',
    'PERMISSION_DENIED', 'VALIDATION_ERROR', 'SERVICE_UNAVAILABLE', 'RESULT_UNCERTAIN'
  )),
  navigation_target VARCHAR(240),
  assistant_response TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_turns_session ON gbs_ai_conversation_turns(session_id, turn_index ASC);
CREATE INDEX IF NOT EXISTS idx_ai_turns_tenant ON gbs_ai_conversation_turns(tenant_id, created_at DESC);

-- 5. Explicit Confirmation Tokens for Level 2 / Level 3 Operational & Sensitive Actions
CREATE TABLE IF NOT EXISTS gbs_ai_pending_confirmations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  confirmation_uid VARCHAR(64) NOT NULL UNIQUE,
  session_id UUID NOT NULL REFERENCES gbs_ai_voice_sessions(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  role_code VARCHAR(40) NOT NULL,
  target_system_id VARCHAR(80) NOT NULL DEFAULT 'gbs-motor-vehicle-system',
  action_name VARCHAR(80) NOT NULL,
  action_params JSONB NOT NULL DEFAULT '{}'::jsonb,
  risk_level VARCHAR(32) NOT NULL CHECK (risk_level IN ('LEVEL_2_CONTROLLED', 'LEVEL_3_HIGH_RISK')),
  consequence_summary TEXT NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'EXECUTED')),
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ,
  executed_result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_confirmations_user ON gbs_ai_pending_confirmations(tenant_id, user_id, status);

-- 6. AI Voice Operational Audit & Performance Monitoring Log (Zero Raw Voice Recordings)
CREATE TABLE IF NOT EXISTS gbs_ai_voice_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_uid VARCHAR(64) NOT NULL UNIQUE,
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  role_code VARCHAR(40),
  active_system_id VARCHAR(80) NOT NULL DEFAULT 'gbs-motor-vehicle-system',
  event_type VARCHAR(64) NOT NULL,
  action_name VARCHAR(80),
  authorization_decision VARCHAR(32) NOT NULL CHECK (authorization_decision IN ('ALLOWED', 'DENIED', 'REQUIRES_CONFIRMATION')),
  execution_status VARCHAR(32) NOT NULL,
  transaction_ref VARCHAR(120),
  failure_reason TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_audit_tenant_created ON gbs_ai_voice_audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_audit_event_type ON gbs_ai_voice_audit_logs(event_type, created_at DESC);

-- =============================================================================
-- Seed Universal Option A GBS System Connectors (1 Live Local + 7 External/Extensible)
-- =============================================================================
INSERT INTO gbs_ai_system_connectors
  (system_id, system_name, product_category, description, integration_mode, adapter_status, api_base_path, supported_modules, supported_operations, role_route_map, health_status)
VALUES
  (
    'gbs-motor-vehicle-system',
    'GBS Motor Vehicle System (UIMDES)',
    'AUTOMOTIVE',
    'Universal Intelligent Machine Diagnostic & Engineering System with 43 active modules, 6 institutional user dashboards, 3D digital twins, heavy-duty intelligence, AI visual/audio diagnostics, and live workshop VCI bridge.',
    'NATIVE_LOCAL',
    'LIVE_CONNECTED',
    '/api/v1',
    '["overview","fleet","fleetHistory","diagnostics","cables","protocols","engineering","aiMedia","anatomy","heavy","firmware","repair","reports","migration","billing","consultation"]'::jsonb,
    '["get_dashboard_summary","search_fleet_and_faults","get_staff_summary","get_subscription_and_billing_status","navigate_to_module","query_knowledge_centre","mark_notifications_read","run_auto_full_scan","create_maintenance_reminder","approve_pending_staff_user","clear_machine_dtc"]'::jsonb,
    '{
      "TENANT_ADMIN": {"home":"/dashboard/admin","modules":["overview","fleet","fleetHistory","diagnostics","engineering","aiMedia","anatomy","repair","migration","billing"]},
      "ENGINEER": {"home":"/dashboard/engineer","modules":["home","diagnostics","engineering","aiMedia","fleetHistory","heavy","anatomy","repair","consultation"]},
      "MECHANIC": {"home":"/dashboard/mechanic","modules":["home","cables","engineering","aiMedia","repair","anatomy","consultation"]},
      "MANUFACTURER_TECH": {"home":"/dashboard/oem-tech","modules":["home","protocols","engineering","aiMedia","firmware","heavy","anatomy","consultation"]},
      "OPERATOR": {"home":"/dashboard/operator","modules":["safety","diagnostics","aiMedia","heavy","consultation"]},
      "VEHICLE_OWNER": {"home":"/dashboard/owner","modules":["summary","aiMedia","repair","reports","consultation"]}
    }'::jsonb,
    'HEALTHY'
  ),
  (
    'gbs-nsms',
    'GBS National School Management System',
    'EDUCATION',
    'Multi-school institutional platform managing students, teachers, attendance, school fees, admissions, timetables, examinations, and parent communication.',
    'EXTERNAL_API',
    'REGISTERED_EXTERNAL_CONNECTOR_READY',
    '/api/v1/ai-connector',
    '["students","teachers","parents","attendance","examinations","results","fees","finance","admissions","communication","timetables"]'::jsonb,
    '["get_dashboard_summary","search_records","get_attendance_report","get_fee_summary","navigate_to_module"]'::jsonb,
    '{}'::jsonb,
    'UNVERIFIED'
  ),
  (
    'gbs-hms',
    'GBS Hospital Management System',
    'HEALTHCARE',
    'Clinical and hospital administration platform covering patients, admissions, pharmacy, laboratory, appointments, billing, and medical records.',
    'EXTERNAL_API',
    'REGISTERED_EXTERNAL_CONNECTOR_READY',
    '/api/v1/ai-connector',
    '["patients","admissions","pharmacy","laboratory","billing","staff","appointments"]'::jsonb,
    '["get_dashboard_summary","search_records","get_admission_summary","navigate_to_module"]'::jsonb,
    '{}'::jsonb,
    'UNVERIFIED'
  ),
  (
    'gbs-ems',
    'GBS Examination Management System',
    'EXAMINATIONS',
    'National and institutional examination registration, seating, invigilation, grading, and verified result publication platform.',
    'EXTERNAL_API',
    'REGISTERED_EXTERNAL_CONNECTOR_READY',
    '/api/v1/ai-connector',
    '["candidates","exams","results","certificates"]'::jsonb,
    '["get_dashboard_summary","search_records","get_exam_results","navigate_to_module"]'::jsonb,
    '{}'::jsonb,
    'UNVERIFIED'
  ),
  (
    'gbs-lms',
    'GBS Loan & Microfinance System',
    'FINANCE',
    'Enterprise lending, borrower verification, repayment schedules, arrears monitoring, and portfolio reporting.',
    'EXTERNAL_API',
    'REGISTERED_EXTERNAL_CONNECTOR_READY',
    '/api/v1/ai-connector',
    '["borrowers","loans","repayments","arrears","reports"]'::jsonb,
    '["get_dashboard_summary","search_records","get_portfolio_summary","navigate_to_module"]'::jsonb,
    '{}'::jsonb,
    'UNVERIFIED'
  ),
  (
    'gbs-rems',
    'GBS Real Estate Management System',
    'REAL_ESTATE',
    'Property listings, tenant leases, rent collection, maintenance tickets, and agency accounting.',
    'EXTERNAL_API',
    'REGISTERED_EXTERNAL_CONNECTOR_READY',
    '/api/v1/ai-connector',
    '["properties","leases","rent","maintenance","reports"]'::jsonb,
    '["get_dashboard_summary","search_records","navigate_to_module"]'::jsonb,
    '{}'::jsonb,
    'UNVERIFIED'
  ),
  (
    'gbs-nsc',
    'GBS Network Security Centre',
    'CYBERSECURITY',
    'Enterprise network telemetry, intrusion monitoring, firewall compliance, and incident response.',
    'EXTERNAL_API',
    'REGISTERED_EXTERNAL_CONNECTOR_READY',
    '/api/v1/ai-connector',
    '["monitoring","alerts","incidents","compliance"]'::jsonb,
    '["get_dashboard_summary","get_security_alerts","navigate_to_module"]'::jsonb,
    '{}'::jsonb,
    'UNVERIFIED'
  ),
  (
    'gbs-pms',
    'GBS Police Management System',
    'PUBLIC_SAFETY',
    'Extensible law-enforcement case management, duty roster, dispatch, and evidence governance template.',
    'EXTENSIBLE_TEMPLATE',
    'REGISTERED_EXTERNAL_CONNECTOR_READY',
    '/api/v1/ai-connector',
    '["cases","dispatch","officers","evidence"]'::jsonb,
    '["get_dashboard_summary","navigate_to_module"]'::jsonb,
    '{}'::jsonb,
    'UNVERIFIED'
  )
ON CONFLICT (system_id) DO NOTHING;

-- =============================================================================
-- Seed Initial GBS Knowledge Centre Articles (Permission-Aware & Maintainable)
-- =============================================================================
INSERT INTO gbs_ai_knowledge_articles
  (article_code, system_id, category, module_key, title, summary_text, detailed_text, keywords, allowed_roles)
VALUES
  (
    'GBS-COMPANY-OVERVIEW',
    'gbs-motor-vehicle-system',
    'COMPANY',
    NULL,
    'About GBS Company of Management Systems',
    'GBS Company of Management Systems builds enterprise management and diagnostic platforms guided by the motto Intelligence Talks to Wisdom.',
    'GBS Company of Management Systems delivers secure multi-tenant management platforms across automotive diagnostics (UIMDES), schools, hospitals, examinations, loans, real estate, and cybersecurity, governed under strict role-based security and verified operational data.',
    '["gbs","company","about","motto","intelligence talks to wisdom","management system"]'::jsonb,
    '["TENANT_ADMIN","ENGINEER","MECHANIC","MANUFACTURER_TECH","OPERATOR","VEHICLE_OWNER"]'::jsonb
  ),
  (
    'UIMDES-DIAGNOSTICS-CABLES',
    'gbs-motor-vehicle-system',
    'MODULE',
    'diagnostics',
    'Diagnostics, Cable Matching & Local VCI Hardware Bridge',
    'Match the exact vehicle connector (OBD-II 16-pin, SAE J1939 9-pin/14-pin, J2534, DoIP), run an automatic full-system ECU scan, and stream live sensors safely in READ_ONLY default mode.',
    'The Diagnostics & Cables module pairs Visual Cable Identification with the Local Workshop VCI Hardware Bridge (WebSerial USB, WebBluetooth BLE, and local J2534/ELM327 bridge agent). Every detected DTC links directly to root-cause physical test protocols, 3D component localization, step-by-step repair workflows, and post-repair verification.',
    '["diagnostics","cable","obd","j1939","scan","dtc","ecu","vci","bridge","fault"]'::jsonb,
    '["TENANT_ADMIN","ENGINEER","MECHANIC","MANUFACTURER_TECH","OPERATOR"]'::jsonb
  ),
  (
    'UIMDES-HEAVY-DUTY',
    'gbs-motor-vehicle-system',
    'MODULE',
    'heavy',
    'Heavy-Duty & Hydraulics Intelligence',
    'Specialized diagnostics for excavators, bulldozers, haul trucks, loaders, cranes, and tractors including 15-point excavator checks, hydraulic pressure analysis, mechanical wear, and structural load safety.',
    'Heavy-Duty & Hydraulics provides 8 dedicated engines covering hydraulic pump/valve pressure consistency, undercarriage and bearing wear prediction, structural stress checks, pre-operation operator safety advisories, and J1939/J1708 heavy-equipment protocol diagnostics.',
    '["heavy","excavator","hydraulic","bulldozer","crane","truck","tractor","wear","load"]'::jsonb,
    '["TENANT_ADMIN","ENGINEER","MANUFACTURER_TECH","OPERATOR"]'::jsonb
  ),
  (
    'UIMDES-3D-ANATOMY',
    'gbs-motor-vehicle-system',
    'MODULE',
    'anatomy',
    '3D Vehicle Digital Twin & MAAIE Anatomy',
    'Inspect version-controlled 3D exploded machine assemblies, exact part coordinates, wiring/hose connections, and assembly torque sequences.',
    'The Machine Anatomy & Artificial Intelligence Engine (MAAIE) ensures technicians always view the exact production generation blueprint for the selected VIN/serial number, pinpointing faulty components in 3D space before disassembly.',
    '["3d","anatomy","twin","exploded","blueprint","torque","assembly","component"]'::jsonb,
    '["TENANT_ADMIN","ENGINEER","MECHANIC","MANUFACTURER_TECH"]'::jsonb
  ),
  (
    'UIMDES-REPAIR-REPORTS',
    'gbs-motor-vehicle-system',
    'MODULE',
    'repair',
    'Step-by-Step Repair Guidance, Parts Compatibility & PDF Engineering Reports',
    'Follow unrestricted step-by-step repair guidance with non-blocking safety advisories, verify OEM spare-parts compatibility, confirm post-repair health to prevent auto-reopening, and export certified PDF reports.',
    'The Repair & Verification Engine guides technicians through safe disassembly or direct bypass repair procedures, checks part SKU fitment against the exact machine generation, requires post-repair sensor/fault verification, and generates signed PDFKit engineering reports.',
    '["repair","parts","verify","verification","pdf","report","service","history","bypass"]'::jsonb,
    '["TENANT_ADMIN","ENGINEER","MECHANIC","MANUFACTURER_TECH","VEHICLE_OWNER"]'::jsonb
  ),
  (
    'UIMDES-AI-MEDIA-LAB',
    'gbs-motor-vehicle-system',
    'MODULE',
    'aiMedia',
    'AI Photo & Sound Diagnostic Lab',
    'Upload engine photos, leak images, dashboard warnings, or engine/bearing audio clips for structured visual and acoustic fault triage.',
    'The AI Photo & Sound Lab stores diagnostic media persistently in PostgreSQL and analyzes visual/audio clues with Gemini AI (when configured) or structured local preliminary triage, linking directly into guided physical test protocols.',
    '["photo","image","sound","audio","camera","media","ai lab","noise","leak"]'::jsonb,
    '["TENANT_ADMIN","ENGINEER","MECHANIC","MANUFACTURER_TECH","OPERATOR","VEHICLE_OWNER"]'::jsonb
  ),
  (
    'UIMDES-ADMIN-GOVERNANCE',
    'gbs-motor-vehicle-system',
    'OPERATIONAL',
    'billing',
    'Organization Staff Approvals, Subscriptions & Audit Governance',
    'Organization Administrators approve pending staff registrations, manage registered fleet assets, monitor the 3-month/renewal countdown, import Excel data via 12-stage migration, and review organization audit logs.',
    'Only Organization Administrators (TENANT_ADMIN) can approve or deactivate staff accounts, view role registration counts, access organization subscription/invoice billing, run 12-stage Excel fleet data migrations, and inspect tenant-scoped audit logs.',
    '["staff","approval","admin","subscription","billing","invoice","migration","audit","users"]'::jsonb,
    '["TENANT_ADMIN"]'::jsonb
  )
ON CONFLICT (article_code) DO NOTHING;
