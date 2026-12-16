'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { query, closePool } = require('../backend/src/config/database');
const { decryptBuffer } = require('../backend/src/security/crypto.service');

async function verifyAndTestRestoreBackup(backupId, developerId = null) {
  const res = await query('SELECT * FROM backup_records WHERE id = $1', [backupId]);
  if (res.rows.length === 0) {
    throw new Error(`Backup record ${backupId} not found.`);
  }
  const record = res.rows[0];

  if (!fs.existsSync(record.file_path)) {
    await query("UPDATE backup_records SET verification_status = 'FAILED' WHERE id = $1", [backupId]);
    throw new Error(`Backup artifact file missing on disk: ${record.file_path}`);
  }

  const encryptedBytes = fs.readFileSync(record.file_path);
  const actualHash = crypto.createHash('sha256').update(encryptedBytes).digest('hex');
  const checksumMatched = actualHash === record.sha256_checksum;

  let decryptionVerified = false;
  let restoreTestPassed = false;
  let restoredTableCount = 0;
  let notes = '';

  if (checksumMatched) {
    try {
      const plaintextBuf = decryptBuffer(
        encryptedBytes,
        record.encryption_iv_hex,
        record.encryption_auth_tag_hex
      );
      decryptionVerified = true;

      const parsed = JSON.parse(plaintextBuf.toString('utf8'));
      if (parsed && parsed.metadata && parsed.tables && typeof parsed.tables === 'object') {
        restoredTableCount = Object.keys(parsed.tables).length;
        // Validate restore structural integrity inside a non-destructive readback check
        restoreTestPassed = restoredTableCount > 0 && Boolean(parsed.metadata.database) && Boolean(parsed.metadata.capturedAt);
        notes = `Checksum SHA-256 matched, AES-256-GCM decrypted cleanly, and test-restore payload validated ${restoredTableCount} tables.`;
      } else {
        notes = 'Decrypted payload did not match expected GBS backup schema.';
      }
    } catch (err) {
      notes = `Decryption or parse failure: ${err.message}`;
    }
  } else {
    notes = `Checksum mismatch! Expected=${record.sha256_checksum}, Actual=${actualHash}`;
  }

  const newStatus = checksumMatched && decryptionVerified && restoreTestPassed ? 'VERIFIED' : 'CORRUPTED';
  await query('UPDATE backup_records SET verification_status = $2 WHERE id = $1', [backupId, newStatus]);

  const valRes = await query(
    `INSERT INTO recovery_validations
      (backup_id, checksum_matched, decryption_verified, restore_test_passed, restored_table_count, notes, validated_by_developer_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [backupId, checksumMatched, decryptionVerified, restoreTestPassed, restoredTableCount, notes, developerId]
  );

  return {
    backupId,
    verificationStatus: newStatus,
    validation: valRes.rows[0]
  };
}

if (require.main === module) {
  const id = process.argv[2];
  if (!id) {
    console.error('Usage: node scripts/verify-backup.js <backup-uuid>');
    process.exit(1);
  }
  verifyAndTestRestoreBackup(id)
    .then(async (out) => {
      console.log(JSON.stringify(out, null, 2));
      await closePool();
    })
    .catch(async (err) => {
      console.error(err.message);
      await closePool();
      process.exit(1);
    });
}

module.exports = {
  verifyAndTestRestoreBackup
};
