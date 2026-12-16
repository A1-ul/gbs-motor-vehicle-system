-- Rollback 009
ALTER TABLE diagnostic_scans
  ALTER COLUMN overall_status TYPE VARCHAR(32);

ALTER TABLE manufacturing_blueprints
  ALTER COLUMN documentation_completeness TYPE VARCHAR(24);
