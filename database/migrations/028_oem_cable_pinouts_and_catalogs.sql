-- =============================================================================
-- Migration 028: OEM Diagnostic Cable Pinouts & Brand-Specific Catalog Extensions
-- Adds structured connector pinout specs & OEM tagging to diagnostic_cables
-- and pinout notes to vehicle_port_locations without breaking existing columns.
-- =============================================================================

ALTER TABLE diagnostic_cables
  ADD COLUMN IF NOT EXISTS manufacturer_code VARCHAR(40),
  ADD COLUMN IF NOT EXISTS socket_closeup_label VARCHAR(160),
  ADD COLUMN IF NOT EXISTS pinout_map JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE vehicle_port_locations
  ADD COLUMN IF NOT EXISTS pinout_notes TEXT;

CREATE INDEX IF NOT EXISTS idx_diag_cables_mfr_code ON diagnostic_cables(manufacturer_code);
