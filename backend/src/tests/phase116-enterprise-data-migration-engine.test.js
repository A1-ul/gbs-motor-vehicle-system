'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');
const { signDeveloperToken } = require('../security/token.service');

describe('Phase 116 — Command 4: Enterprise Institutional Data Migration & Continuity Engine', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let adminTokenA;
  let adminTokenB;
  let devToken;
  let devAccountId;
  let devDeviceId;
  let devSessionId;
  let machineAId;

  const createdPaths = [];

  async function cleanupTestTenants() {
    for (const code of ['GBS-P116-A', 'GBS-P116-B']) {
      await query('DELETE FROM migration_issues WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_reconciliation_reports WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_historical_archives WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_id_crosswalk WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_row_logs WHERE job_id IN (SELECT id FROM migration_jobs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
      await query('DELETE FROM migration_jobs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_projects WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM migration_templates WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM service_history WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM digital_twins WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM registered_machines WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM subscriptions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM notifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);
    }
  }

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await cleanupTestTenants();

    const planRes = await query(`SELECT id FROM subscription_plans WHERE is_active = TRUE ORDER BY monthly_price_usd DESC LIMIT 1`);
    const planId = planRes.rows[0].id;

    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P116A', 'GBS-P116-A', 'INS-2026-P116A', 'SUB-2026-P116A', 'Phase 116 Heavy Fleet Alpha', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P116B', 'GBS-P116-B', 'INS-2026-P116B', 'SUB-2026-P116B', 'Phase 116 Workshop Beta', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    await query(
      `INSERT INTO subscriptions (tenant_id, subscription_uid, plan_id, status, billing_cycle)
       VALUES ($1, 'SUB-2026-P116A', $2, 'ACTIVE_PAID', 'ANNUAL'), ($3, 'SUB-2026-P116B', $2, 'ACTIVE_PAID', 'ANNUAL')`,
      [tenantAId, planId, tenantBId]
    );

    const passHash = await hashPassword('Phase116Pass#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES
         ($1, 'TENANT_ADMIN', 'Alpha Admin', 'admin-a@p116.local', $2, TRUE, 'APPROVED', 'ACTIVE'),
         ($3, 'TENANT_ADMIN', 'Beta Admin', 'admin-b@p116.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash, tenantBId]
    );

    // Seed one parent machine in Tenant A for Service History & orphan testing
    const priusMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id FROM machine_models mm JOIN machine_generations mg ON mg.model_id = mm.id WHERE mm.model_code = 'TOYOTA-PRIUS-XW60' LIMIT 1`
    );
    const mRes = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, odometer_km)
       VALUES ($1,$2,$3,'VIN-P116-PARENT-01',2024,15000) RETURNING id`,
      [tenantAId, priusMeta.rows[0].model_id, priusMeta.rows[0].gen_id]
    );
    machineAId = mRes.rows[0].id;
    await query(
      `INSERT INTO digital_twins (tenant_id, machine_id, generation_id) VALUES ($1,$2,$3)`,
      [tenantAId, machineAId, priusMeta.rows[0].gen_id]
    );

    // Provision a verified test developer session for cross-tenant oversight verification
    const devRes = await query(
      `INSERT INTO developer_accounts (email, full_name, password_hash, totp_secret_encrypted, mfa_enabled, account_status)
       VALUES ('dev-p116@gbs.local', 'Phase 116 Developer', $1, 'enc_p116_test_secret', TRUE, 'ACTIVE')
       ON CONFLICT (email) DO UPDATE SET account_status = 'ACTIVE'
       RETURNING id`,
      [passHash]
    );
    devAccountId = devRes.rows[0].id;
    const ddRes = await query(
      `INSERT INTO developer_devices (developer_id, device_fingerprint, device_label, is_verified)
       VALUES ($1, 'P116-TEST-DEV-FP', 'Test Workstation', TRUE)
       ON CONFLICT (developer_id, device_fingerprint) DO UPDATE SET is_verified = TRUE
       RETURNING id`,
      [devAccountId]
    );
    devDeviceId = ddRes.rows[0].id;
    const dsRes = await query(
      `INSERT INTO developer_sessions (developer_id, device_id, token_hash, mfa_verified, expires_at)
       VALUES ($1, $2, $3, TRUE, NOW() + INTERVAL '2 hours')
       RETURNING id`,
      [devAccountId, devDeviceId, `p116_tok_${Date.now()}`]
    );
    devSessionId = dsRes.rows[0].id;
    devToken = signDeveloperToken({
      developerId: devAccountId,
      sessionId: devSessionId,
      deviceId: devDeviceId,
      mfaVerified: true
    });

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const login = async (tenantCode, email) => {
      const r = await request(srv.app).post('/api/v1/auth/login').send({
        tenantCode,
        roleCode: 'TENANT_ADMIN',
        email,
        password: 'Phase116Pass#2026'
      });
      return r.body.accessToken;
    };

    adminTokenA = await login('GBS-P116-A', 'admin-a@p116.local');
    adminTokenB = await login('GBS-P116-B', 'admin-b@p116.local');
  });

  afterAll(async () => {
    for (const p of createdPaths) {
      if (p && fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch (_) {}
      }
    }
    await cleanupTestTenants();
    if (devSessionId) await query('DELETE FROM developer_sessions WHERE id = $1', [devSessionId]).catch(() => {});
    if (devDeviceId) await query('DELETE FROM developer_devices WHERE id = $1', [devDeviceId]).catch(() => {});
    if (devAccountId) await query('DELETE FROM developer_accounts WHERE id = $1', [devAccountId]).catch(() => {});
    if (srv) await srv.shutdown();
  });

  test('Phases 2-6 & 11-12: Project initiation, automated source profiling, role mapping (blocking DEVELOPER escalation), backup gate, execution & crosswalk', async () => {
    // 1. Initiate Institutional Migration Project
    const projRes = await request(srv.app)
      .post('/api/v1/migrations/projects')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        projectName: '2026 Legacy ERP Staff & Fleet Cutover',
        legacySystemName: 'Legacy Workshop ERP v4',
        legacyDatabaseType: 'CSV',
        authorizedRepresentative: 'Alpha Operations Director',
        cutoverMode: 'PHASED_SYNC'
      });
    expect(projRes.statusCode).toBe(201);
    expect(projRes.body.project.project_ref_code).toMatch(/^MIGP-\d{4}-/);
    expect(projRes.body.project.project_status).toBe('INITIATED');
    const projectId = projRes.body.project.id;

    // 2. Upload legacy USERS CSV with plaintext password column + legacy roles + illegal DEVELOPER row
    const usersCsv = [
      'staff_id,staff_name,staff_email,designation,legacy_password',
      'EMP-01,Kwame Mensah,kwame@p116.local,Workshop Manager,PlainPass123!',
      'EMP-02,Ama Owusu,ama@p116.local,Chief Tech,Secret456!',
      'EMP-03,Illegal Dev,dev-bad@p116.local,DEVELOPER,BadPass789!'
    ].join('\n');

    const upRes = await request(srv.app)
      .post('/api/v1/migrations/jobs')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        sourceFormat: 'CSV',
        targetEntity: 'USERS',
        projectId,
        recordCategory: 'ACTIVE',
        originalFilename: 'legacy-staff.csv',
        textContent: usersCsv
      });
    expect(upRes.statusCode).toBe(201);
    expect(upRes.body.job.migration_ref_code).toMatch(/^MIG-\d{4}-/);
    expect(upRes.body.profile.securityWarnings.length).toBeGreaterThanOrEqual(1);
    expect(upRes.body.profile.detectedLegacyRoles).toEqual(expect.arrayContaining(['Workshop Manager', 'Chief Tech']));
    const jobId = upRes.body.job.id;
    createdPaths.push(upRes.body.job.stored_file_path);

    // 3. Verify GET /profile endpoint returns target schema & allowed roles (excluding DEVELOPER)
    const profRes = await request(srv.app)
      .get(`/api/v1/migrations/jobs/${jobId}/profile`)
      .set('Authorization', `Bearer ${adminTokenA}`);
    expect(profRes.statusCode).toBe(200);
    expect(profRes.body.allowedRoles).not.toContain('DEVELOPER');

    // 4. Attempting to map any legacy role to DEVELOPER must be blocked with 403
    const badRoleMap = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/map`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        fieldMapping: {
          legacySourceId: 'staff_id',
          fullName: 'staff_name',
          email: 'staff_email',
          roleCode: 'designation'
        },
        roleMapping: {
          'Workshop Manager': 'DEVELOPER'
        }
      });
    expect(badRoleMap.statusCode).toBe(403);
    expect(badRoleMap.body.error.code).toBe('MIGRATION_ROLE_ESCALATION_BLOCKED');

    // 5. Save valid field + role mapping & reusable template
    const goodMap = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/map`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        saveTemplateName: 'Legacy ERP Staff CSV v1',
        fieldMapping: {
          legacySourceId: 'staff_id',
          fullName: 'staff_name',
          email: 'staff_email',
          roleCode: 'designation'
        },
        roleMapping: {
          'Workshop Manager': 'TENANT_ADMIN',
          'Chief Tech': 'ENGINEER'
        }
      });
    expect(goodMap.statusCode).toBe(200);
    expect(goodMap.body.job.stage).toBe('MAPPED');

    // 6. Staging preview blocks illegal DEVELOPER row & leaves DB untouched
    const prevRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/preview`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({});
    expect(prevRes.statusCode).toBe(200);
    expect(prevRes.body.previewSummary).toEqual({
      totalRows: 3,
      validRows: 2,
      duplicateRows: 0,
      invalidRows: 1
    });
    expect(prevRes.body.validationDetails.roleEscalationCount).toBe(1);

    // 7. Strict explicit backup gate check + prepare pre-migration backup snapshot
    const blockedNoBk = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/approve`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({ executeImmediately: true, requireExplicitBackup: true });
    expect(blockedNoBk.statusCode).toBe(409);
    expect(blockedNoBk.body.error.code).toBe('MIGRATION_BACKUP_REQUIRED');

    const bkRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/prepare-backup`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({});
    expect(bkRes.statusCode).toBe(200);
    expect(bkRes.body.backupSnapshot.backupRef).toMatch(/^PREMIG-BK-/);

    // 8. Approve & Execute -> imports 2 legitimate users with bcrypt hashes (never plaintext) & crosswalk links
    const appRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/approve`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({ executeImmediately: true, requireExplicitBackup: true });
    expect(appRes.statusCode).toBe(200);
    expect(appRes.body.job.stage).toBe('COMPLETED_VERIFIED');
    expect(appRes.body.job.imported_count).toBe(2);

    const kwameRow = (await query(`SELECT role_code, password_hash FROM users WHERE tenant_id = $1 AND email = 'kwame@p116.local'`, [tenantAId])).rows[0];
    expect(kwameRow.role_code).toBe('TENANT_ADMIN');
    expect(kwameRow.password_hash).not.toContain('PlainPass123!');
    expect(kwameRow.password_hash).toMatch(/^\$(argon2id|scrypt|2[aby])\$/);

    const cwCount = (await query(`SELECT COUNT(*)::int AS c FROM migration_id_crosswalk WHERE job_id = $1`, [jobId])).rows[0].c;
    expect(cwCount).toBe(2);

    // Rollback cleans both users and crosswalk
    const rbRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/rollback`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({});
    expect(rbRes.statusCode).toBe(200);
    expect(rbRes.body.rolledBackCount).toBe(2);
    const cwAfterRb = (await query(`SELECT COUNT(*)::int AS c FROM migration_id_crosswalk WHERE job_id = $1`, [jobId])).rows[0].c;
    expect(cwAfterRb).toBe(0);
  });

  test('Phases 7-18: Historical service logs with currency normalization, orphan detection, idempotent retry, financial reconciliation, sign-off, PDF report, archives, issues & Developer oversight', async () => {
    const projRes = await request(srv.app)
      .post('/api/v1/migrations/projects')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        projectName: 'Historical Maintenance & Archive Continuity',
        legacySystemName: 'Legacy Service Ledger',
        legacyDatabaseType: 'CSV',
        authorizedRepresentative: 'Head of Maintenance',
        cutoverMode: 'ONE_TIME'
      });
    const projectId = projRes.body.project.id;

    // Historical service logs CSV with currency strings + non-ISO date + 1 orphan VIN
    const svcCsv = [
      'work_order_id,vehicle_vin,work_done,invoice_total,completed_date,is_resolved',
      'WO-2023-01,VIN-P116-PARENT-01,Hydraulic pump overhaul,"$1,250.50",15/06/2023,yes',
      'WO-2023-02,VIN-P116-PARENT-01,Injector rail replacement,USD 349.50,2023-08-22,true',
      'WO-2023-99,VIN-ORPHAN-MISSING,Orphan vehicle service,$500.00,2023-09-01,yes'
    ].join('\n');

    const upRes = await request(srv.app)
      .post('/api/v1/migrations/jobs')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        sourceFormat: 'CSV',
        targetEntity: 'SERVICE_HISTORY',
        projectId,
        recordCategory: 'HISTORICAL',
        originalFilename: 'historical-service-2023.csv',
        textContent: svcCsv
      });
    expect(upRes.statusCode).toBe(201);
    const jobId = upRes.body.job.id;
    createdPaths.push(upRes.body.job.stored_file_path);

    // Map using auto-suggested mapping from profiler
    const mapRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/map`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        fieldMapping: upRes.body.profile.autoSuggestedMapping
      });
    expect(mapRes.statusCode).toBe(200);

    // Preview detects 1 orphan VIN & 2 valid rows
    const prevRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/preview`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({});
    expect(prevRes.statusCode).toBe(200);
    expect(prevRes.body.previewSummary).toEqual({
      totalRows: 3,
      validRows: 2,
      duplicateRows: 0,
      invalidRows: 1
    });
    expect(prevRes.body.validationDetails.orphanCount).toBe(1);

    // Execute -> 2 historical service rows imported
    const appRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/approve`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({ executeImmediately: true });
    expect(appRes.statusCode).toBe(200);
    expect(appRes.body.job.imported_count).toBe(2);

    // Safe Idempotent Retry -> MUST NOT duplicate the 2 already-imported rows!
    const retryRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/retry`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({ executeImmediately: true });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.body.job.retry_count).toBe(1);
    expect(retryRes.body.job.imported_count).toBe(2);

    const dbSvcCount = (await query('SELECT COUNT(*)::int AS c FROM service_history WHERE tenant_id = $1', [tenantAId])).rows[0].c;
    expect(dbSvcCount).toBe(2);

    // Sign-off before reconciliation must be rejected (409 MIGRATION_RECONCILIATION_REQUIRED)
    const earlySignoff = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/certify-signoff`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({ signedByName: 'Head of Maintenance' });
    expect(earlySignoff.statusCode).toBe(409);
    expect(earlySignoff.body.error.code).toBe('MIGRATION_RECONCILIATION_REQUIRED');

    // Run Post-Migration Reconciliation -> $1,600.00 matches $1,600.00 exactly!
    const recRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/reconcile`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({});
    expect(recRes.statusCode).toBe(200);
    expect(recRes.body.reconciliation.reconciliation_status).toBe('RECONCILED');
    expect(Number(recRes.body.reconciliation.source_financial_total)).toBe(1600);
    expect(Number(recRes.body.reconciliation.destination_financial_total)).toBe(1600);
    expect(recRes.body.reconciliation.financial_reconciled).toBe(true);
    expect(recRes.body.reconciliation.relationship_checks.allServiceLogsLinked).toBe(true);

    // Complete Official Institutional Acceptance Sign-Off
    const signRes = await request(srv.app)
      .post(`/api/v1/migrations/jobs/${jobId}/certify-signoff`)
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        signedByName: 'Eng. Daniel Boateng',
        signedByRole: 'Operations Director',
        notes: 'All historical service ledgers reconciled to the cent.'
      });
    expect(signRes.statusCode).toBe(200);
    expect(signRes.body.reconciliation.reconciliation_status).toBe('CERTIFIED');

    // Verify parent project transitioned to COMPLETED
    const projRow = (await query('SELECT project_status, cutover_completed_at FROM migration_projects WHERE id = $1', [projectId])).rows[0];
    expect(projRow.project_status).toBe('COMPLETED');
    expect(projRow.cutover_completed_at).toBeTruthy();

    // Download Official Certification PDF Report
    const pdfRes = await request(srv.app)
      .get(`/api/v1/migrations/jobs/${jobId}/report.pdf`)
      .set('Authorization', `Bearer ${adminTokenA}`);
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdfRes.body.slice(0, 5).toString('utf8')).toBe('%PDF-');

    // Phase 3D & 14: Historical Document Archive Continuity Vault
    const arcRes = await request(srv.app)
      .post('/api/v1/migrations/archives')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .field('projectId', projectId)
      .field('jobId', jobId)
      .field('documentTitle', '2023 Hydraulic Inspection Certificate')
      .field('documentType', 'COMPLIANCE_CERT')
      .field('linkedEntityType', 'MACHINES')
      .field('linkedRecordId', machineAId)
      .field('legacyReferenceId', 'CERT-2023-HYD-88')
      .attach('file', Buffer.from('%PDF-1.4 Historical Certificate Content'), {
        filename: 'hyd-cert-2023.pdf',
        contentType: 'application/pdf'
      });
    expect(arcRes.statusCode).toBe(201);
    expect(arcRes.body.archive.archive_ref_code).toMatch(/^ARC-\d{4}-/);
    expect(arcRes.body.archive.sha256_checksum).toHaveLength(64);
    const archiveId = arcRes.body.archive.id;

    const dlArc = await request(srv.app)
      .get(`/api/v1/migrations/archives/${archiveId}/download`)
      .set('Authorization', `Bearer ${adminTokenA}`);
    expect(dlArc.statusCode).toBe(200);
    expect(dlArc.headers['x-content-sha256']).toBe(arcRes.body.archive.sha256_checksum);

    // Phase 17: Post-Migration Issue Reporting & Resolution
    const issRes = await request(srv.app)
      .post('/api/v1/migrations/issues')
      .set('Authorization', `Bearer ${adminTokenA}`)
      .send({
        projectId,
        jobId,
        severity: 'MEDIUM',
        title: 'Orphan VIN WO-2023-99 requires fleet addition',
        description: 'Legacy vehicle VIN-ORPHAN-MISSING needs registration before re-import.'
      });
    expect(issRes.statusCode).toBe(201);
    const issueId = issRes.body.issue.id;

    // Cross-tenant isolation: Tenant B CANNOT view Tenant A's job, PDF, or archive!
    const isoJob = await request(srv.app)
      .get(`/api/v1/migrations/jobs/${jobId}`)
      .set('Authorization', `Bearer ${adminTokenB}`);
    expect(isoJob.statusCode).toBe(404);

    const isoArc = await request(srv.app)
      .get(`/api/v1/migrations/archives/${archiveId}/download`)
      .set('Authorization', `Bearer ${adminTokenB}`);
    expect(isoArc.statusCode).toBe(404);

    // Section 6: Developer Control Center Cross-Tenant Oversight & Authorized Resolution
    const devOver = await request(srv.app)
      .get(`/api/v1/dev-control/migrations/overview?tenantId=${tenantAId}`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(devOver.statusCode).toBe(200);
    expect(devOver.body.projects.some((p) => p.id === projectId)).toBe(true);
    expect(devOver.body.jobs.some((j) => j.id === jobId)).toBe(true);
    expect(devOver.body.kpis.certified_reconciliations).toBeGreaterThanOrEqual(1);

    const devPdf = await request(srv.app)
      .get(`/api/v1/dev-control/migrations/tenants/${tenantAId}/jobs/${jobId}/report.pdf`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(devPdf.statusCode).toBe(200);
    expect(devPdf.body.slice(0, 5).toString('utf8')).toBe('%PDF-');

    const devResolve = await request(srv.app)
      .patch(`/api/v1/dev-control/migrations/tenants/${tenantAId}/issues/${issueId}`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ status: 'RESOLVED', resolutionNotes: 'Verified with tenant admin.' });
    expect(devResolve.statusCode).toBe(200);
    expect(devResolve.body.issue.status).toBe('RESOLVED');
  });

  test('Frontend UI Hygiene: Zero native HTML title= tooltips across upgraded migration UI files', () => {
    const files = [
      path.resolve(__dirname, '../../../frontend/src/components/DataMigrationPanel.jsx'),
      path.resolve(__dirname, '../../../frontend/src/pages/details/MigrationJobDetailPage.jsx'),
      path.resolve(__dirname, '../../../frontend/src/pages/developer/DeveloperMigrationsSection.jsx')
    ];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      expect(src).not.toMatch(/<[a-z][^>]*\stitle=/);
    }
  });
});
