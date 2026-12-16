'use strict';

const svc = require('./parts.service');

async function getCatalog(req, res, next) {
  try {
    const parts = await svc.listSparePartsCatalog(req.query.search);
    res.status(200).json({ success: true, count: parts.length, parts });
  } catch (err) {
    next(err);
  }
}

async function postPart(req, res, next) {
  try {
    const part = await svc.addSparePart(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, part });
  } catch (err) {
    next(err);
  }
}

async function verifyCompat(req, res, next) {
  try {
    const result = await svc.verifyPartCompatibility(req.tenantId, req.user, req.body);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function postRecommendation(req, res, next) {
  try {
    const recommendation = await svc.createReplacementRecommendation(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, recommendation });
  } catch (err) {
    next(err);
  }
}

async function getRecommendations(req, res, next) {
  try {
    const recommendations = await svc.listFaultRecommendations(req.tenantId, req.params.faultId);
    res.status(200).json({ success: true, count: recommendations.length, recommendations });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getCatalog,
  postPart,
  verifyCompat,
  postRecommendation,
  getRecommendations
};
