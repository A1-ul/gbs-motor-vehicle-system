'use strict';

const { query } = require('../config/database');
const { RESPONSE_CATALOGUE } = require('./rcce.catalogue');
const { evaluateBusinessRules } = require('./rcce.rules.engine');
const { emitDomainEvent, listDomainEvents } = require('./rcce.events.service');
const { sendRcceResponse } = require('./rcce.envelope.middleware');

function status(_req, res) {
  return sendRcceResponse(res, {
    code: 'OPERATION_SUCCESS',
    message: 'GBS Central System Response, Control and Communication Engine (GBS-RCCE) is active.',
    data: {
      engine: 'GBS-RCCE',
      architectureType: 'DETERMINISTIC_NON_AI_ENTERPRISE_CONTROL',
      catalogueSize: Object.keys(RESPONSE_CATALOGUE).length,
      capabilities: [
        'CENTRAL_RESPONSE_CATALOGUE',
        'STANDARDIZED_ENVELOPE_WITH_REQUEST_ID',
        'CENTRAL_BUSINESS_RULES_ENGINE',
        'GLOBAL_IDEMPOTENCY_GUARD',
        'EVENT_AND_NOTIFICATION_BUS'
      ]
    }
  });
}

async function getCatalogue(_req, res, next) {
  try {
    const dbRes = await query('SELECT response_code, category, http_status, default_message, severity FROM rcce_response_catalogue WHERE is_active = TRUE ORDER BY category ASC, response_code ASC');
    return sendRcceResponse(res, {
      code: 'OPERATION_SUCCESS',
      message: 'Centralized response catalogue retrieved successfully.',
      data: {
        totalCodes: dbRes.rows.length,
        catalogue: dbRes.rows
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function evaluateRules(req, res, next) {
  try {
    const evaluation = evaluateBusinessRules({
      requiredFields: req.body.requiredFields || [],
      payload: req.body.payload || {},
      actor: req.user,
      allowedRoles: req.body.allowedRoles || null,
      targetRecord: req.body.targetRecord || null,
      requiredApprovalState: req.body.requiredApprovalState || null,
      numericChecks: req.body.numericChecks || []
    });

    await emitDomainEvent({
      eventType: 'RCCE_RULE_EVALUATED',
      sourceModule: 'RCCE_RULES_ENGINE',
      tenantId: req.tenantId,
      actorId: req.user.id,
      actorRole: req.user.roleCode,
      requestId: req.requestId,
      outcome: evaluation.passed ? 'SUCCESS' : 'DENIED',
      responseCode: evaluation.code,
      payload: { violationsCount: evaluation.violations.length }
    });

    return sendRcceResponse(res, {
      code: evaluation.code,
      statusCode: evaluation.httpStatus,
      message: evaluation.message,
      data: evaluation,
      errors: evaluation.violations
    });
  } catch (err) {
    return next(err);
  }
}

async function getEvents(req, res, next) {
  try {
    const events = await listDomainEvents({
      tenantId: req.tenantId,
      eventType: req.query.eventType || null,
      limit: req.query.limit || 50
    });
    return sendRcceResponse(res, {
      code: 'OPERATION_SUCCESS',
      message: 'Organization domain events retrieved successfully.',
      data: { count: events.length, events }
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  status,
  getCatalogue,
  evaluateRules,
  getEvents
};
