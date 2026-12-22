'use strict';

const licensingService = require('./cde-licensing.service');
const brandingService = require('./cde-branding.service');

async function listLicenses(req, res, next) {
  try {
    const licenses = await licensingService.listLicenses({
      tenantId: req.query.tenantId || null,
      systemId: req.query.systemId || null,
      status: req.query.status || null
    });
    res.json({ success: true, total: licenses.length, licenses });
  } catch (err) {
    next(err);
  }
}

async function issueLicense(req, res, next) {
  try {
    const data = await licensingService.issueDigitalLicense(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function verifyLicense(req, res, next) {
  try {
    const verification = await licensingService.verifyDigitalLicense(req.body, { ipAddress: req.ip });
    res.json({ success: true, verification });
  } catch (err) {
    next(err);
  }
}

async function revokeLicense(req, res, next) {
  try {
    const data = await licensingService.revokeDigitalLicense(req.centralDev, req.params.licenseId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function submitBranding(req, res, next) {
  try {
    const data = await brandingService.submitBrandingRequest(req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function reviewBranding(req, res, next) {
  try {
    const data = await brandingService.reviewBrandingRequest(req.centralDev, req.params.requestId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listBrandingRequests(req, res, next) {
  try {
    const requests = await brandingService.listBrandingRequests({
      tenantId: req.query.tenantId || null,
      status: req.query.status || null
    });
    res.json({ success: true, total: requests.length, requests });
  } catch (err) {
    next(err);
  }
}

async function getActiveBranding(req, res, next) {
  try {
    const data = await brandingService.getActiveBrandingByTenantCode(req.params.tenantCode);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listLicenses,
  issueLicense,
  verifyLicense,
  revokeLicense,
  submitBranding,
  reviewBranding,
  listBrandingRequests,
  getActiveBranding
};
