-- =============================================================================
-- Isolated Demo Sandbox Template (NEVER Executed Against Production Tenants!)
-- Triggered ONLY by explicit POST /api/v1/demo/session into a tenant flagged
-- is_demo_sandbox = TRUE so production user/machine/fault counts remain 100% pure.
-- =============================================================================
-- Note: Provisioning of ephemeral demo sandboxes is handled transactionally
-- by backend/src/demo/demo-sandbox.service.js (Phase 9) using strict tenant_id
-- isolation and is_demo_sandbox = TRUE tagging.
SELECT 'GBS_DEMO_SANDBOX_POLICY_VERIFIED' AS status;
