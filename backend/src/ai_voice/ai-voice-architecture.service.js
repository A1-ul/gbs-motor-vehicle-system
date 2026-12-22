'use strict';

const repo = require('./ai-voice.repository');
const {
  RATIONAL_AGENT_STAGES,
  ACTION_VERIFICATION_STATUSES,
  COMMAND_RISK_LEVELS,
  WAKE_WORD_PHRASE,
  WAKE_WORD_GREETING,
  SUPPORTED_VOICE_LANGUAGES
} = require('./ai-voice.constants');

/**
 * Returns the live architectural status of the Universal GBS AI Voice Engine (Option A + Hybrid Option C).
 * Strictly reports truthful capability & external provider status without fabricating live external connections.
 */
async function getArchitectureStatus(actor) {
  const [connectors, knowledgeCountRes] = await Promise.all([
    repo.listSystemConnectors({ activeOnly: true }),
    repo.listKnowledgeArticles({ roleCode: actor?.roleCode || null })
  ]);

  const hasGeminiLlm = Boolean(process.env.GEMINI_API_KEY);
  const hasCloudTts = Boolean(process.env.ELEVENLABS_API_KEY || process.env.OPENAI_API_KEY);

  return {
    architectureMode: 'OPTION_A_UNIVERSAL_CENTRAL_AI',
    intelligencePlacement: 'OPTION_C_HYBRID_INTELLIGENCE',
    wakeWord: WAKE_WORD_PHRASE,
    greeting: WAKE_WORD_GREETING,
    rationalCycleStages: RATIONAL_AGENT_STAGES,
    riskLevels: Object.values(COMMAND_RISK_LEVELS),
    verificationStatuses: Object.values(ACTION_VERIFICATION_STATUSES),
    supportedLanguages: SUPPORTED_VOICE_LANGUAGES,
    zeroRawAudioStorage: true,
    serverSideSecurityBoundaryEnforced: true,
    providers: {
      browserWakeWordAndStt: 'ON_DEVICE_HYBRID_BROWSER_SPEECH_API',
      browserTts: 'ON_DEVICE_WEB_SPEECH_SYNTHESIS',
      cloudLlmReasoning: hasGeminiLlm ? 'GEMINI_CONFIGURED' : 'DETERMINISTIC_RATIONAL_ENGINE_ACTIVE',
      cloudTts: hasCloudTts ? 'CONFIGURED' : 'UNCONFIGURED'
    },
    connectedSystemsSummary: {
      totalRegistered: connectors.length,
      liveConnected: connectors.filter((c) => c.adapter_status === 'LIVE_CONNECTED').length,
      awaitingExternalConnector: connectors.filter((c) => c.adapter_status !== 'LIVE_CONNECTED').length
    },
    accessibleKnowledgeArticlesCount: knowledgeCountRes.length
  };
}

/**
 * Creates or resumes a strictly tenant-isolated, per-user AI Voice session.
 */
async function startOrResumeSession(tenantId, actor, payload = {}) {
  let session = null;
  if (payload.sessionUid) {
    session = await repo.findSessionForUser(payload.sessionUid, tenantId, actor.id);
  }
  if (!session && payload.resumeLatest !== false) {
    session = await repo.findLatestActiveSessionForUser(tenantId, actor.id);
  }
  if (!session) {
    session = await repo.createVoiceSession({
      tenantId,
      userId: actor.id,
      roleCode: actor.roleCode,
      activeSystemId: payload.activeSystemId || 'gbs-motor-vehicle-system',
      activeRoute: payload.activeRoute || null,
      activeMachineId: payload.activeMachineId || null,
      languageCode: payload.languageCode || 'en-GH',
      voicePreferences: payload.voicePreferences || null
    });
    await repo.recordVoiceAuditEvent({
      tenantId,
      userId: actor.id,
      roleCode: actor.roleCode,
      activeSystemId: session.active_system_id,
      eventType: 'AI_VOICE_SESSION_CREATED',
      authorizationDecision: 'ALLOWED',
      executionStatus: 'SUCCESS',
      transactionRef: session.session_uid
    });
  } else if (payload.activeRoute || payload.activeMachineId || payload.languageCode || payload.voicePreferences) {
    session = await repo.updateSessionContext(session.id, {
      activeSystemId: payload.activeSystemId,
      activeRoute: payload.activeRoute,
      activeMachineId: payload.activeMachineId,
      languageCode: payload.languageCode,
      voicePreferences: payload.voicePreferences
    });
  }

  const history = await repo.listSessionTurns(session.id, tenantId, actor.id, 20);
  return { session, history };
}

async function updatePreferences(tenantId, actor, sessionUid, { languageCode, voicePreferences, activeRoute, activeMachineId }) {
  const session = await repo.findSessionForUser(sessionUid, tenantId, actor.id);
  if (!session) {
    const err = new Error('AI voice session not found for your account.');
    err.statusCode = 404;
    err.code = 'AI_SESSION_NOT_FOUND';
    throw err;
  }
  const updated = await repo.updateSessionContext(session.id, {
    languageCode,
    voicePreferences,
    activeRoute,
    activeMachineId
  });
  return { session: updated };
}

module.exports = {
  getArchitectureStatus,
  startOrResumeSession,
  updatePreferences
};
