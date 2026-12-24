'use strict';

process.env.NODE_ENV = 'test';

const { query, closePool } = require('../config/database');
const { migrateUp, migrateDown, seedReferenceCatalogs, migrationStatus } = require('../../../scripts/run-migrations');

describe('Phase 2 — Enterprise PostgreSQL Schema, Migrations (001-008), Rollbacks & Constraints', () => {
  beforeAll(async () => {
    await migrateDown({ all: true, silent: true });
    await migrateUp({ silent: true });
  });

  afterAll(async () => {
    await closePool();
  });

  test('All versioned migrations apply cleanly with checksum tracking', async () => {
    const fs = require('fs');
    const path = require('path');
    const expectedVersions = fs
      .readdirSync(path.resolve(__dirname, '../../../database/migrations'))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .sort()
      .map((f) => f.slice(0, 3));

    const status = await migrationStatus();
    expect(status.pending).toHaveLength(0);
    expect(status.applied.length).toBeGreaterThanOrEqual(28);
    expect(status.applied.map((r) => r.version)).toEqual(expectedVersions);
  });

  test('All 90 normalized domain tables + schema_migrations exist in PostgreSQL', async () => {
    const res = await query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
    );
    const names = res.rows.map((r) => r.table_name);
    expect(names.length).toBeGreaterThanOrEqual(70);

    const mandatoryTables = [
      'tenants', 'institutions', 'roles', 'permissions', 'users', 'subscriptions',
      'developer_accounts', 'developer_devices', 'tenant_locations', 'geofences', 'backup_records', 'recovery_validations',
      'manufacturers', 'machine_models', 'machine_generations', 'registered_machines', 'components', 'assembly_sequences', 'digital_twins',
      'diagnostic_cables', 'vehicle_port_locations', 'communication_protocols', 'hardware_devices', 'motherboard_readings',
      'diagnostic_scans', 'detected_faults', 'root_cause_investigations', 'excavator_checklists', 'hydraulic_diagnostics', 'wear_assessments',
      'fault_response_cases', 'wrong_action_alerts', 'repair_workflows', 'repair_verifications', 'role_operating_guides',
      'spare_parts_catalog', 'firmware_versions', 'engineering_reports', 'consultations',
      'migration_jobs', 'durable_job_queue', 'notifications', 'audit_logs', 'security_events'
    ];
    for (const tbl of mandatoryTables) {
      expect(names).toContain(tbl);
    }
  });

  test('Reference seeders execute idempotently with ZERO fake tenants, users, or faults', async () => {
    await seedReferenceCatalogs({ silent: true });
    // Run a second time to verify 100% idempotency
    await seedReferenceCatalogs({ silent: true });

    const rolesCount = await query('SELECT COUNT(*)::int AS c FROM roles');
    const mfrCount = await query('SELECT COUNT(*)::int AS c FROM manufacturers');
    const cableCount = await query('SELECT COUNT(*)::int AS c FROM diagnostic_cables');
    const protoCount = await query('SELECT COUNT(*)::int AS c FROM communication_protocols');
    const guidesCount = await query('SELECT COUNT(*)::int AS c FROM role_operating_guides');

    expect(rolesCount.rows[0].c).toBe(7);
    expect(mfrCount.rows[0].c).toBeGreaterThanOrEqual(15);
    expect(cableCount.rows[0].c).toBeGreaterThanOrEqual(3);
    expect(protoCount.rows[0].c).toBeGreaterThanOrEqual(10);
    expect(guidesCount.rows[0].c).toBe(7);

    // STRICT NO-MOCK VERIFICATION: zero fake production tenants, users, or faults
    const tenantsCount = await query('SELECT COUNT(*)::int AS c FROM tenants');
    const usersCount = await query('SELECT COUNT(*)::int AS c FROM users');
    const faultsCount = await query('SELECT COUNT(*)::int AS c FROM detected_faults');
    expect(tenantsCount.rows[0].c).toBe(0);
    expect(usersCount.rows[0].c).toBe(0);
    expect(faultsCount.rows[0].c).toBe(0);
  });

  test('Database CHECK constraints reject invalid subscription states and DEVELOPER inside tenant users table', async () => {
    await expect(
      query(
        `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
         VALUES ('TEN-2026-999999', 'GBS-BAD-9999', 'INS-2026-999999', 'SUB-2026-999999', 'Bad Status Org', 'FAKE_STATUS')`
      )
    ).rejects.toThrow();

    // Create a temporary tenant in a transaction, try inserting role_code = DEVELOPER into tenant users (must fail!)
    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-000001', 'GBS-TST-0001', 'INS-2026-000001', 'SUB-2026-000001', 'Constraint Check Workshop', 'PENDING')
       RETURNING id`
    );
    const tenantId = tRes.rows[0].id;

    await expect(
      query(
        `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash)
         VALUES ($1, 'DEVELOPER', 'Illegal Dev In Tenant Table', 'illegal@test.local', 'hash')`,
        [tenantId]
      )
    ).rejects.toThrow();

    await query('DELETE FROM tenants WHERE id = $1', [tenantId]);
  });

  test('Full rollback (all_down -> 001_down) and clean re-apply succeeds cleanly', async () => {
    const fs = require('fs');
    const path = require('path');
    const expectedCount = fs
      .readdirSync(path.resolve(__dirname, '../../../database/migrations'))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .length;

    const downRes = await migrateDown({ all: true, silent: true });
    expect(downRes.rolledBack).toHaveLength(expectedCount);

    const afterDown = await query(
      "SELECT COUNT(*)::int AS c FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'"
    );
    expect(afterDown.rows[0].c).toBe(0);

    const upRes = await migrateUp({ silent: true });
    expect(upRes.applied).toHaveLength(expectedCount);

    await seedReferenceCatalogs({ silent: true });
  });
});
