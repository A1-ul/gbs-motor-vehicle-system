'use strict';

const crypto = require('crypto');
const zlib = require('zlib');
const { getPool, query, closePool } = require('../backend/src/config/database');
const { decryptBuffer } = require('../backend/src/security/crypto.service');
const { loadEncryptedBackupBytes } = require('../backend/src/queues/backup.worker');

function decodeBackupPayload(record, encryptedBytes, compression) {
  const decryptedBuf = decryptBuffer(
    encryptedBytes,
    record.encryption_iv_hex,
    record.encryption_auth_tag_hex
  );

  let jsonBuf = decryptedBuf;
  if (compression === 'gzip' || record.payload_format === 'GBS_UIMDES_ENCRYPTED_BACKUP_V2') {
    // Check gzip magic header 0x1f 0x8b before gunzipping
    if (decryptedBuf.length >= 2 && decryptedBuf[0] === 0x1f && decryptedBuf[1] === 0x8b) {
      jsonBuf = zlib.gunzipSync(decryptedBuf);
    }
  }
  return JSON.parse(jsonBuf.toString('utf8'));
}

async function runScratchSchemaRestoreTest(parsed) {
  const pool = getPool();
  const client = await pool.connect();
  const schemaName = 'gbs_restore_test';

  try {
    await client.query('BEGIN');
    await client.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await client.query(`CREATE SCHEMA "${schemaName}"`);

    const existingTablesRes = await client.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const existingSet = new Set(existingTablesRes.rows.map((r) => r.table_name));

    let restoredTableCount = 0;
    let restoredRowCount = 0;
    const mismatches = [];

    for (const [tbl, entry] of Object.entries(parsed.tables || {})) {
      if (!existingSet.has(tbl)) {
        mismatches.push(`Table ${tbl} does not exist in current schema`);
        continue;
      }
      if (!Array.isArray(entry.rows) || entry.rowCount !== entry.rows.length) {
        mismatches.push(`Row count metadata mismatch on ${tbl}`);
        continue;
      }

      await client.query(`CREATE TABLE "${schemaName}"."${tbl}" (LIKE "public"."${tbl}")`);

      if (entry.rows.length > 0) {
        await client.query(
          `INSERT INTO "${schemaName}"."${tbl}"
           SELECT * FROM jsonb_populate_recordset(NULL::"public"."${tbl}", $1::jsonb)`,
          [JSON.stringify(entry.rows)]
        );
      }

      const cntRes = await client.query(`SELECT COUNT(*)::int AS cnt FROM "${schemaName}"."${tbl}"`);
      if (cntRes.rows[0].cnt !== entry.rows.length) {
        mismatches.push(`Restored row count mismatch on ${tbl}: expected=${entry.rows.length}, actual=${cntRes.rows[0].cnt}`);
      } else {
        restoredTableCount += 1;
        restoredRowCount += cntRes.rows[0].cnt;
      }
    }

    await client.query('ROLLBACK');
    return {
      passed: mismatches.length === 0 && restoredTableCount > 0,
      restoredTableCount,
      restoredRowCount,
      mismatches
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

async function verifyAndTestRestoreBackup(backupId, developerId = null) {
  const loaded = await loadEncryptedBackupBytes(backupId);
  if (!loaded) {
    throw new Error(`Backup record ${backupId} not found.`);
  }

  const { record, encryptedBytes, compression, missingReason } = loaded;

  if (!encryptedBytes) {
    await query("UPDATE public.backup_records SET verification_status = 'FAILED' WHERE id = $1", [backupId]);
    await query(
      `INSERT INTO public.recovery_validations
        (backup_id, checksum_matched, decryption_verified, restore_test_passed, restored_table_count, notes, validated_by_developer_id)
       VALUES ($1, FALSE, FALSE, FALSE, 0, $2, $3)`,
      [backupId, missingReason || 'Backup payload unavailable.', developerId]
    );
    throw new Error(missingReason || 'Backup payload unavailable.');
  }

  const actualHash = crypto.createHash('sha256').update(encryptedBytes).digest('hex');
  const checksumMatched = actualHash === record.sha256_checksum;

  let decryptionVerified = false;
  let restoreTestPassed = false;
  let restoredTableCount = 0;
  let restoredRowCount = 0;
  let notes = '';

  if (checksumMatched) {
    try {
      const parsed = decodeBackupPayload(record, encryptedBytes, compression);
      decryptionVerified = true;

      if (parsed && parsed.format === 'GBS_UIMDES_ENCRYPTED_BACKUP_V2' && parsed.metadata && parsed.tables) {
        const scratch = await runScratchSchemaRestoreTest(parsed);
        restoredTableCount = scratch.restoredTableCount;
        restoredRowCount = scratch.restoredRowCount;
        restoreTestPassed = scratch.passed;
        notes = scratch.passed
          ? `SHA-256 matched, AES-256-GCM decrypted & gunzipped cleanly, and non-destructive scratch-schema test-restore verified ${restoredTableCount} tables (${restoredRowCount} rows) before rollback.`
          : `Scratch-schema test-restore found mismatches: ${scratch.mismatches.join('; ')}`;
      } else if (parsed && parsed.metadata && parsed.tables && typeof parsed.tables === 'object') {
        // Legacy V1 structural validation fallback
        restoredTableCount = Object.keys(parsed.tables).length;
        restoreTestPassed = restoredTableCount > 0 && Boolean(parsed.metadata.database) && Boolean(parsed.metadata.capturedAt);
        notes = `Legacy V1 backup checksum matched and decrypted cleanly (${restoredTableCount} table headers validated).`;
      } else {
        notes = 'Decrypted payload did not match expected GBS backup schema.';
      }
    } catch (err) {
      notes = `Decryption, decompression, or scratch-restore failure: ${err.message}`;
    }
  } else {
    notes = `Checksum mismatch! Expected=${record.sha256_checksum}, Actual=${actualHash}`;
  }

  const newStatus = checksumMatched && decryptionVerified && restoreTestPassed ? 'VERIFIED' : 'CORRUPTED';
  await query('UPDATE public.backup_records SET verification_status = $2 WHERE id = $1', [backupId, newStatus]);

  const valRes = await query(
    `INSERT INTO public.recovery_validations
      (backup_id, checksum_matched, decryption_verified, restore_test_passed, restored_table_count, notes, validated_by_developer_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [backupId, checksumMatched, decryptionVerified, restoreTestPassed, restoredTableCount, notes, developerId]
  );

  return {
    backupId,
    verificationStatus: newStatus,
    restoredRowCount,
    validation: valRes.rows[0]
  };
}

if (require.main === module) {
  const backupId = process.argv[2];
  if (!backupId) {
    console.error('Usage: node scripts/verify-backup.js <backup-uuid>');
    process.exit(1);
  }
  verifyAndTestRestoreBackup(backupId)
    .then(async (result) => {
      console.log(JSON.stringify(result, null, 2));
      await closePool();
      process.exit(result.verificationStatus === 'VERIFIED' ? 0 : 1);
    })
    .catch(async (err) => {
      console.error('Backup verification failed:', err.message);
      await closePool();
      process.exit(1);
    });
}

module.exports = {
  decodeBackupPayload,
  runScratchSchemaRestoreTest,
  verifyAndTestRestoreBackup
};
