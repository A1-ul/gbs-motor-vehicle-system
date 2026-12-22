-- Rollback 023: Remove Phase 14 Developer-to-Tenant Voice, Video & Multi-Tenant Conferencing Centre tables
DROP TABLE IF EXISTS cde_conference_events CASCADE;
DROP TABLE IF EXISTS cde_conference_participants CASCADE;
DROP TABLE IF EXISTS cde_conference_rooms CASCADE;
