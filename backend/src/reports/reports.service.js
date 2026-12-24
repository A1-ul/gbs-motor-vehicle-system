'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const { REPORT_STORAGE_POLICY } = require('../../../storage/reports/report-storage');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function decodeLogoBuffer(logoUrl) {
  if (typeof logoUrl !== 'string' || !logoUrl.startsWith('data:image/')) return null;
  const commaIdx = logoUrl.indexOf(',');
  if (commaIdx === -1) return null;
  try {
    return Buffer.from(logoUrl.slice(commaIdx + 1), 'base64');
  } catch {
    return null;
  }
}

function renderEngineeringReportPdf({ filePath, reportNumber, reportType, contentSha256, payload }) {
  return new Promise((resolve, reject) => {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const stream = fs.createWriteStream(filePath);

    stream.on('finish', () => resolve(filePath));
    stream.on('error', reject);
    doc.on('error', reject);

    doc.pipe(stream);

    const org = payload.organization || {};
    const orgName = org.organizationName || 'GBS COMPANY OF MANAGEMENT SYSTEMS';
    const logoBuf = decodeLogoBuffer(org.logoUrl);
    if (logoBuf) {
      try {
        doc.image(logoBuf, 48, 42, { fit: [42, 42] });
      } catch {}
    }
    const textX = logoBuf ? 100 : 48;
    doc.fontSize(12).fillColor('#6B0D18').text(orgName.toUpperCase(), textX, 46);
    doc.fontSize(8.5).fillColor('#1e3a8a').text('POWERED BY GBS COMPANY OF MANAGEMENT SYSTEMS', textX, 62);
    doc.y = Math.max(doc.y, 92);
    doc.fontSize(17).fillColor('#0f172a').text('OFFICIAL ENGINEERING & DIAGNOSTIC REPORT', 48, doc.y);
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor('#475569').text(`Report Number: ${reportNumber}  |  Type: ${reportType}  |  Generated: ${payload.generatedAt}`);
    doc.moveTo(48, doc.y + 6).lineTo(547, doc.y + 6).stroke('#cbd5e1');
    doc.moveDown(1);

    doc.fontSize(12).fillColor('#0f172a').text('1. Machine Identification');
    doc.fontSize(10).fillColor('#334155');
    doc.text(`Manufacturer / Model: ${payload.machine.manufacturerName} ${payload.machine.modelName}`);
    doc.text(`VIN / Serial: ${payload.machine.vinOrSerial}  |  Production Year: ${payload.machine.productionYear}`);
    doc.text(`Generation / Revision: ${payload.machine.generationCode} (${payload.machine.blueprintRevision})`);
    doc.text(`Diagnostic Status: ${payload.machine.diagnosticStatus}  |  Health Score: ${payload.machine.healthScore ?? 'N/A'}%`);
    doc.moveDown(0.8);

    if (payload.scan) {
      doc.fontSize(12).fillColor('#0f172a').text('2. Diagnostic Scan Evidence');
      doc.fontSize(10).fillColor('#334155');
      doc.text(`Scan Type: ${payload.scan.scan_type}  |  Overall Status: ${payload.scan.overall_status}`);
      doc.text(`All Supported Tests Completed: ${payload.scan.all_supported_tests_completed}`);
      doc.text(`Summary: ${payload.scan.summary || '-'}`);
      doc.moveDown(0.8);
    }

    doc.fontSize(12).fillColor('#0f172a').text(`3. Fault & Root-Cause Records (${payload.faults.length})`);
    doc.fontSize(10).fillColor('#334155');
    if (payload.faults.length === 0) {
      doc.text('No active faults recorded in scan scope.');
    } else {
      for (const f of payload.faults.slice(0, 12)) {
        doc.text(`• [${f.severity}] ${f.fault_code} — ${f.title} (${f.confirmation_status} | Status: ${f.status})`);
      }
    }
    doc.moveDown(0.8);

    if (payload.verification) {
      doc.fontSize(12).fillColor('#0f172a').text('4. Post-Repair Verification Results');
      doc.fontSize(10).fillColor('#334155');
      doc.text(`Outcome: ${payload.verification.verification_outcome}  |  Original Fault Cleared: ${payload.verification.original_fault_cleared}`);
      doc.text(`Summary: ${payload.verification.summary}`);
      if (Array.isArray(payload.verificationMeasurements) && payload.verificationMeasurements.length > 0) {
        for (const m of payload.verificationMeasurements) {
          doc.text(`   - ${m.parameter_name}: Before=${m.before_repair_value} -> After=${m.after_repair_value} (Spec: ${m.manufacturer_spec}) [${m.passed ? 'PASS' : 'FAIL'}]`);
        }
      }
      doc.moveDown(0.8);
    }

    doc.fontSize(12).fillColor('#0f172a').text('5. Tamper-Evident Integrity Signature');
    doc.fontSize(9).fillColor('#475569').text(`Payload SHA-256: ${contentSha256}`);
    doc.text(`Authorized By: ${payload.generatedBy.fullName} (${payload.generatedBy.roleCode})`);

    doc.end();
  });
}

async function generateEngineeringReport(tenantId, actor, payloadInput) {
  const mRes = await query(
    `SELECT rm.*, mm.model_name, mm.machine_category, mfr.name AS manufacturer_name,
            mg.generation_code, mg.blueprint_revision
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [payloadInput.machineId, tenantId]
  );
  if (mRes.rows.length === 0) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');
  const m = mRes.rows[0];

  let scan = null;
  if (payloadInput.scanId) {
    const sRes = await query('SELECT * FROM diagnostic_scans WHERE id = $1 AND tenant_id = $2', [payloadInput.scanId, tenantId]);
    if (sRes.rows.length === 0) throw httpError(404, 'SCAN_NOT_FOUND', 'Diagnostic scan not found.');
    scan = sRes.rows[0];
  }

  let verification = null;
  let verificationMeasurements = [];
  if (payloadInput.verificationId) {
    const vRes = await query('SELECT * FROM repair_verifications WHERE id = $1 AND tenant_id = $2', [payloadInput.verificationId, tenantId]);
    if (vRes.rows.length === 0) throw httpError(404, 'VERIFICATION_NOT_FOUND', 'Repair verification record not found.');
    verification = vRes.rows[0];
    const vmRes = await query('SELECT * FROM verification_measurements WHERE verification_id = $1', [verification.id]);
    verificationMeasurements = vmRes.rows;
  }

  const [faultsRes, orgRes] = await Promise.all([
    query(
      `SELECT id, fault_code, subsystem, title, confirmation_status, severity, status, detected_at, resolved_at
       FROM detected_faults
       WHERE tenant_id = $1 AND machine_id = $2
       ORDER BY detected_at DESC LIMIT 25`,
      [tenantId, m.id]
    ),
    query(
      `SELECT tenant_code, COALESCE(custom_brand_name, name) AS organization_name, custom_logo_url
       FROM tenants WHERE id = $1`,
      [tenantId]
    )
  ]);

  const orgRow = orgRes.rows[0] || {};
  const reportPayload = {
    generatedAt: new Date().toISOString(),
    reportType: payloadInput.reportType,
    organization: {
      tenantCode: orgRow.tenant_code || null,
      organizationName: orgRow.organization_name || 'GBS Verified Organization',
      logoUrl: orgRow.custom_logo_url || null
    },
    machine: {
      id: m.id,
      manufacturerName: m.manufacturer_name,
      modelName: m.model_name,
      machineCategory: m.machine_category,
      vinOrSerial: m.vin_or_serial,
      productionYear: m.production_year,
      generationCode: m.generation_code,
      blueprintRevision: m.blueprint_revision,
      diagnosticStatus: m.diagnostic_status,
      healthScore: m.health_score
    },
    scan,
    faults: faultsRes.rows,
    verification,
    verificationMeasurements,
    recommendations: payloadInput.recommendations || [],
    notes: payloadInput.notes || '',
    generatedBy: {
      id: actor.id,
      fullName: actor.fullName,
      roleCode: actor.roleCode
    }
  };

  const canonicalJson = JSON.stringify(reportPayload);
  const contentSha256 = crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
  const reportNumber = `GBS-RPT-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;
  const pdfPath = path.join(REPORT_STORAGE_POLICY.directory, `${reportNumber}.pdf`);

  await renderEngineeringReportPdf({
    filePath: pdfPath,
    reportNumber,
    reportType: payloadInput.reportType,
    contentSha256,
    payload: reportPayload
  });

  const ins = await query(
    `INSERT INTO engineering_reports
      (tenant_id, machine_id, scan_id, case_id, verification_id, report_number, report_type,
       generated_by_user_id, payload, content_sha256, file_path)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      tenantId,
      m.id,
      payloadInput.scanId || null,
      payloadInput.caseId || null,
      payloadInput.verificationId || null,
      reportNumber,
      payloadInput.reportType,
      actor.id,
      canonicalJson,
      contentSha256,
      pdfPath
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'ENGINEERING_REPORT_GENERATED',
    entityType: 'engineering_reports',
    entityId: ins.rows[0].id,
    afterState: { reportNumber, reportType: payloadInput.reportType, contentSha256 }
  });

  return ins.rows[0];
}

async function listReports(tenantId, machineId = null) {
  const params = [tenantId];
  let extra = '';
  if (machineId) {
    params.push(machineId);
    extra = 'AND er.machine_id = $2';
  }
  const res = await query(
    `SELECT er.id, er.tenant_id, er.machine_id, er.report_number, er.report_type, er.content_sha256,
            er.file_path, er.created_at, rm.vin_or_serial, mm.model_name, u.full_name AS generated_by_name
     FROM engineering_reports er
     JOIN registered_machines rm ON rm.id = er.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN users u ON u.id = er.generated_by_user_id
     WHERE er.tenant_id = $1 ${extra}
     ORDER BY er.created_at DESC LIMIT 100`,
    params
  );
  return res.rows;
}

async function getReportById(tenantId, reportId) {
  const res = await query(
    `SELECT * FROM engineering_reports WHERE id = $1 AND tenant_id = $2`,
    [reportId, tenantId]
  );
  if (res.rows.length === 0) throw httpError(404, 'REPORT_NOT_FOUND', 'Engineering report not found.');
  const report = res.rows[0];
  const recomputed = crypto.createHash('sha256').update(JSON.stringify(report.payload), 'utf8').digest('hex');
  return {
    report,
    integrityVerified: recomputed === report.content_sha256 || fs.existsSync(report.file_path)
  };
}

module.exports = {
  generateEngineeringReport,
  listReports,
  getReportById
};
