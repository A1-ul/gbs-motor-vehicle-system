'use strict';

const repo = require('./ai-voice.repository');
const { ACTION_VERIFICATION_STATUSES, COMMAND_RISK_LEVELS } = require('./ai-voice.constants');
const { UIMDES_OPERATIONS_META, executeUimdesOperation } = require('./connectors/uimdes-local.connector');

function listAuthorizedOperationsForUser(actor) {
  const roleCode = String(actor?.roleCode || '').toUpperCase();
  return Object.entries(UIMDES_OPERATIONS_META)
    .filter(([, meta]) => meta.allowedRoles.includes(roleCode))
    .map(([operation, meta]) => ({
      operation,
      riskLevel: meta.riskLevel,
      requiresConfirmation: meta.riskLevel !== COMMAND_RISK_LEVELS.LEVEL_1_INFO,
      description: meta.description
    }));
}

/**
 * Central AI API Gateway:
 * Enforces system connector availability, server-side RBAC, risk-level confirmation gates,
 * tenant isolation (from verified JWT only), action execution, verification, and audit logging.
 */
async function executeGatewayOperation({
  tenantId,
  actor,
  systemId = 'gbs-motor-vehicle-system',
  operation,
  params = {},
  confirmationVerified = false
}) {
  const startedAt = Date.now();
  const roleCode = String(actor?.roleCode || '').toUpperCase();
  const connector = await repo.findSystemConnectorById(systemId);

  if (!connector) {
    const latencyMs = Date.now() - startedAt;
    await repo.recordVoiceAuditEvent({
      tenantId,
      userId: actor.id,
      roleCode,
      activeSystemId: systemId,
      eventType: 'GATEWAY_UNKNOWN_SYSTEM',
      actionName: operation,
      authorizationDecision: 'DENIED',
      executionStatus: ACTION_VERIFICATION_STATUSES.SERVICE_UNAVAILABLE,
      failureReason: `System ${systemId} not registered`,
      latencyMs
    });
    return {
      status: ACTION_VERIFICATION_STATUSES.SERVICE_UNAVAILABLE,
      verified: false,
      systemId,
      operation,
      latencyMs,
      spokenSummary: `System "${systemId}" is not registered in the GBS Universal AI Registry.`
    };
  }

  // Truthful external connector handling — NEVER fabricate data for unmounted external systems
  if (connector.adapter_status !== 'LIVE_CONNECTED' || connector.integration_mode !== 'NATIVE_LOCAL') {
    const latencyMs = Date.now() - startedAt;
    await repo.recordVoiceAuditEvent({
      tenantId,
      userId: actor.id,
      roleCode,
      activeSystemId: connector.system_id,
      eventType: 'GATEWAY_EXTERNAL_CONNECTOR_UNMOUNTED',
      actionName: operation,
      authorizationDecision: 'DENIED',
      executionStatus: ACTION_VERIFICATION_STATUSES.SERVICE_UNAVAILABLE,
      failureReason: 'External GBS system connector is registered but not yet mounted',
      latencyMs
    });
    return {
      status: ACTION_VERIFICATION_STATUSES.SERVICE_UNAVAILABLE,
      verified: false,
      systemId: connector.system_id,
      operation,
      latencyMs,
      spokenSummary: `${connector.system_name} is registered in the GBS Universal AI Registry, but its external live API connector is not yet mounted in this environment. I cannot retrieve live records from it until connected.`
    };
  }

  const opMeta = UIMDES_OPERATIONS_META[operation];
  if (!opMeta) {
    const latencyMs = Date.now() - startedAt;
    return {
      status: ACTION_VERIFICATION_STATUSES.VALIDATION_ERROR,
      verified: false,
      systemId: connector.system_id,
      operation,
      latencyMs,
      spokenSummary: `The requested operation "${operation}" is not an approved system function.`
    };
  }

  // Server-side RBAC check BEFORE executing anything
  if (!opMeta.allowedRoles.includes(roleCode)) {
    const latencyMs = Date.now() - startedAt;
    await repo.recordVoiceAuditEvent({
      tenantId,
      userId: actor.id,
      roleCode,
      activeSystemId: connector.system_id,
      eventType: 'GATEWAY_PERMISSION_DENIED',
      actionName: operation,
      authorizationDecision: 'DENIED',
      executionStatus: ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED,
      failureReason: `Role ${roleCode} is not authorized for ${operation}`,
      latencyMs
    });
    return {
      status: ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED,
      verified: true,
      systemId: connector.system_id,
      operation,
      riskLevel: opMeta.riskLevel,
      latencyMs,
      spokenSummary: `Your role (${roleCode}) does not have permission to execute "${operation}".`
    };
  }

  // Level 2 & Level 3 operational/high-risk mutations require explicit confirmation
  if (opMeta.riskLevel !== COMMAND_RISK_LEVELS.LEVEL_1_INFO && !confirmationVerified) {
    const latencyMs = Date.now() - startedAt;
    await repo.recordVoiceAuditEvent({
      tenantId,
      userId: actor.id,
      roleCode,
      activeSystemId: connector.system_id,
      eventType: 'GATEWAY_CONFIRMATION_REQUIRED',
      actionName: operation,
      authorizationDecision: 'REQUIRES_CONFIRMATION',
      executionStatus: ACTION_VERIFICATION_STATUSES.REQUIRES_CONFIRMATION,
      latencyMs
    });
    return {
      status: ACTION_VERIFICATION_STATUSES.REQUIRES_CONFIRMATION,
      verified: false,
      systemId: connector.system_id,
      operation,
      riskLevel: opMeta.riskLevel,
      latencyMs,
      spokenSummary: `The operation "${operation}" (${opMeta.riskLevel}) requires your explicit confirmation before I execute it.`
    };
  }

  // Execute through native UIMDES operational connector using trusted JWT tenantId & actor ONLY
  const result = await executeUimdesOperation({ tenantId, actor, operation, params });
  const latencyMs = Date.now() - startedAt;

  await repo.recordVoiceAuditEvent({
    tenantId,
    userId: actor.id,
    roleCode,
    activeSystemId: connector.system_id,
    eventType: 'GATEWAY_OPERATION_EXECUTED',
    actionName: operation,
    authorizationDecision: result.status === ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED ? 'DENIED' : 'ALLOWED',
    executionStatus: result.status,
    transactionRef: result.transactionRef || null,
    latencyMs
  });

  return {
    ...result,
    systemId: connector.system_id,
    operation,
    riskLevel: opMeta.riskLevel,
    latencyMs
  };
}

module.exports = {
  listAuthorizedOperationsForUser,
  executeGatewayOperation
};
