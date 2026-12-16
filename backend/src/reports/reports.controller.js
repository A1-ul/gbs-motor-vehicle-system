'use strict';

const fs = require('fs');
const svc = require('./reports.service');

async function generate(req, res, next) {
  try {
    const report = await svc.generateEngineeringReport(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, report });
  } catch (err) {
    next(err);
  }
}

async function list(req, res, next) {
  try {
    const reports = await svc.listReports(req.tenantId, req.query.machineId);
    res.status(200).json({ success: true, count: reports.length, reports });
  } catch (err) {
    next(err);
  }
}

async function getOne(req, res, next) {
  try {
    const out = await svc.getReportById(req.tenantId, req.params.reportId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function downloadPdf(req, res, next) {
  try {
    const out = await svc.getReportById(req.tenantId, req.params.reportId);
    const pdfPath = out.report.file_path;
    if (!pdfPath || !fs.existsSync(pdfPath)) {
      return res.status(404).json({
        success: false,
        error: { code: 'REPORT_PDF_MISSING', message: 'Report PDF artifact not found on storage.' }
      });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${out.report.report_number}.pdf"`);
    return fs.createReadStream(pdfPath).pipe(res);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  generate,
  list,
  getOne,
  downloadPdf
};
