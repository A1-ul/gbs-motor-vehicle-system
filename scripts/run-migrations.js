'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getPool, closePool } = require('../backend/src/config/database');

const MIGRATIONS_DIR = path.resolve(__dirname, '../database/migrations');
const ROLLBACKS_DIR = path.resolve(__dirname, '../database/rollbacks');
const SEEDERS_DIR = path.resolve(__dirname, '../database/seeders');

// Tightly-scoped, zero-data-loss reconciliations for verified in-place constraint metadata upgrades
// (any other checksum mismatch still throws immediately as an integrity failure).
const KNOWN_SAFE_MIGRATION_RECONCILIATIONS = {
  '016': {
    fromChecksum: 'f39bb832ace64e480c2fe564c2bcf09fa615baec22cd42a8e933b88df39228a9',
    toChecksum: 'c821631698913caf2b1867c1074f70c0b7ed6a54daf22576df10ad43fdb7eaa1',
    description: 'Upgrade Migration 016 cde_* foreign key constraints to DEFERRABLE INITIALLY IMMEDIATE',
    reconcileSql: `
      DO $$
      DECLARE
        fk RECORD;
      BEGIN
        FOR fk IN
          SELECT conname, conrelid::regclass AS tbl
          FROM pg_constraint
          WHERE contype = 'f'
            AND condeferrable = FALSE
            AND conrelid::regclass::text LIKE 'cde_%'
        LOOP
          EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE', fk.tbl, fk.conname);
        END LOOP;
      END $$;
    `
  }
};

function sha256(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      id SERIAL PRIMARY KEY,
      version VARCHAR(16) NOT NULL UNIQUE,
      filename VARCHAR(255) NOT NULL UNIQUE,
      checksum VARCHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function listMigrationFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{3}_.*\.sql$/.test(f))
    .sort();
}

async function migrateUp(options = {}) {
  const pool = getPool();
  const client = await pool.connect();
  const applied = [];

  try {
    await ensureMigrationsTable(client);
    const existingRes = await client.query('SELECT version, filename, checksum FROM public.schema_migrations ORDER BY version ASC');
    const existingMap = new Map(existingRes.rows.map((r) => [r.version, r]));
    const files = listMigrationFiles();

    for (const filename of files) {
      const version = filename.slice(0, 3);
      const fullPath = path.join(MIGRATIONS_DIR, filename);
      const sql = fs.readFileSync(fullPath, 'utf8');
      const checksum = sha256(sql);

      if (existingMap.has(version)) {
        const prev = existingMap.get(version);
        if (prev.checksum !== checksum) {
          const rule = KNOWN_SAFE_MIGRATION_RECONCILIATIONS[version];
          if (rule && prev.checksum === rule.fromChecksum && checksum === rule.toChecksum) {
            await client.query('BEGIN');
            try {
              await client.query(rule.reconcileSql);
              await client.query(
                'UPDATE public.schema_migrations SET checksum = $1 WHERE version = $2',
                [checksum, version]
              );
              await client.query('COMMIT');
              if (!options.silent) {
                console.log(`[MIGRATE SYNC] Reconciled ${filename}: ${rule.description}`);
              }
            } catch (err) {
              await client.query('ROLLBACK');
              throw new Error(`Failed reconciling migration ${filename}: ${err.message}`);
            }
          } else {
            throw new Error(`Migration checksum mismatch for ${filename}! Existing=${prev.checksum}, Disk=${checksum}`);
          }
        }
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO public.schema_migrations (version, filename, checksum) VALUES ($1, $2, $3)',
          [version, filename, checksum]
        );
        await client.query('COMMIT');
        applied.push(filename);
        if (!options.silent) {
          console.log(`[MIGRATE UP  ] Applied ${filename}`);
        }
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Failed applying migration ${filename}: ${err.message}`);
      }
    }

    return { applied, totalMigrations: files.length };
  } finally {
    client.release();
  }
}

async function migrateDown(options = {}) {
  const pool = getPool();
  const client = await pool.connect();
  const rolledBack = [];
  const all = Boolean(options.all);

  try {
    // Production rollback safety guard: refuse destructive rollback on a PRODUCTION-stamped database
    try {
      const envRes = await client.query('SELECT environment FROM public.system_environment WHERE id = 1');
      if (
        envRes.rows.length > 0 &&
        envRes.rows[0].environment === 'PRODUCTION' &&
        process.env.ALLOW_PRODUCTION_ROLLBACK !== 'true'
      ) {
        throw new Error('Refusing rollback: database is stamped PRODUCTION');
      }
    } catch (err) {
      if (err.code !== '42P01') {
        throw err;
      }
    }

    await ensureMigrationsTable(client);
    const existingRes = await client.query('SELECT version, filename FROM public.schema_migrations ORDER BY version DESC');
    const targets = all ? existingRes.rows : existingRes.rows.slice(0, 1);

    for (const row of targets) {
      const downFile = `${row.version}_down.sql`;
      const downPath = path.join(ROLLBACKS_DIR, downFile);
      if (!fs.existsSync(downPath)) {
        throw new Error(`Missing rollback script: ${downFile}`);
      }
      const sql = fs.readFileSync(downPath, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('DELETE FROM public.schema_migrations WHERE version = $1', [row.version]);
        await client.query('COMMIT');
        rolledBack.push(downFile);
        if (!options.silent) {
          console.log(`[MIGRATE DOWN] Rolled back ${row.filename} via ${downFile}`);
        }
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Failed rolling back ${downFile}: ${err.message}`);
      }
    }

    return { rolledBack };
  } finally {
    client.release();
  }
}

async function seedReferenceCatalogs(options = {}) {
  const pool = getPool();
  const client = await pool.connect();
  const seederFiles = ['seed_reference_catalogs.sql', 'seed_cable_protocols.sql', 'seed_engineering_expansion.sql', 'seed_oem_cables_and_catalogs.sql'];
  const executed = [];

  try {
    for (const file of seederFiles) {
      const fullPath = path.join(SEEDERS_DIR, file);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Missing reference seeder: ${file}`);
      }
      const sql = fs.readFileSync(fullPath, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('COMMIT');
        executed.push(file);
        if (!options.silent) {
          console.log(`[SEED REF    ] Executed ${file}`);
        }
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Failed executing reference seeder ${file}: ${err.message}`);
      }
    }

    // Seed official UIOE versioned product onboarding templates (reference catalog only; zero fake tenants)
    try {
      const { ensureDefaultOnboardingTemplates } = require('../backend/src/onboarding/template-catalog.seed');
      const tplRes = await ensureDefaultOnboardingTemplates(client);
      if (tplRes.seededTemplates > 0) {
        executed.push(`uioe-templates(${tplRes.seededTemplates})`);
      }
    } catch (err) {
      if (err.code !== '42P01') {
        throw err;
      }
    }

    return { executed };
  } finally {
    client.release();
  }
}

async function migrationStatus() {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await ensureMigrationsTable(client);
    const res = await client.query('SELECT version, filename, applied_at FROM public.schema_migrations ORDER BY version ASC');
    const diskFiles = listMigrationFiles();
    const appliedSet = new Set(res.rows.map((r) => r.filename));
    return {
      applied: res.rows,
      pending: diskFiles.filter((f) => !appliedSet.has(f))
    };
  } finally {
    client.release();
  }
}

if (require.main === module) {
  const cmd = process.argv[2] || 'status';
  (async () => {
    try {
      if (cmd === 'up') {
        const res = await migrateUp();
        console.log(`Migrations complete: ${res.applied.length} newly applied (${res.totalMigrations} total).`);
      } else if (cmd === 'down') {
        const res = await migrateDown({ all: false });
        console.log(`Rollback complete: ${res.rolledBack.join(', ') || 'nothing to roll back'}`);
      } else if (cmd === 'down-all') {
        const res = await migrateDown({ all: true });
        console.log(`Full rollback complete: ${res.rolledBack.length} migrations rolled back.`);
      } else if (cmd === 'seed-ref') {
        const res = await seedReferenceCatalogs();
        console.log(`Reference catalogs seeded: ${res.executed.join(', ')}`);
      } else {
        const st = await migrationStatus();
        console.log(JSON.stringify(st, null, 2));
      }
      await closePool();
    } catch (err) {
      console.error('Migration runner error:', err.message);
      await closePool();
      process.exit(1);
    }
  })();
}

module.exports = {
  migrateUp,
  migrateDown,
  seedReferenceCatalogs,
  migrationStatus
};
