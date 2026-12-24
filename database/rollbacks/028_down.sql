-- =============================================================================
-- Rollback 028: Revert OEM Cable Pinouts & Brand-Specific Catalog Extensions
-- =============================================================================

DROP INDEX IF EXISTS idx_diag_cables_mfr_code;

ALTER TABLE vehicle_port_locations
  DROP COLUMN IF EXISTS pinout_notes;

ALTER TABLE diagnostic_cables
  DROP COLUMN IF EXISTS pinout_map,
  DROP COLUMN IF EXISTS socket_closeup_label,
  DROP COLUMN IF EXISTS manufacturer_code;
