'use strict';

const policyService = require('./cde-policies.service');
const notifService = require('./cde-notifications-gmail.service');

async function publishPolicy(req, res, next) {
  try {
    const data = await policyService.publishCompanyPolicy(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listPolicies(req, res, next) {
  try {
    const policies = await policyService.listPolicies({
      category: req.query.category || null,
      status: req.query.status || null,
      targetScope: req.query.targetScope || null
    });
    res.json({ success: true, total: policies.length, policies });
  } catch (err) {
    next(err);
  }
}

async function getPolicy(req, res, next) {
  try {
    const data = await policyService.getPolicyDetail(req.params.policyId);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function acknowledgePolicy(req, res, next) {
  try {
    const data = await policyService.acknowledgePolicyDelivery(req.params.policyId, req.params.tenantCode, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function tenantPolicies(req, res, next) {
  try {
    const policies = await policyService.listTenantPolicies(req.params.tenantCode);
    res.json({ success: true, total: policies.length, policies });
  } catch (err) {
    next(err);
  }
}

async function gmailStatus(req, res, next) {
  try {
    const data = await notifService.getGmailOAuthStatus(req.centralDev);
    res.json({ success: true, gmailOAuth: data });
  } catch (err) {
    next(err);
  }
}

async function gmailConnect(req, res, next) {
  try {
    const data = await notifService.connectAuthorizedGmailOAuth(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function gmailRevoke(req, res, next) {
  try {
    const data = await notifService.revokeGmailOAuth(req.centralDev, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function sendNotification(req, res, next) {
  try {
    const data = await notifService.dispatchCentralNotification(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listNotifications(req, res, next) {
  try {
    const notifications = await notifService.listNotifications({
      category: req.query.category || null,
      severity: req.query.severity || null,
      tenantId: req.query.tenantId || null
    });
    res.json({ success: true, total: notifications.length, notifications });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  publishPolicy,
  listPolicies,
  getPolicy,
  acknowledgePolicy,
  tenantPolicies,
  gmailStatus,
  gmailConnect,
  gmailRevoke,
  sendNotification,
  listNotifications
};
