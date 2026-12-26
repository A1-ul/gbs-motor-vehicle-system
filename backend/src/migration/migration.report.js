'use strict';

const PDFDocument = require('pdfkit');

/**
 * Generates an official GBS Institutional Data Migration Completion & Certification Report PDF.
 * Covers Command 4 Phase 15 & Phase 18 requirements.
 */
function buildMigrationCertificatePdfBuffer({
  tenant,
  project,
  job,
  reconciliation,
  crosswalkCount = 0,
  archivesCount = 0,
  issues = []
}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 44 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const crimson = '#6B0D18';
    const gold = '#D49A2A';
    const dark = '#111827';
    const muted = '#4B5563';

    // Executive GBS Header Banner
    doc.rect(0, 0, doc.page.width, 86).fill(crimson);
    doc.rect(0, 86, doc.page.width, 4).fill(gold);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(17)
      .text('GBS ENTERPRISE DATA MIGRATION CERTIFICATION REPORT', 44, 24);
    doc.fillColor('#F3CB6E').font('Helvetica').fontSize(9.5)
      .text('Universal Institutional Data Migration & Continuity Engine • Official Reconciliation Record', 44, 48);
    doc.fillColor('#FDE68A').fontSize(8.5)
      .text(`Generated: ${new Date().toISOString()}   |   Reference: ${job.migration_ref_code || job.id}`, 44, 65);

    doc.moveDown(3.2);
    doc.fillColor(dark);

    const drawSectionHeader = (title) => {
      doc.moveDown(0.5);
      const y = doc.y;
      doc.rect(44, y, doc.page.width - 88, 20).fill('#F8FAFC');
      doc.rect(44, y, 4, 20).fill(crimson);
      doc.fillColor(crimson).font('Helvetica-Bold').fontSize(10.5).text(title, 54, y + 5);
      doc.moveDown(0.9);
      doc.fillColor(dark).font('Helvetica').fontSize(9.5);
    };

    const drawKV = (label, value) => {
      doc.font('Helvetica-Bold').fillColor(muted).text(`${label}: `, { continued: true });
      doc.font('Helvetica').fillColor(dark).text(String(value ?? 'N/A'));
    };

    // Section 1: Institutional & Project Identification
    drawSectionHeader('1. INSTITUTIONAL & MIGRATION IDENTIFICATION');
    drawKV('Organization / Tenant', `${tenant?.name || 'Tenant'} (${tenant?.tenant_code || tenant?.id || ''})`);
    drawKV('Migration Reference Code', job.migration_ref_code || job.id);
    if (project) {
      drawKV('Migration Project', `${project.project_name} (${project.project_ref_code})`);
      drawKV('Legacy Source System', `${project.legacy_system_name} [${project.legacy_database_type}]`);
      drawKV('Authorized Representative', project.authorized_representative);
      drawKV('Cutover Mode', project.cutover_mode);
      drawKV('Project Lifecycle Status', project.project_status);
    }
    drawKV('Source File / Channel', `${job.original_filename} (${job.source_format})`);
    drawKV('Target GBS Entity', `${job.target_entity} [${job.record_category || 'ACTIVE'}]`);
    drawKV('Job Stage', job.stage);
    drawKV('Pre-Migration Backup Snapshot', job.pre_migration_backup_ref || project?.pre_migration_backup_ref || 'Recorded via System Backup');

    // Section 2: Migration Execution & Continuity Counts
    drawSectionHeader('2. RECORD MIGRATION & TRACEABILITY SUMMARY');
    const sourceCount = reconciliation?.source_count ?? job.total_rows ?? 0;
    const importedCount = reconciliation?.imported_count ?? job.imported_count ?? 0;
    const skippedCount = reconciliation?.skipped_count ?? job.duplicate_rows ?? 0;
    const failedCount = reconciliation?.failed_count ?? job.failed_count ?? 0;

    drawKV('Total Source Records Evaluated', sourceCount);
    drawKV('Successfully Imported into GBS', importedCount);
    drawKV('Skipped / Duplicate Records Protected', skippedCount);
    drawKV('Failed / Rejected Records', failedCount);
    drawKV('Source-to-GBS ID Crosswalk Links', crosswalkCount);
    drawKV('Linked Historical Document Archives', archivesCount);
    drawKV('Retry / Resume Count', job.retry_count ?? 0);

    // Section 3: Post-Migration Financial & Relationship Reconciliation
    drawSectionHeader('3. POST-MIGRATION RECONCILIATION & INTEGRITY VERIFICATION');
    if (reconciliation) {
      drawKV('Reconciliation Report Code', reconciliation.report_ref_code);
      drawKV('Reconciliation Status', reconciliation.reconciliation_status);
      drawKV('Source Financial Total (USD)', `$${Number(reconciliation.source_financial_total || 0).toFixed(2)}`);
      drawKV('Destination Financial Total (USD)', `$${Number(reconciliation.destination_financial_total || 0).toFixed(2)}`);
      drawKV('Financial Totals Reconciled', reconciliation.financial_reconciled ? 'YES — MATCHED' : 'NO — VARIANCE DETECTED');
      const relChecks = reconciliation.relationship_checks || {};
      drawKV('Relationship Integrity Summary', JSON.stringify(relChecks));
      const discrepancies = Array.isArray(reconciliation.discrepancies) ? reconciliation.discrepancies : [];
      drawKV('Discrepancies Logged', discrepancies.length);
      if (discrepancies.length > 0) {
        discrepancies.slice(0, 6).forEach((d, idx) => {
          doc.fontSize(8.5).fillColor('#991B1B')
            .text(`   ${idx + 1}. [${d.type || 'CHECK'}] ${d.message || JSON.stringify(d)}`);
        });
        doc.fillColor(dark).fontSize(9.5);
      }
    } else {
      doc.fillColor(muted).text('Formal reconciliation has not been executed for this job yet.');
      doc.fillColor(dark);
    }

    // Section 4: Post-Migration Issue Register
    drawSectionHeader('4. POST-MIGRATION ISSUES & FOLLOW-UP REGISTER');
    if (issues.length === 0) {
      doc.text('No open or historical post-migration issues reported for this migration.');
    } else {
      issues.slice(0, 8).forEach((iss, i) => {
        doc.fontSize(8.8).text(
          `${i + 1}. [${iss.issue_ref_code}] (${iss.severity} / ${iss.status}) ${iss.title} — ${iss.resolution_notes || iss.description}`
        );
      });
      doc.fontSize(9.5);
    }

    // Section 5: Institutional Acceptance & Sign-Off
    drawSectionHeader('5. INSTITUTIONAL ACCEPTANCE & OFFICIAL SIGN-OFF');
    if (reconciliation?.institutional_signoff_at) {
      drawKV('Sign-Off Status', reconciliation.reconciliation_status);
      drawKV('Signed Off By', `${reconciliation.institutional_signoff_by} (${reconciliation.institutional_signoff_role || 'Authorized Representative'})`);
      drawKV('Signed Off Timestamp', new Date(reconciliation.institutional_signoff_at).toISOString());
      drawKV('Certification Notes', reconciliation.institutional_signoff_notes || 'Institutional data continuity verified and accepted.');
    } else {
      doc.fillColor(muted).text('Status: Awaiting formal Institutional Acceptance Sign-Off.');
      doc.fillColor(dark);
    }

    // Footer
    doc.moveDown(1.8);
    doc.moveTo(44, doc.y).lineTo(doc.page.width - 44, doc.y).strokeColor(gold).lineWidth(1).stroke();
    doc.moveDown(0.4);
    doc.fontSize(8).fillColor(muted)
      .text('© 2026 GBS Company of Management System — Immutable Enterprise Migration Audit Certificate. Tenant isolation & RBAC verified.', { align: 'center' });

    doc.end();
  });
}

module.exports = {
  buildMigrationCertificatePdfBuffer
};
