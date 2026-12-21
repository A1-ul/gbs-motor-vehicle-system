'use strict';

const engineeringService = require('./engineering.service');

async function getPhysicalTestProtocols(req, res, next) {
  try {
    const protocols = await engineeringService.listPhysicalTestProtocols({
      category: req.query.category || null
    });
    return res.status(200).json({ success: true, protocols });
  } catch (err) {
    return next(err);
  }
}

async function postPhysicalTestResult(req, res, next) {
  try {
    const out = await engineeringService.recordPhysicalTestResult({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      ...req.body
    });
    return res.status(201).json({ success: true, ...out });
  } catch (err) {
    return next(err);
  }
}

async function getPhysicalTestResults(req, res, next) {
  try {
    const results = await engineeringService.listPhysicalTestResults(req.tenantId, {
      machineId: req.query.machineId || null
    });
    return res.status(200).json({ success: true, results });
  } catch (err) {
    return next(err);
  }
}

async function postInstrumentReading(req, res, next) {
  try {
    const reading = await engineeringService.recordInstrumentReading({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      ...req.body
    });
    return res.status(201).json({ success: true, reading });
  } catch (err) {
    return next(err);
  }
}

async function getInstrumentReadings(req, res, next) {
  try {
    const readings = await engineeringService.listInstrumentReadings(req.tenantId, {
      machineId: req.query.machineId || null,
      instrumentType: req.query.instrumentType || null
    });
    return res.status(200).json({ success: true, readings });
  } catch (err) {
    return next(err);
  }
}

async function getFaultFamilies(req, res, next) {
  try {
    const faultFamilies = await engineeringService.listFaultFamilies({
      category: req.query.category || null
    });
    return res.status(200).json({ success: true, faultFamilies });
  } catch (err) {
    return next(err);
  }
}

async function postClassifyFaultFamily(req, res, next) {
  try {
    const classification = await engineeringService.classifyFaultFamily({
      ...req.body,
      tenantId: req.tenantId
    });
    return res.status(200).json({ success: true, ...classification });
  } catch (err) {
    return next(err);
  }
}

async function getKnowledgeDocuments(req, res, next) {
  try {
    const documents = await engineeringService.listKnowledgeDocuments({
      docType: req.query.docType || null,
      manufacturerId: req.query.manufacturerId || null,
      generationId: req.query.generationId || null,
      search: req.query.search || null
    });
    return res.status(200).json({ success: true, documents });
  } catch (err) {
    return next(err);
  }
}

async function getKnowledgeDocumentDetail(req, res, next) {
  try {
    const document = await engineeringService.getKnowledgeDocumentById(req.params.docId);
    return res.status(200).json({ success: true, document });
  } catch (err) {
    return next(err);
  }
}

async function getWiringDiagnostics(req, res, next) {
  try {
    const data = await engineeringService.getWiringDiagnostics(req.tenantId, {
      machineId: req.query.machineId || null,
      generationId: req.query.generationId || null
    });
    return res.status(200).json({ success: true, ...data });
  } catch (err) {
    return next(err);
  }
}

async function getFleetHistory(req, res, next) {
  try {
    const data = await engineeringService.getFleetDiagnosticHistory(req.tenantId, {
      status: req.query.status || null,
      search: req.query.search || null
    });
    return res.status(200).json({ success: true, ...data });
  } catch (err) {
    return next(err);
  }
}

async function getCoverageMatrix(req, res, next) {
  try {
    const data = await engineeringService.listManufacturerCoverageMatrix({
      coverageStatus: req.query.coverageStatus || null,
      manufacturerCode: req.query.manufacturerCode || null,
      search: req.query.search || null
    });
    return res.status(200).json({ success: true, ...data });
  } catch (err) {
    return next(err);
  }
}

async function postOfflineSync(req, res, next) {
  try {
    const out = await engineeringService.syncOfflineReadingsBatch({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      deviceLabel: req.body.deviceLabel || 'PWA Workshop Device',
      queuedItems: req.body.queuedItems || []
    });
    return res.status(200).json({ success: true, ...out });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getPhysicalTestProtocols,
  postPhysicalTestResult,
  getPhysicalTestResults,
  postInstrumentReading,
  getInstrumentReadings,
  getFaultFamilies,
  postClassifyFaultFamily,
  getKnowledgeDocuments,
  getKnowledgeDocumentDetail,
  getWiringDiagnostics,
  getFleetHistory,
  getCoverageMatrix,
  postOfflineSync
};
