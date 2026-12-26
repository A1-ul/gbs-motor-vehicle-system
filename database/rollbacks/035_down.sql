-- Rollback Migration 035: Workshop & Mobile CCTV Surveillance Engine
BEGIN;

DELETE FROM rcce_response_catalogue
WHERE response_code IN ('CCTV_FOOTAGE_SAVED', 'CCTV_FOOTAGE_IGNORED');

DROP TABLE IF EXISTS cctv_footage_clips CASCADE;
DROP TABLE IF EXISTS cctv_camera_feeds CASCADE;

COMMIT;
