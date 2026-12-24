'use strict';

const crypto = require('crypto');
const { query } = require('../config/database');

async function listSystemConnectors({ activeOnly = true } = {}) {
  const res = await query(
    `SELECT * FROM gbs_ai_system_connectors
     ${activeOnly ? 'WHERE is_active = TRUE' : ''}
     ORDER BY CASE WHEN adapter_status = 'LIVE_CONNECTED' THEN 0 ELSE 1 END, system_name ASC`
  );
  return res.rows;
}

async function findSystemConnectorById(systemId) {
  const res = await query(
    'SELECT * FROM gbs_ai_system_connectors WHERE LOWER(system_id) = LOWER($1) LIMIT 1',
    [systemId]
  );
  return res.rows[0] || null;
}

async function listKnowledgeArticles({ systemId = null, category = null, roleCode = null } = {}) {
  const conditions = ['is_active = TRUE'];
  const params = [];
  if (systemId) {
    params.push(systemId);
    conditions.push(`LOWER(system_id) = LOWER($${params.length})`);
  }
  if (category) {
    params.push(String(category).toUpperCase());
    conditions.push(`category = $${params.length}`);
  }
  if (roleCode) {
    params.push(JSON.stringify([String(roleCode).toUpperCase()]));
    conditions.push(`allowed_roles @> $${params.length}::jsonb`);
  }
  const res = await query(
    `SELECT * FROM gbs_ai_knowledge_articles
     WHERE ${conditions.join(' AND ')}
     ORDER BY category ASC, title ASC`,
    params
  );
  return res.rows;
}

async function createVoiceSession({
  tenantId,
  userId,
  roleCode,
  activeSystemId = 'gbs-motor-vehicle-system',
  activeRoute = null,
  activeMachineId = null,
  languageCode = 'en-GH',
  voicePreferences = null
}) {
  const sessionUid = `AIV-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const res = await query(
    `INSERT INTO gbs_ai_voice_sessions
      (session_uid, tenant_id, user_id, role_code, active_system_id, active_route, active_machine_id, language_code, voice_preferences)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
     RETURNING *`,
    [
      sessionUid,
      tenantId,
      userId,
      roleCode,
      activeSystemId,
      activeRoute,
      activeMachineId || null,
      languageCode,
      JSON.stringify(voicePreferences || { volume: 1, rate: 1, wakeWordEnabled: false, voiceName: '' })
    ]
  );
  return res.rows[0];
}

async function findSessionForUser(sessionUidOrId, tenantId, userId) {
  const val = String(sessionUidOrId || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    isUuid
      ? 'SELECT * FROM gbs_ai_voice_sessions WHERE id = $1 AND tenant_id = $2 AND user_id = $3 LIMIT 1'
      : 'SELECT * FROM gbs_ai_voice_sessions WHERE session_uid = $1 AND tenant_id = $2 AND user_id = $3 LIMIT 1',
    [val, tenantId, userId]
  );
  return res.rows[0] || null;
}

async function findLatestActiveSessionForUser(tenantId, userId) {
  const res = await query(
    `SELECT * FROM gbs_ai_voice_sessions
     WHERE tenant_id = $1 AND user_id = $2 AND status = 'ACTIVE'
     ORDER BY last_activity_at DESC
     LIMIT 1`,
    [tenantId, userId]
  );
  return res.rows[0] || null;
}

async function updateSessionContext(sessionId, { activeSystemId, activeRoute, activeMachineId, languageCode, voicePreferences, contextMemory }) {
  const res = await query(
    `UPDATE gbs_ai_voice_sessions
     SET active_system_id = COALESCE($2, active_system_id),
         active_route = COALESCE($3, active_route),
         active_machine_id = COALESCE($4, active_machine_id),
         language_code = COALESCE($5, language_code),
         voice_preferences = COALESCE($6::jsonb, voice_preferences),
         context_memory = COALESCE($7::jsonb, context_memory),
         last_activity_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      sessionId,
      activeSystemId || null,
      activeRoute || null,
      activeMachineId || null,
      languageCode || null,
      voicePreferences ? JSON.stringify(voicePreferences) : null,
      contextMemory ? JSON.stringify(contextMemory) : null
    ]
  );
  return res.rows[0] || null;
}

async function listSessionTurns(sessionId, tenantId, userId, limit = 25) {
  const res = await query(
    `SELECT * FROM gbs_ai_conversation_turns
     WHERE session_id = $1 AND tenant_id = $2 AND user_id = $3
     ORDER BY turn_index DESC
     LIMIT $4`,
    [sessionId, tenantId, userId, Math.min(100, Math.max(1, Number(limit) || 25))]
  );
  return res.rows.reverse();
}

async function appendConversationTurn({
  sessionId,
  tenantId,
  userId,
  inputMode = 'TEXT',
  userUtterance,
  detectedIntent,
  riskLevel,
  targetSystemId,
  reasoningPlan = {},
  actionName = null,
  actionStatus = 'CONVERSATION_ONLY',
  navigationTarget = null,
  assistantResponse,
  latencyMs = 0
}) {
  const cntRes = await query('SELECT COALESCE(MAX(turn_index), 0)::int AS max_idx FROM gbs_ai_conversation_turns WHERE session_id = $1', [sessionId]);
  const nextIndex = (cntRes.rows[0]?.max_idx || 0) + 1;

  const res = await query(
    `INSERT INTO gbs_ai_conversation_turns
      (session_id, tenant_id, user_id, turn_index, input_mode, user_utterance, detected_intent, risk_level,
       target_system_id, reasoning_plan, action_name, action_status, navigation_target, assistant_response, latency_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15)
     RETURNING *`,
    [
      sessionId,
      tenantId,
      userId,
      nextIndex,
      inputMode,
      userUtterance,
      detectedIntent,
      riskLevel,
      targetSystemId,
      JSON.stringify(reasoningPlan || {}),
      actionName,
      actionStatus,
      navigationTarget,
      assistantResponse,
      Math.max(0, Math.round(Number(latencyMs) || 0))
    ]
  );
  await query('UPDATE gbs_ai_voice_sessions SET last_activity_at = NOW() WHERE id = $1', [sessionId]);
  return res.rows[0];
}

async function recordVoiceAuditEvent({
  tenantId = null,
  userId = null,
  roleCode = null,
  activeSystemId = 'gbs-motor-vehicle-system',
  eventType,
  actionName = null,
  authorizationDecision = 'ALLOWED',
  executionStatus = 'SUCCESS',
  transactionRef = null,
  failureReason = null,
  latencyMs = 0,
  metadata = {}
}) {
  const auditUid = `AIVA-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const res = await query(
    `INSERT INTO gbs_ai_voice_audit_logs
      (audit_uid, tenant_id, user_id, role_code, active_system_id, event_type, action_name,
       authorization_decision, execution_status, transaction_ref, failure_reason, latency_ms, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
     RETURNING *`,
    [
      auditUid,
      tenantId,
      userId,
      roleCode,
      activeSystemId,
      eventType,
      actionName,
      authorizationDecision,
      executionStatus,
      transactionRef,
      failureReason,
      Math.max(0, Math.round(Number(latencyMs) || 0)),
      JSON.stringify(metadata || {})
    ]
  );
  return res.rows[0];
}

async function searchKnowledgeArticles({ roleCode, systemId = 'gbs-motor-vehicle-system', queryText = '', limit = 5 } = {}) {
  const articles = await listKnowledgeArticles({ systemId, roleCode });
  const words = String(queryText || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  if (words.length === 0) return articles.slice(0, limit);

  const scored = articles
    .map((art) => {
      const hay = `${art.title} ${art.summary_text} ${art.detailed_text} ${JSON.stringify(art.keywords || [])}`.toLowerCase();
      let score = 0;
      for (const w of words) {
        if (hay.includes(w)) score += 1;
      }
      return { art, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((x) => x.art);
}

async function createPendingConfirmation({
  sessionId,
  tenantId,
  userId,
  roleCode,
  targetSystemId = 'gbs-motor-vehicle-system',
  actionName,
  actionParams = {},
  riskLevel,
  consequenceSummary,
  expiresMinutes = 5
}) {
  const confirmationUid = `CONF-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const idempotencyKey = `AIV-IDEMP-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  const expiresAt = new Date(Date.now() + Math.max(1, Number(expiresMinutes) || 5) * 60000);
  const res = await query(
    `INSERT INTO gbs_ai_pending_confirmations
      (confirmation_uid, session_id, tenant_id, user_id, role_code, target_system_id, action_name, action_params,
       risk_level, consequence_summary, idempotency_key, status, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,'PENDING',$12)
     RETURNING *`,
    [
      confirmationUid,
      sessionId,
      tenantId,
      userId,
      roleCode,
      targetSystemId,
      actionName,
      JSON.stringify(actionParams || {}),
      riskLevel,
      consequenceSummary,
      idempotencyKey,
      expiresAt.toISOString()
    ]
  );
  return res.rows[0];
}

async function findPendingConfirmation(confirmationUid, tenantId, userId) {
  const res = await query(
    `SELECT * FROM gbs_ai_pending_confirmations
     WHERE confirmation_uid = $1 AND tenant_id = $2 AND user_id = $3
     LIMIT 1`,
    [confirmationUid, tenantId, userId]
  );
  return res.rows[0] || null;
}

async function findLatestPendingConfirmationForSession(sessionId, tenantId, userId) {
  const res = await query(
    `SELECT * FROM gbs_ai_pending_confirmations
     WHERE session_id = $1 AND tenant_id = $2 AND user_id = $3 AND status = 'PENDING'
     ORDER BY created_at DESC
     LIMIT 1`,
    [sessionId, tenantId, userId]
  );
  return res.rows[0] || null;
}

async function updatePendingConfirmationStatus(id, { status, executedResult = null }) {
  const normalized = String(status || '').toUpperCase();
  const isConfirmed = normalized === 'CONFIRMED' || normalized === 'EXECUTED';
  const res = await query(
    `UPDATE gbs_ai_pending_confirmations
     SET status = $2::varchar,
         confirmed_at = CASE WHEN $3::boolean THEN COALESCE(confirmed_at, NOW()) ELSE confirmed_at END,
         executed_result = COALESCE($4::jsonb, executed_result)
     WHERE id = $1
     RETURNING *`,
    [id, normalized, isConfirmed, executedResult ? JSON.stringify(executedResult) : null]
  );
  return res.rows[0] || null;
}

async function upsertKnowledgeArticle({
  articleCode,
  systemId = 'gbs-motor-vehicle-system',
  category = 'MODULE',
  moduleKey = null,
  title,
  summaryText,
  detailedText,
  keywords = [],
  allowedRoles = ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
  isActive = true
}) {
  const code = String(articleCode || '').trim().toUpperCase();
  const res = await query(
    `INSERT INTO gbs_ai_knowledge_articles
      (article_code, system_id, category, module_key, title, summary_text, detailed_text, keywords, allowed_roles, version_number, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,1,$10)
     ON CONFLICT (article_code) DO UPDATE SET
       system_id = EXCLUDED.system_id,
       category = EXCLUDED.category,
       module_key = EXCLUDED.module_key,
       title = EXCLUDED.title,
       summary_text = EXCLUDED.summary_text,
       detailed_text = EXCLUDED.detailed_text,
       keywords = EXCLUDED.keywords,
       allowed_roles = EXCLUDED.allowed_roles,
       is_active = EXCLUDED.is_active,
       version_number = gbs_ai_knowledge_articles.version_number + 1,
       updated_at = NOW()
     RETURNING *`,
    [
      code,
      systemId,
      String(category).toUpperCase(),
      moduleKey,
      title,
      summaryText,
      detailedText,
      JSON.stringify(keywords || []),
      JSON.stringify(allowedRoles || []),
      Boolean(isActive)
    ]
  );
  return res.rows[0];
}

async function getAiVoiceMonitoringSummary() {
  const [sessionsRes, turnsRes, auditStatsRes, connectorsRes, recentAuditsRes, knowledgeRes] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS total_sessions,
              COUNT(*) FILTER (WHERE status = 'ACTIVE')::int AS active_sessions
       FROM gbs_ai_voice_sessions`
    ),
    query(
      `SELECT COUNT(*)::int AS total_turns,
              COALESCE(ROUND(AVG(latency_ms)), 0)::int AS avg_latency_ms,
              COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms), 0)::int AS p95_latency_ms,
              COUNT(*) FILTER (WHERE action_status = 'FAILED')::int AS failed_turns,
              COUNT(*) FILTER (WHERE action_status = 'PERMISSION_DENIED')::int AS denied_turns
       FROM gbs_ai_conversation_turns`
    ),
    query(
      `SELECT
         COUNT(*) FILTER (WHERE event_type = 'WAKE_WORD_DETECTED')::int AS wake_word_triggers,
         COUNT(*) FILTER (WHERE event_type = 'STT_ERROR')::int AS stt_errors,
         COUNT(*) FILTER (WHERE event_type = 'AUDIO_PLAYBACK_FAILURE')::int AS audio_playback_failures,
         COUNT(*) FILTER (WHERE event_type = 'DEVELOPER_CONFIDENTIALITY_BLOCKED')::int AS confidentiality_blocks,
         COUNT(*) FILTER (WHERE execution_status = 'SERVICE_UNAVAILABLE')::int AS unavailable_connector_calls
       FROM gbs_ai_voice_audit_logs`
    ),
    listSystemConnectors({ activeOnly: false }),
    query(
      `SELECT audit_uid, tenant_id, role_code, active_system_id, event_type, action_name,
              authorization_decision, execution_status, failure_reason, latency_ms, created_at
       FROM gbs_ai_voice_audit_logs
       ORDER BY created_at DESC
       LIMIT 25`
    ),
    query('SELECT COUNT(*)::int AS total_articles, COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active_articles FROM gbs_ai_knowledge_articles')
  ]);

  return {
    sessions: sessionsRes.rows[0] || { total_sessions: 0, active_sessions: 0 },
    turns: turnsRes.rows[0] || { total_turns: 0, avg_latency_ms: 0, p95_latency_ms: 0, failed_turns: 0, denied_turns: 0 },
    telemetry: auditStatsRes.rows[0] || {
      wake_word_triggers: 0,
      stt_errors: 0,
      audio_playback_failures: 0,
      confidentiality_blocks: 0,
      unavailable_connector_calls: 0
    },
    knowledgeCentre: knowledgeRes.rows[0] || { total_articles: 0, active_articles: 0 },
    connectors: connectorsRes.map((c) => ({
      systemId: c.system_id,
      systemName: c.system_name,
      integrationMode: c.integration_mode,
      adapterStatus: c.adapter_status,
      healthStatus: c.health_status,
      versionTag: c.version_tag
    })),
    recentAuditEvents: recentAuditsRes.rows
  };
}

module.exports = {
  listSystemConnectors,
  findSystemConnectorById,
  listKnowledgeArticles,
  searchKnowledgeArticles,
  upsertKnowledgeArticle,
  getAiVoiceMonitoringSummary,
  createVoiceSession,
  findSessionForUser,
  findLatestActiveSessionForUser,
  updateSessionContext,
  listSessionTurns,
  appendConversationTurn,
  createPendingConfirmation,
  findPendingConfirmation,
  findLatestPendingConfirmationForSession,
  updatePendingConfirmationStatus,
  recordVoiceAuditEvent
};
