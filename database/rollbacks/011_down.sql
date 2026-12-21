-- =============================================================================
-- Rollback 011: Blueprint Expansion I
-- =============================================================================

DROP TABLE IF EXISTS public.manufacturer_coverage_matrix;
DROP TABLE IF EXISTS public.fault_family_profiles;
DROP TABLE IF EXISTS public.instrument_readings;
DROP TABLE IF EXISTS public.physical_test_results;
DROP TABLE IF EXISTS public.knowledge_documents;
DROP TABLE IF EXISTS public.physical_test_protocols;

DELETE FROM public.manufacturer_protocol_profiles
WHERE protocol_code IN ('SAE_J1708_J1587', 'SAE_J2534', 'ISO_22900_MVCI');

DELETE FROM public.communication_protocols
WHERE code IN ('SAE_J1708_J1587', 'SAE_J2534', 'ISO_22900_MVCI');

ALTER TABLE public.communication_protocols
  DROP CONSTRAINT IF EXISTS communication_protocols_code_check;

ALTER TABLE public.communication_protocols
  ADD CONSTRAINT communication_protocols_code_check CHECK (code IN (
    'OBD_II_EOBD',
    'CAN',
    'CAN_FD',
    'UDS_ISO_14229',
    'DOIP_ISO_13400',
    'SAE_J1939',
    'MANUFACTURER_PROPRIETARY'
  ));
