'use strict';

const service = require('./cde-mapping.service');

async function providerStatus(req, res, next) {
  try {
    res.json({ success: true, provider: service.getMappingProviderStatus() });
  } catch (err) {
    next(err);
  }
}

async function listTenantsMap(req, res, next) {
  try {
    const data = await service.listMappedTenants(req.centralDev, {
      systemId: req.query.systemId || null,
      country: req.query.country || null,
      region: req.query.region || null,
      verificationStatus: req.query.verificationStatus || null,
      licenseStatus: req.query.licenseStatus || null,
      subscriptionStatus: req.query.subscriptionStatus || null,
      search: req.query.search || null,
      clusterGridDeg: req.query.clusterGridDeg || 0.5
    });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getTenantDetail(req, res, next) {
  try {
    const data = await service.getTenantLocationDetail(req.centralDev, req.params.tenantId);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function upsertLocation(req, res, next) {
  try {
    const data = await service.registerOrUpdateTenantLocation(req.centralDev, req.params.tenantId, req.body, {
      ipAddress: req.ip
    });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function verifyLocation(req, res, next) {
  try {
    const data = await service.verifyTenantLocation(req.centralDev, req.params.tenantId, req.body, {
      ipAddress: req.ip
    });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  providerStatus,
  listTenantsMap,
  getTenantDetail,
  upsertLocation,
  verifyLocation
};
