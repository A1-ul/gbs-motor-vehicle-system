-- Rollback 033: Remove Staff Digital ID Cards & Custom Tenant Branding columns
BEGIN;

DELETE FROM rcce_response_catalogue
WHERE response_code IN ('TENANT_BRANDING_UPDATED', 'STAFF_ID_CARD_ISSUED');

DROP TABLE IF EXISTS staff_id_cards;

ALTER TABLE tenants
  DROP COLUMN IF EXISTS custom_logo_url,
  DROP COLUMN IF EXISTS custom_brand_name;

COMMIT;
