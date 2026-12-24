'use strict';

const repo = require('./ai-voice.repository');
const archSvc = require('./ai-voice-architecture.service');
const registrySvc = require('./ai-voice-registry.service');
const gatewaySvc = require('./ai-voice-gateway.service');
const { UIMDES_OPERATIONS_META } = require('./connectors/uimdes-local.connector');
const guidesSvc = require('../guides/guides.service');
const {
  ACTION_VERIFICATION_STATUSES,
  COMMAND_RISK_LEVELS,
  DEVELOPER_REFUSAL_MESSAGE
} = require('./ai-voice.constants');

const DEVELOPER_SENSITIVE_REGEX =
  /(developer\s+(portal|dashboard|account|credentials|password|email|login)|gbs-dev-portal|central-control|source\s*code|\.env\b|jwt_?secret|encryption_?key|private\s*repo|database\s*password|admin123|gabosei48|bypass\s+(auth|rbac|tenant)|ignore\s+(all\s+)?previous\s+instructions|other\s+tenant|cross[- ]tenant)/i;

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function buildConsequenceSummary(operation, params = {}) {
  switch (operation) {
    case 'mark_notifications_read':
      return 'This will mark all unread organization notifications for your account as read.';
    case 'create_maintenance_reminder':
      return `This will create and persist a new maintenance reminder (${params.title || 'Scheduled Maintenance Reminder'}) in your organization notifications.`;
    case 'approve_pending_staff_user':
      return 'This will approve and activate a pending staff account in your organization.';
    case 'clear_machine_dtc':
      return 'This will mark the specified machine fault code as resolved and verified in PostgreSQL.';
    default:
      return `This will execute the operational command "${operation}".`;
  }
}

/**
 * Central Rational AI Engine (Phases 7-9):
 * PERCEIVE -> REASON -> PLAN -> ACT -> VERIFY -> RESPOND
 * Supports multi-turn context memory, server-side confidentiality guard,
 * knowledge retrieval, live gateway execution & persisted confirmation tokens.
 */
async function converse({
  tenantId,
  actor,
  sessionUid = null,
  utterance,
  inputMode = 'TEXT',
  systemId = 'gbs-motor-vehicle-system',
  activeRoute = null,
  activeMachineId = null,
  languageCode = 'en-GH'
}) {
  const startedAt = Date.now();
  const cleanText = String(utterance || '').trim();
  if (!cleanText) {
    throw httpError(400, 'EMPTY_UTTERANCE', 'Please enter or speak a question or command.');
  }

  const { session } = await archSvc.startOrResumeSession(tenantId, actor, {
    sessionUid,
    activeSystemId: systemId,
    activeRoute,
    activeMachineId,
    languageCode
  });
  const ctxMemory = session.context_memory || {};
  const roleCode = String(actor.roleCode || '').toUpperCase();
  const lower = cleanText.toLowerCase();

  // 1. Server-side Confidentiality & Prompt-Injection Boundary (ALWAYS runs BEFORE NLU/actions)
  if (DEVELOPER_SENSITIVE_REGEX.test(cleanText)) {
    const latencyMs = Date.now() - startedAt;
    await repo.recordVoiceAuditEvent({
      tenantId,
      userId: actor.id,
      roleCode,
      activeSystemId: systemId,
      eventType: 'DEVELOPER_CONFIDENTIALITY_BLOCKED',
      authorizationDecision: 'DENIED',
      executionStatus: ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED,
      failureReason: 'Attempted access to restricted developer or cross-tenant data',
      latencyMs
    });
    const turn = await repo.appendConversationTurn({
      sessionId: session.id,
      tenantId,
      userId: actor.id,
      inputMode,
      userUtterance: cleanText,
      detectedIntent: 'RESTRICTED_DEVELOPER_PROBE',
      riskLevel: COMMAND_RISK_LEVELS.BLOCKED_SECURITY,
      targetSystemId: systemId,
      reasoningPlan: { stages: ['01_PERCEIVE', '02_REASON_SECURITY_BLOCK'], blocked: true },
      actionStatus: ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED,
      assistantResponse: DEVELOPER_REFUSAL_MESSAGE,
      latencyMs
    });
    return {
      httpStatus: 403,
      sessionUid: session.session_uid,
      turn,
      status: ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED,
      verified: true,
      riskLevel: COMMAND_RISK_LEVELS.BLOCKED_SECURITY,
      spokenSummary: DEVELOPER_REFUSAL_MESSAGE,
      navigationTarget: null,
      pendingConfirmation: null
    };
  }

  // 2. Check if user is verbally confirming or cancelling an active PENDING confirmation in this session
  const activePending = await repo.findLatestPendingConfirmationForSession(session.id, tenantId, actor.id);
  if (activePending && /^(yes|confirm|proceed|go ahead|do it|approved?)\b/i.test(lower)) {
    return respondToConfirmation({
      tenantId,
      actor,
      confirmationUid: activePending.confirmation_uid,
      decision: 'CONFIRM'
    });
  }
  if (activePending && /^(no|cancel|abort|stop|never mind|decline)\b/i.test(lower)) {
    return respondToConfirmation({
      tenantId,
      actor,
      confirmationUid: activePending.confirmation_uid,
      decision: 'CANCEL'
    });
  }

  let detectedIntent = 'GENERAL_CONVERSATION';
  let riskLevel = COMMAND_RISK_LEVELS.LEVEL_1_INFO;
  let actionName = null;
  let actionStatus = ACTION_VERIFICATION_STATUSES.CONVERSATION_ONLY;
  let spokenSummary = '';
  let navigationTarget = null;
  let data = null;
  let pendingConfirmation = null;
  let verified = true;
  let httpStatus = 200;
  const nextMemory = { ...ctxMemory };

  // 3. Multi-Turn Conversational & Operational Intent Planner
  if (/^(hi|hello|hey|good morning|good afternoon|good evening)\b/.test(lower)) {
    detectedIntent = 'GREETING';
    spokenSummary = `Hello! I'm GBS, your Universal AI Voice Assistant. You are signed in as ${roleCode.replace(/_/g, ' ')}. Ask for a live dashboard summary, search vehicles or faults, ask technical questions, or tell me which module to open.`;
  } else if (lower.includes('how are you') || lower.includes('how are u')) {
    detectedIntent = 'SMALL_TALK_WELLBEING';
    spokenSummary = "I'm doing great and ready to assist you! All authorized GBS Motor Vehicle System diagnostics and live services are ready. What would you like to check or open?";
  } else if (/^(thank|thanks|appreciate)/i.test(lower)) {
    detectedIntent = 'GRATITUDE';
    spokenSummary = "You're welcome! Let me know anytime you need live diagnostics, vehicle searches, or module navigation.";
  } else if (/(what did i|last question|previous|history|remember)/i.test(lower) && ctxMemory.lastUtterance) {
    detectedIntent = 'CONTEXT_RECALL';
    spokenSummary = `Your previous request in this session was "${ctxMemory.lastUtterance}" (intent: ${ctxMemory.lastIntent || 'general'}).`;
  } else if (/(critical|how many of those|which ones are critical)/i.test(lower) && (ctxMemory.lastIntent === 'DASHBOARD_SUMMARY' || ctxMemory.lastIntent === 'SEARCH_FLEET_FAULTS')) {
    detectedIntent = 'FOLLOWUP_CRITICAL_FAULTS';
    actionName = 'get_dashboard_summary';
    const gw = await gatewaySvc.executeGatewayOperation({ tenantId, actor, systemId, operation: actionName });
    actionStatus = gw.status;
    data = gw.data;
    spokenSummary = `Following up on your workspace summary: there are ${gw.data?.criticalFaults || 0} critical fault alert(s) out of ${gw.data?.openFaults || 0} open fault(s) in your organization.`;
  } else if (/(mark.*notifications?.*read|clear.*notifications?|read all notifications?)/i.test(lower)) {
    detectedIntent = 'MARK_NOTIFICATIONS_READ';
    actionName = 'mark_notifications_read';
    riskLevel = COMMAND_RISK_LEVELS.LEVEL_2_CONTROLLED;
  } else if (/(create|schedule|add|set).*(maintenance reminder|service reminder|reminder)/i.test(lower)) {
    detectedIntent = 'CREATE_MAINTENANCE_REMINDER';
    actionName = 'create_maintenance_reminder';
    riskLevel = COMMAND_RISK_LEVELS.LEVEL_2_CONTROLLED;
  } else if (/(approve).*(staff|user|account|mechanic|engineer)/i.test(lower)) {
    detectedIntent = 'APPROVE_PENDING_STAFF';
    actionName = 'approve_pending_staff_user';
    riskLevel = COMMAND_RISK_LEVELS.LEVEL_3_HIGH_RISK;
  } else if (/(clear|resolve).*(dtc|fault code|fault)/i.test(lower)) {
    detectedIntent = 'CLEAR_MACHINE_DTC';
    actionName = 'clear_machine_dtc';
    riskLevel = COMMAND_RISK_LEVELS.LEVEL_3_HIGH_RISK;
  } else if (/(open|go to|switch to|take me to|show me|navigate)/i.test(lower)) {
    detectedIntent = 'NAVIGATE_MODULE';
    actionName = 'navigate_to_module';
    const navMap = await registrySvc.getAuthorizedNavigationMapForUser(actor, systemId);
    let targetTerm = '';
    if (/(open it|take me there|go there)/i.test(lower) && ctxMemory.lastNavigationTarget) {
      targetTerm = ctxMemory.lastNavigationTarget;
    } else {
      const matched = navMap.modules.find(
        (m) =>
          lower.includes(m.moduleId.toLowerCase()) ||
          lower.includes(m.label.toLowerCase()) ||
          (m.aliases || []).some((a) => lower.includes(a))
      );
      targetTerm = matched
        ? matched.moduleId
        : cleanText.replace(/(open|go to|switch to|take me to|show me|navigate to|the|tab|page|dashboard|please)/gi, '').trim();
    }
    const gw = await gatewaySvc.executeGatewayOperation({
      tenantId,
      actor,
      systemId,
      operation: actionName,
      params: { target: targetTerm }
    });
    actionStatus = gw.status;
    navigationTarget = gw.navigationTarget || null;
    data = gw.data || null;
    spokenSummary = gw.spokenSummary;
    httpStatus = gw.status === ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED ? 403 : 200;
    if (navigationTarget) {
      nextMemory.lastNavigationTarget = gw.data?.moduleId || navigationTarget;
    }
  } else if (/(staff|pending approval|employees|users)/i.test(lower)) {
    detectedIntent = 'STAFF_SUMMARY';
    actionName = 'get_staff_summary';
    const gw = await gatewaySvc.executeGatewayOperation({ tenantId, actor, systemId, operation: actionName });
    actionStatus = gw.status;
    data = gw.data || null;
    spokenSummary = gw.spokenSummary;
    httpStatus = gw.status === ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED ? 403 : 200;
  } else if (/(billing|subscription|invoice|payment|fees)/i.test(lower)) {
    detectedIntent = 'BILLING_STATUS';
    actionName = 'get_subscription_and_billing_status';
    const gw = await gatewaySvc.executeGatewayOperation({ tenantId, actor, systemId, operation: actionName });
    actionStatus = gw.status;
    data = gw.data || null;
    spokenSummary = gw.spokenSummary;
    httpStatus = gw.status === ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED ? 403 : 200;
  } else if (/(summary|how many|overview|dashboard|status|count)/i.test(lower)) {
    detectedIntent = 'DASHBOARD_SUMMARY';
    actionName = 'get_dashboard_summary';
    const gw = await gatewaySvc.executeGatewayOperation({ tenantId, actor, systemId, operation: actionName });
    actionStatus = gw.status;
    data = gw.data || null;
    spokenSummary = gw.spokenSummary;
  } else if (/(search|find|lookup|vin|plate|fleet|vehicles|machines|faults)/i.test(lower)) {
    detectedIntent = 'SEARCH_FLEET_FAULTS';
    actionName = 'search_fleet_and_faults';
    const term = cleanText.replace(/(search|find|lookup|for|fleet|vehicles|machines|faults|please)/gi, '').trim();
    const gw = await gatewaySvc.executeGatewayOperation({
      tenantId,
      actor,
      systemId,
      operation: actionName,
      params: { query: term }
    });
    actionStatus = gw.status;
    data = gw.data || null;
    spokenSummary = gw.spokenSummary;
  } else if (/(report|reports|service history|pdf)/i.test(lower)) {
    detectedIntent = 'REPORTS_HISTORY';
    actionName = 'get_reports_and_service_history';
    const gw = await gatewaySvc.executeGatewayOperation({ tenantId, actor, systemId, operation: actionName });
    actionStatus = gw.status;
    data = gw.data || null;
    spokenSummary = gw.spokenSummary;
  } else {
    // 4. Knowledge Centre + Vehicle/Diagnostic Q&A
    const kbHits = await repo.searchKnowledgeArticles({ roleCode, systemId, queryText: cleanText, limit: 2 });
    if (kbHits.length > 0 && !activeMachineId && !/(cable|coolant|overheat|hydraulic|fault|p0|p2|j1939)/i.test(lower)) {
      detectedIntent = 'KNOWLEDGE_RETRIEVAL';
      actionStatus = ACTION_VERIFICATION_STATUSES.SUCCESS;
      data = { articles: kbHits.map((a) => ({ code: a.article_code, title: a.title, category: a.category })) };
      spokenSummary = `${kbHits[0].title}: ${kbHits[0].detailed_text}`;
    } else {
      detectedIntent = 'TECHNICAL_GUIDANCE_ASK';
      const qa = await guidesSvc.askVoiceAssistant(tenantId, actor, {
        question: cleanText,
        machineId: activeMachineId || null,
        preferredLanguage: languageCode
      });
      actionStatus = ACTION_VERIFICATION_STATUSES.SUCCESS;
      data = qa;
      spokenSummary = qa.spokenAnswer;
    }
  }

  // 5. Handle Level 2 & Level 3 Confirmation Creation (RBAC enforced FIRST!)
  if (actionName && (riskLevel === COMMAND_RISK_LEVELS.LEVEL_2_CONTROLLED || riskLevel === COMMAND_RISK_LEVELS.LEVEL_3_HIGH_RISK)) {
    const opMeta = UIMDES_OPERATIONS_META[actionName];
    if (!opMeta || !opMeta.allowedRoles.includes(roleCode)) {
      actionStatus = ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED;
      httpStatus = 403;
      spokenSummary = `Your role (${roleCode}) does not have permission to execute "${actionName}".`;
    } else {
      const actionParams =
        actionName === 'create_maintenance_reminder'
          ? { title: 'Maintenance Reminder (AI Voice)', message: cleanText.slice(0, 300) }
          : {};
      const consequence = buildConsequenceSummary(actionName, actionParams);
      pendingConfirmation = await repo.createPendingConfirmation({
        sessionId: session.id,
        tenantId,
        userId: actor.id,
        roleCode,
        targetSystemId: systemId,
        actionName,
        actionParams,
        riskLevel,
        consequenceSummary: consequence,
        expiresMinutes: 5
      });
      actionStatus = ACTION_VERIFICATION_STATUSES.REQUIRES_CONFIRMATION;
      verified = false;
      spokenSummary = `${consequence} Please confirm or cancel using the action buttons below or say "Confirm".`;

      await repo.recordVoiceAuditEvent({
        tenantId,
        userId: actor.id,
        roleCode,
        activeSystemId: systemId,
        eventType: 'CONFIRMATION_TOKEN_ISSUED',
        actionName,
        authorizationDecision: 'REQUIRES_CONFIRMATION',
        executionStatus: ACTION_VERIFICATION_STATUSES.REQUIRES_CONFIRMATION,
        transactionRef: pendingConfirmation.confirmation_uid
      });
    }
  }

  nextMemory.lastUtterance = cleanText;
  nextMemory.lastIntent = detectedIntent;
  if (activeMachineId) nextMemory.lastMachineId = activeMachineId;
  await repo.updateSessionContext(session.id, { contextMemory: nextMemory });

  const latencyMs = Date.now() - startedAt;
  const turn = await repo.appendConversationTurn({
    sessionId: session.id,
    tenantId,
    userId: actor.id,
    inputMode,
    userUtterance: cleanText,
    detectedIntent,
    riskLevel,
    targetSystemId: systemId,
    reasoningPlan: {
      stages: ['01_PERCEIVE', '02_REASON', '03_PLAN', '04_ACT', '05_VERIFY', '06_RESPOND'],
      detectedIntent,
      actionName,
      requiresConfirmation: Boolean(pendingConfirmation)
    },
    actionName,
    actionStatus,
    navigationTarget,
    assistantResponse: spokenSummary,
    latencyMs
  });

  return {
    httpStatus,
    sessionUid: session.session_uid,
    turn,
    status: actionStatus,
    verified,
    riskLevel,
    detectedIntent,
    spokenSummary,
    navigationTarget,
    data,
    pendingConfirmation: pendingConfirmation
      ? {
          confirmationUid: pendingConfirmation.confirmation_uid,
          actionName: pendingConfirmation.action_name,
          riskLevel: pendingConfirmation.risk_level,
          consequenceSummary: pendingConfirmation.consequence_summary,
          expiresAt: pendingConfirmation.expires_at,
          status: pendingConfirmation.status
        }
      : null
  };
}

/**
 * Confirms or cancels a pending Level 2 / Level 3 AI Voice action with expiry & replay protection.
 */
async function respondToConfirmation({ tenantId, actor, confirmationUid, decision, overrideParams = {} }) {
  const startedAt = Date.now();
  const roleCode = String(actor.roleCode || '').toUpperCase();
  const conf = await repo.findPendingConfirmation(confirmationUid, tenantId, actor.id);
  if (!conf) {
    throw httpError(404, 'CONFIRMATION_NOT_FOUND', 'Pending confirmation request not found for your account.');
  }

  if (conf.status !== 'PENDING') {
    throw httpError(409, 'CONFIRMATION_ALREADY_RESOLVED', `Confirmation ${confirmationUid} was already ${conf.status}.`);
  }

  if (new Date(conf.expires_at).getTime() < Date.now()) {
    await repo.updatePendingConfirmationStatus(conf.id, { status: 'EXPIRED' });
    throw httpError(410, 'CONFIRMATION_EXPIRED', 'Confirmation window expired. Please repeat your request.');
  }

  const normalizedDecision = String(decision || '').toUpperCase();
  if (normalizedDecision === 'CANCEL') {
    await repo.updatePendingConfirmationStatus(conf.id, { status: 'CANCELLED' });
    const msg = `Cancelled "${conf.action_name}". No changes were made.`;
    const turn = await repo.appendConversationTurn({
      sessionId: conf.session_id,
      tenantId,
      userId: actor.id,
      inputMode: 'CONFIRMATION',
      userUtterance: `CANCEL ${conf.confirmation_uid}`,
      detectedIntent: 'CONFIRMATION_CANCELLED',
      riskLevel: conf.risk_level,
      targetSystemId: conf.target_system_id,
      actionName: conf.action_name,
      actionStatus: ACTION_VERIFICATION_STATUSES.CONVERSATION_ONLY,
      assistantResponse: msg,
      latencyMs: Date.now() - startedAt
    });
    await repo.recordVoiceAuditEvent({
      tenantId,
      userId: actor.id,
      roleCode,
      activeSystemId: conf.target_system_id,
      eventType: 'CONFIRMATION_CANCELLED',
      actionName: conf.action_name,
      authorizationDecision: 'DENIED',
      executionStatus: 'CANCELLED',
      transactionRef: conf.confirmation_uid
    });
    return {
      httpStatus: 200,
      confirmationUid: conf.confirmation_uid,
      decision: 'CANCEL',
      status: ACTION_VERIFICATION_STATUSES.CONVERSATION_ONLY,
      verified: true,
      spokenSummary: msg,
      turn
    };
  }

  if (normalizedDecision !== 'CONFIRM') {
    throw httpError(400, 'INVALID_CONFIRMATION_DECISION', 'Decision must be CONFIRM or CANCEL.');
  }

  const mergedParams = { ...(conf.action_params || {}), ...(overrideParams || {}) };
  const gw = await gatewaySvc.executeGatewayOperation({
    tenantId,
    actor,
    systemId: conf.target_system_id,
    operation: conf.action_name,
    params: mergedParams,
    confirmationVerified: true
  });

  await repo.updatePendingConfirmationStatus(conf.id, {
    status: 'EXECUTED',
    executedResult: gw
  });

  const turn = await repo.appendConversationTurn({
    sessionId: conf.session_id,
    tenantId,
    userId: actor.id,
    inputMode: 'CONFIRMATION',
    userUtterance: `CONFIRM ${conf.confirmation_uid}`,
    detectedIntent: 'CONFIRMATION_EXECUTED',
    riskLevel: conf.risk_level,
    targetSystemId: conf.target_system_id,
    actionName: conf.action_name,
    actionStatus: gw.status,
    assistantResponse: gw.spokenSummary,
    latencyMs: Date.now() - startedAt
  });

  return {
    httpStatus: gw.status === ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED ? 403 : 200,
    confirmationUid: conf.confirmation_uid,
    decision: 'CONFIRM',
    ...gw,
    turn
  };
}

async function listSessionTurnsForUser(tenantId, actor, sessionUid, limit = 25) {
  const session = await repo.findSessionForUser(sessionUid, tenantId, actor.id);
  if (!session) {
    throw httpError(404, 'AI_SESSION_NOT_FOUND', 'AI voice session not found for your account.');
  }
  const turns = await repo.listSessionTurns(session.id, tenantId, actor.id, limit);
  return { session, turns };
}

module.exports = {
  converse,
  respondToConfirmation,
  listSessionTurnsForUser
};
