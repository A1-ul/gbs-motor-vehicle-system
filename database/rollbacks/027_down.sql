-- =============================================================================
-- Rollback 027: GBS Universal AI Voice Assistant Schema
-- =============================================================================

DROP TABLE IF EXISTS gbs_ai_voice_audit_logs CASCADE;
DROP TABLE IF EXISTS gbs_ai_pending_confirmations CASCADE;
DROP TABLE IF EXISTS gbs_ai_conversation_turns CASCADE;
DROP TABLE IF EXISTS gbs_ai_voice_sessions CASCADE;
DROP TABLE IF EXISTS gbs_ai_knowledge_articles CASCADE;
DROP TABLE IF EXISTS gbs_ai_system_connectors CASCADE;
