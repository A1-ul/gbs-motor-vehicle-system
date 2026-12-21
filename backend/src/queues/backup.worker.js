'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { getPool, query } = require('../config/database');
const { getEnvironmentStatus } = require('../config/environment');
const { encryptBuffer } = require('../security/crypto.service');
const { BACKUP_POLICY } = require('../../../storage/backups/backup-policy');

const EXCLUDED_SNAPSHOT_TABLES = new Set(['backup_archives']);

function serializeRowForBackup(row, byteaCols) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) {
      out[key] = null;
    } else if (Buffer.isBuffer(value)) {
      out[key] = `\\x${value.toString('hex')}`;
    } else if (byteaCols.has(key) && typeof value === 'string' && !value.startsWith('\\x')) {
      out[key] = `\\x${Buffer.from(value, 'utf8').toString('hex')}`;
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Creates a real, full-row, gzipped, AES-256-GCM encrypted database backup (V2),
 * persists the encrypted bytes inside PostgreSQL `backup_archives` (survives cloud redeploys),
 * writes a best-effort local `.enc` cache if writable, and prunes archives beyond `retainArchives`.
 */
async function createEncryptedDatabaseBackup({ backupType = 'DATABASE', triggerMode = 'MANUAL', developerId = null } = {}) {
  const pool = getPool();
  const client = await pool.connect();

  try {
    const dbMetaRes = await client.query('SELECT current_database() AS db, NOW() AS captured_at');
    const envStatus = await getEnvironmentStatus((sql, params) => client.query(sql, params));

    let schemaVersions = [];
    try {
      const migRes = await client.query('SELECT version FROM public.schema_migrations ORDER BY version ASC');
      schemaVersions = migRes.rows.map((r) => r.version);
    } catch (_) {
      schemaVersions = [];
    }

    const tablesRes = await client.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    );

    const colsRes = await client.query(
      `SELECT table_name, column_name, data_type
       FROM information_schema.columns
       WHERE table_schema = 'public'
       ORDER BY table_name, ordinal_position`
    );
    const columnsByTable = new Map();
    const byteaByTable = new Map();
    for (const col of colsRes.rows) {
      if (!columnsByTable.has(col.table_name)) columnsByTable.set(col.table_name, []);
      columnsByTable.get(col.table_name).push(col.column_name);
      if (col.data_type === 'bytea') {
        if (!byteaByTable.has(col.table_name)) byteaByTable.set(col.table_name, new Set());
        byteaByTable.get(col.table_name).add(col.column_name);
      }
    }

    const pkRes = await client.query(
      `SELECT tc.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
       WHERE tc.table_schema = 'public' AND tc.constraint_type = 'PRIMARY KEY'
       ORDER BY tc.table_name, kcu.ordinal_position`
    );
    const pkByTable = new Map();
    for (const pk of pkRes.rows) {
      if (!pkByTable.has(pk.table_name)) pkByTable.set(pk.table_name, []);
      pkByTable.get(pk.table_name).push(`"${pk.column_name}"`);
    }

    const tablesSnapshot = {};
    let totalRowCount = 0;

    for (const row of tablesRes.rows) {
      const tbl = row.table_name;
      if (EXCLUDED_SNAPSHOT_TABLES.has(tbl)) continue;

      const pkCols = pkByTable.get(tbl);
      const orderClause = pkCols && pkCols.length > 0 ? ` ORDER BY ${pkCols.join(', ')}` : '';
      const dataRes = await client.query(`SELECT * FROM "public"."${tbl}"${orderClause}`);
      const byteaCols = byteaByTable.get(tbl) || new Set();
      const serializedRows = dataRes.rows.map((r) => serializeRowForBackup(r, byteaCols));

      tablesSnapshot[tbl] = {
        rowCount: serializedRows.length,
        columns: columnsByTable.get(tbl) || [],
        rows: serializedRows
      };
      totalRowCount += serializedRows.length;
    }

    const tableCount = Object.keys(tablesSnapshot).length;
    const snapshotPayload = {
      format: 'GBS_UIMDES_ENCRYPTED_BACKUP_V2',
      metadata: {
        database: dbMetaRes.rows[0].db,
        capturedAt: dbMetaRes.rows[0].captured_at,
        appEnvironment: envStatus.databaseEnvironment !== 'UNSTAMPED'
          ? envStatus.databaseEnvironment
          : envStatus.appEnvironment,
        schemaVersions,
        backupType,
        triggerMode,
        tableCount,
        totalRowCount
      },
      tables: tablesSnapshot
    };

    const plaintextBuf = Buffer.from(JSON.stringify(snapshotPayload), 'utf8');
    const compressedBuf = zlib.gzipSync(plaintextBuf, { level: zlib.constants.Z_BEST_COMPRESSION });

    const maxBytes = BACKUP_POLICY.maxCompressedBytes || (50 * 1024 * 1024);
    if (compressedBuf.length > maxBytes) {
      throw new Error(
        `Compressed backup size (${compressedBuf.length} bytes) exceeds configured limit (${maxBytes} bytes).`
      );
    }

    const { encrypted, ivHex, authTagHex, sha256Checksum } = encryptBuffer(compressedBuf);
    const backupId = crypto.randomUUID();
    const virtualPath = `db://backup_archives/${backupId}`;

    // Best-effort local encrypted cache (non-fatal on ephemeral/read-only containers)
    try {
      if (!fs.existsSync(BACKUP_POLICY.directory)) {
        fs.mkdirSync(BACKUP_POLICY.directory, { recursive: true });
      }
      const cacheFilename = `gbs-backup-${backupType.toLowerCase()}-${backupId.slice(0, 8)}.enc`;
      fs.writeFileSync(path.join(BACKUP_POLICY.directory, cacheFilename), encrypted);
    } catch (_) {
      // Ephemeral cloud container or read-only filesystem — authoritative copy is in PostgreSQL backup_archives
    }

    await client.query('BEGIN');
    try {
      const recRes = await client.query(
        `INSERT INTO public.backup_records
          (id, backup_type, trigger_mode, file_path, file_size_bytes, encryption_algorithm,
           encryption_iv_hex, encryption_auth_tag_hex, sha256_checksum, verification_status,
           storage_location, payload_format, table_count, total_row_count, app_environment,
           schema_versions, created_by_developer_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING', 'DATABASE_ARCHIVE', $10, $11, $12, $13, $14, $15)
         RETURNING *`,
        [
          backupId,
          backupType,
          triggerMode,
          virtualPath,
          encrypted.length,
          BACKUP_POLICY.encryptionAlgorithm,
          ivHex,
          authTagHex,
          sha256Checksum,
          'GBS_UIMDES_ENCRYPTED_BACKUP_V2',
          tableCount,
          totalRowCount,
          snapshotPayload.metadata.appEnvironment,
          schemaVersions,
          developerId
        ]
      );

      await client.query(
        `INSERT INTO public.backup_archives (backup_id, encrypted_payload, compression)
         VALUES ($1, $2, 'gzip')`,
        [backupId, encrypted]
      );

      // Retention policy: keep newest retainArchives binary archives; prune older payloads cleanly
      const retainCount = BACKUP_POLICY.retainArchives || 7;
      const pruneRes = await client.query(
        `SELECT br.id
         FROM public.backup_records br
         JOIN public.backup_archives ba ON ba.backup_id = br.id
         ORDER BY br.created_at DESC
         OFFSET $1`,
        [retainCount]
      );

      if (pruneRes.rows.length > 0) {
        const pruneIds = pruneRes.rows.map((r) => r.id);
        await client.query('DELETE FROM public.backup_archives WHERE backup_id = ANY($1::uuid[])', [pruneIds]);
        await client.query(
          "UPDATE public.backup_records SET storage_location = 'PRUNED' WHERE id = ANY($1::uuid[])",
          [pruneIds]
        );
      }

      await client.query('COMMIT');
      return recRes.rows[0];
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  } finally {
    client.release();
  }
}

async function loadEncryptedBackupBytes(backupId) {
  const recRes = await query('SELECT * FROM public.backup_records WHERE id = $1', [backupId]);
  if (recRes.rows.length === 0) {
    return null;
  }
  const record = recRes.rows[0];

  if (record.storage_location === 'DATABASE_ARCHIVE') {
    const arcRes = await query(
      'SELECT encrypted_payload, compression FROM public.backup_archives WHERE backup_id = $1',
      [backupId]
    );
    if (arcRes.rows.length === 0) {
      return { record, encryptedBytes: null, compression: 'gzip', missingReason: 'Archive binary missing from backup_archives.' };
    }
    return {
      record,
      encryptedBytes: arcRes.rows[0].encrypted_payload,
      compression: arcRes.rows[0].compression || 'gzip',
      missingReason: null
    };
  }

  if (record.storage_location === 'PRUNED') {
    return { record, encryptedBytes: null, compression: 'gzip', missingReason: 'Backup archive was pruned by retention policy.' };
  }

  if (!record.file_path || !fs.existsSync(record.file_path)) {
    return {
      record,
      encryptedBytes: null,
      compression: 'none',
      missingReason: `Backup artifact file missing on disk: ${record.file_path}`
    };
  }

  return {
    record,
    encryptedBytes: fs.readFileSync(record.file_path),
    compression: 'none',
    missingReason: null
  };
}

module.exports = {
  EXCLUDED_SNAPSHOT_TABLES,
  createEncryptedDatabaseBackup,
  loadEncryptedBackupBytes
};
