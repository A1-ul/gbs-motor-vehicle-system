-- =============================================================================
-- Migration 009: Widen VARCHAR bounds for CHECK enum literals in 003 & 005
-- =============================================================================

ALTER TABLE manufacturing_blueprints
  ALTER COLUMN documentation_completeness TYPE VARCHAR(40);

ALTER TABLE diagnostic_scans
  ALTER COLUMN overall_status TYPE VARCHAR(48);
