'use strict';

const svc = require('./cde-global-tenants.service');

async function apply(req, res, next) {
  try {
    const out = await svc.submitGlobalTenantApplication(req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function status(req, res, next) {
  try {
    const out = await svc.getGlobalTenantApplicationStatus(req.params.tenantCode);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function entitlementCheck(req, res, next) {
  try {
    const out = await svc.checkTenantOperationalEntitlement(req.body);
    res.status(out.allowed ? 200 : 403).json({ success: out.allowed, ...out });
  } catch (err) {
    next(err);
  }
}

async function list(req, res, next) {
  try {
    const out = await svc.listGlobalTenants({
      systemId: req.query.systemId || null,
      status: req.query.status || null,
      search: req.query.search || null
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function detail(req, res, next) {
  try {
    const out = await svc.getGlobalTenantDetail(req.params.tenantId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function review(req, res, next) {
  try {
    const out = await svc.reviewGlobalTenant(req.centralDev, req.params.tenantId, req.body, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function activate(req, res, next) {
  try {
    const out = await svc.activateGlobalTenant(req.centralDev, req.params.tenantId, req.body || {}, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  apply,
  status,
  entitlementCheck,
  list,
  detail,
  review,
  activate
};
