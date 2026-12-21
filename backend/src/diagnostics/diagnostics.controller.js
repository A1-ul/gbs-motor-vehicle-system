'use strict';

const svc = require('./diagnostics.service');
const { query } = require('../config/database');

async function postAutoFullScan(req, res, next) {
  try {
    const out = await svc.runAutomaticFullScan(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getScans(req, res, next) {
  try {
    const scans = await svc.listScans(req.tenantId, req.query.machineId);
    res.status(200).json({ success: true, count: scans.length, scans });
  } catch (err) {
    next(err);
  }
}

async function getScan(req, res, next) {
  try {
    const data = await svc.getScanDetails(req.tenantId, req.params.scanId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getEngineHealth(req, res, next) {
  try {
    const data = await svc.getEngineHealth(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getFaults(req, res, next) {
  try {
    const faults = await svc.listFaults(req.tenantId, {
      machineId: req.query.machineId,
      status: req.query.status,
      severity: req.query.severity
    });
    res.status(200).json({ success: true, count: faults.length, faults });
  } catch (err) {
    next(err);
  }
}

async function getFaultDetail(req, res, next) {
  try {
    const fRes = await query(
      `SELECT df.*, rm.vin_or_serial, rm.production_year, mm.model_name, mf.name AS manufacturer_name
       FROM detected_faults df
       JOIN registered_machines rm ON rm.id = df.machine_id
       JOIN machine_models mm ON mm.id = rm.model_id
       JOIN manufacturers mf ON mf.id = mm.manufacturer_id
       WHERE df.id = $1 AND df.tenant_id = $2`,
      [req.params.faultId, req.tenantId]
    );
    if (fRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: { code: 'FAULT_NOT_FOUND', message: 'Diagnostic fault record not found in your organization.' }
      });
    }
    const [invRes, caseRes] = await Promise.all([
      query('SELECT * FROM root_cause_investigations WHERE fault_id = $1 AND tenant_id = $2 ORDER BY created_at DESC', [req.params.faultId, req.tenantId]),
      query('SELECT * FROM fault_response_cases WHERE fault_id = $1 AND tenant_id = $2 ORDER BY created_at DESC', [req.params.faultId, req.tenantId])
    ]);
    return res.status(200).json({
      success: true,
      fault: fRes.rows[0],
      investigations: invRes.rows,
      responseCases: caseRes.rows
    });
  } catch (err) {
    return next(err);
  }
}

async function clearDtc(req, res, next) {
  try {
    const out = await svc.clearMachineDtcSnapshot(req.tenantId, req.user, req.params.machineId, {
      reason: req.body.reason,
      safetyAdvisories: req.safetyAdvisories || []
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function postSensors(req, res, next) {
  try {
    const out = await svc.ingestSensorReadings(req.tenantId, req.user, req.params.machineId, req.body.readings);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getSensors(req, res, next) {
  try {
    const readings = await svc.listSensorReadings(req.tenantId, req.params.machineId, req.query.limit);
    res.status(200).json({ success: true, count: readings.length, readings });
  } catch (err) {
    next(err);
  }
}

async function getWarnings(req, res, next) {
  try {
    const warnings = await svc.listEarlyWarnings(req.tenantId, req.query.machineId);
    res.status(200).json({ success: true, count: warnings.length, warnings });
  } catch (err) {
    next(err);
  }
}

async function ackWarning(req, res, next) {
  try {
    const warning = await svc.acknowledgeWarning(req.tenantId, req.user, req.params.warningId);
    res.status(200).json({ success: true, warning });
  } catch (err) {
    next(err);
  }
}

async function postInvestigation(req, res, next) {
  try {
    const out = await svc.createRootCauseInvestigation(req.tenantId, req.user, req.params.faultId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getInvestigations(req, res, next) {
  try {
    const investigations = await svc.listFaultInvestigations(req.tenantId, req.params.faultId);
    res.status(200).json({ success: true, count: investigations.length, investigations });
  } catch (err) {
    next(err);
  }
}

async function confirmEvidence(req, res, next) {
  try {
    const investigation = await svc.confirmInvestigationEvidence(req.tenantId, req.user, req.params.investigationId, req.body);
    res.status(200).json({ success: true, investigation });
  } catch (err) {
    next(err);
  }
}

async function evaluatePredictive(req, res, next) {
  try {
    const out = await svc.evaluatePredictiveAndLifespan(req.tenantId, req.user, req.params.machineId);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getPredictive(req, res, next) {
  try {
    const data = await svc.getPredictiveOverview(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  postAutoFullScan,
  getScans,
  getScan,
  getEngineHealth,
  getFaults,
  getFaultDetail,
  clearDtc,
  postSensors,
  getSensors,
  getWarnings,
  ackWarning,
  postInvestigation,
  getInvestigations,
  confirmEvidence,
  evaluatePredictive,
  getPredictive
};
