-- Migration 022: GBS Central Developer Ecosystem — Phase 13 Tenant Location Registration & Interactive Mapping Console
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.
-- Privacy-by-design: Organization-level registered premises ONLY; zero covert worker/individual tracking;
-- IP-derived coordinates are NEVER accepted as verified physical premises.

CREATE TABLE IF NOT EXISTS cde_tenant_registered_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  global_tenant_id UUID NOT NULL UNIQUE REFERENCES cde_global_tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  country VARCHAR(80) NOT NULL DEFAULT 'Ghana',
  region VARCHAR(120),
  city VARCHAR(120),
  registered_address TEXT NOT NULL,
  latitude NUMERIC(10, 7),
  longitude NUMERIC(10, 7),
  location_consent_mode VARCHAR(32) NOT NULL DEFAULT 'MANUAL_ENTRY'
    CHECK (location_consent_mode IN ('EXPLICIT_GPS', 'MANUAL_ENTRY')),
  location_source VARCHAR(32) NOT NULL DEFAULT 'MANUAL_ADDRESS'
    CHECK (location_source IN ('EXPLICIT_BROWSER_GPS', 'MANUAL_ADDRESS', 'SURVEY_VERIFIED')),
  consent_notice_acknowledged BOOLEAN NOT NULL DEFAULT TRUE CHECK (consent_notice_acknowledged = TRUE),
  covert_worker_tracking_prohibited BOOLEAN NOT NULL DEFAULT TRUE CHECK (covert_worker_tracking_prohibited = TRUE),
  verification_status VARCHAR(24) NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (verification_status IN ('UNVERIFIED', 'VERIFIED', 'NEEDS_CORRECTION')),
  verified_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  verified_at TIMESTAMPTZ,
  verification_note TEXT,
  last_authorized_update_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  last_authorized_update_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_locations_geo ON cde_tenant_registered_locations(country, region, verification_status);

CREATE TABLE IF NOT EXISTS cde_tenant_location_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  previous_address TEXT,
  new_address TEXT NOT NULL,
  previous_latitude NUMERIC(10, 7),
  previous_longitude NUMERIC(10, 7),
  new_latitude NUMERIC(10, 7),
  new_longitude NUMERIC(10, 7),
  location_consent_mode VARCHAR(32) NOT NULL,
  change_reason TEXT,
  updated_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_loc_hist_tenant ON cde_tenant_location_history(global_tenant_id, recorded_at DESC);
