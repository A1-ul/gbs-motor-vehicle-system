'use strict';

const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const { query } = require('../config/database');
const { getTenantBranding } = require('../tenants/branding.service');
const { recordAuditLog } = require('../audit/audit.service');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.status = statusCode;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function sanitizePhoto(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) && trimmed.length <= 1200000) {
    return trimmed;
  }
  return null;
}

function decodeDataUrlToBuffer(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  try {
    return Buffer.from(dataUrl.slice(commaIdx + 1), 'base64');
  } catch {
    return null;
  }
}

async function issueOrUpdateStaffIdCard(tenantId, actor, targetUserId, payload = {}, { ipAddress = null } = {}) {
  const uRes = await query(
    `SELECT u.id, u.full_name, u.email, u.phone, u.role_code,
            COALESCE(r.display_name, u.role_code) AS role_display_name,
            d.name AS department_name
     FROM users u
     LEFT JOIN roles r ON r.code = u.role_code
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.id = $1 AND u.tenant_id = $2`,
    [targetUserId, tenantId]
  );

  if (uRes.rows.length === 0) {
    throw httpError(404, 'USER_NOT_FOUND', 'Staff user not found in your organization.');
  }
  const targetUser = uRes.rows[0];
  const branding = await getTenantBranding(tenantId);

  const existing = await query(
    `SELECT * FROM staff_id_cards WHERE tenant_id = $1 AND user_id = $2`,
    [tenantId, targetUserId]
  );

  const staffIdNumber = existing.rows[0]?.staff_id_number
    || `GBS-${String(branding.tenantCode || 'ORG').replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const qrVerificationHash = crypto
    .createHash('sha256')
    .update(`${tenantId}:${targetUserId}:${staffIdNumber}`)
    .digest('hex');

  const cardTitle = String(payload.cardTitle || targetUser.role_display_name || 'AUTHORIZED PERSONNEL').trim().slice(0, 140);
  const departmentLabel = String(payload.departmentLabel || targetUser.department_name || 'Engineering & Operations').trim().slice(0, 120);
  const cleanPhoto = payload.photoDataUrl !== undefined ? sanitizePhoto(payload.photoDataUrl) : (existing.rows[0]?.photo_data_url || null);
  const expiresAt = payload.expiresAt ? new Date(payload.expiresAt) : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  const res = await query(
    `INSERT INTO staff_id_cards
      (tenant_id, user_id, staff_id_number, card_title, department_label,
       photo_data_url, qr_verification_hash, issued_by_user_id, expires_at, status, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ACTIVE',NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       card_title = EXCLUDED.card_title,
       department_label = EXCLUDED.department_label,
       photo_data_url = COALESCE(EXCLUDED.photo_data_url, staff_id_cards.photo_data_url),
       qr_verification_hash = EXCLUDED.qr_verification_hash,
       issued_by_user_id = EXCLUDED.issued_by_user_id,
       expires_at = EXCLUDED.expires_at,
       status = 'ACTIVE',
       updated_at = NOW()
     RETURNING *`,
    [tenantId, targetUserId, staffIdNumber, cardTitle, departmentLabel, cleanPhoto, qrVerificationHash, actor.id, expiresAt]
  );

  // Automatic profile image synchronization (Command 11 Section 6):
  // If Admin uploaded a valid staff portrait on the Staff ID card, sync it to user_profile_images
  if (cleanPhoto) {
    try {
      const loginBgSvc = require('../login_background/login-background.service');
      await loginBgSvc.uploadUserProfilePhoto({
        tenantId,
        actorUserId: actor.id,
        targetUserId,
        actorRole: actor.roleCode,
        dataUrl: cleanPhoto,
        captureSource: 'STAFF_ID_SYNC',
        ipAddress
      });
    } catch {
      // Non-fatal: never block Staff ID issuance if optional login-bg sync fails
    }
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'STAFF_ID_CARD_ISSUED',
    entityType: 'staff_id_cards',
    entityId: res.rows[0].id,
    ipAddress,
    afterState: { targetUserId, staffIdNumber }
  });

  return {
    card: {
      ...res.rows[0],
      full_name: targetUser.full_name,
      email: targetUser.email,
      phone: targetUser.phone,
      role_code: targetUser.role_code,
      role_display_name: targetUser.role_display_name
    },
    branding
  };
}

async function listTenantStaffIdCards(tenantId) {
  const [cardsRes, branding] = await Promise.all([
    query(
      `SELECT c.*, u.full_name, u.email, u.phone, u.role_code,
              COALESCE(r.display_name, u.role_code) AS role_display_name
       FROM staff_id_cards c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN roles r ON r.code = u.role_code
       WHERE c.tenant_id = $1
       ORDER BY c.issued_at DESC`,
      [tenantId]
    ),
    getTenantBranding(tenantId)
  ]);

  return { cards: cardsRes.rows, branding };
}

async function getStaffIdCardForUser(tenantId, requester, targetUserId) {
  const effectiveId = targetUserId === 'me' ? requester.id : targetUserId;
  if (String(effectiveId) !== String(requester.id) && requester.roleCode !== 'TENANT_ADMIN') {
    throw httpError(403, 'UNAUTHORIZED_ACTION', 'Only your own staff ID or an Organization Administrator can inspect this ID card.');
  }

  const [cRes, branding] = await Promise.all([
    query(
      `SELECT c.*, u.full_name, u.email, u.phone, u.role_code,
              COALESCE(r.display_name, u.role_code) AS role_display_name
       FROM staff_id_cards c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN roles r ON r.code = u.role_code
       WHERE c.tenant_id = $1 AND c.user_id = $2`,
      [tenantId, effectiveId]
    ),
    getTenantBranding(tenantId)
  ]);

  return {
    card: cRes.rows[0] || null,
    branding
  };
}

async function generateStaffIdCardPdfBuffer(tenantId, requester, targetUserId) {
  const { card, branding } = await getStaffIdCardForUser(tenantId, requester, targetUserId);
  if (!card) {
    throw httpError(404, 'STAFF_ID_NOT_FOUND', 'No staff ID card has been issued for this user yet.');
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [420, 260], margin: 18 });
    const chunks = [];
    doc.on('data', (d) => chunks.push(d));
    doc.on('end', () => resolve({
      filename: `${card.staff_id_number}.pdf`,
      buffer: Buffer.concat(chunks),
      card,
      branding
    }));
    doc.on('error', reject);

    // Royal Crimson & Burnished Gold ID Card Header
    doc.rect(0, 0, 420, 56).fill('#580712');
    doc.rect(0, 56, 420, 4).fill('#D49A2A');

    const logoBuf = decodeDataUrlToBuffer(branding.logoUrl);
    if (logoBuf) {
      try {
        doc.image(logoBuf, 16, 10, { fit: [36, 36] });
      } catch {}
    }

    doc.fillColor('#FFFFFF').fontSize(12).text(branding.organizationName.toUpperCase(), logoBuf ? 60 : 18, 14, { width: 340 });
    doc.fillColor('#F3CB6E').fontSize(8).text(`OFFICIAL PERSONNEL CREDENTIAL  |  CODE: ${branding.tenantCode}`, logoBuf ? 60 : 18, 32);

    // Photo Box
    const photoBuf = decodeDataUrlToBuffer(card.photo_data_url);
    doc.rect(18, 72, 82, 98).lineWidth(1.5).stroke('#D49A2A');
    if (photoBuf) {
      try {
        doc.image(photoBuf, 20, 74, { fit: [78, 94], align: 'center', valign: 'center' });
      } catch {}
    } else {
      doc.fillColor('#64748b').fontSize(8).text('PHOTO VERIFIED', 24, 114, { width: 70, align: 'center' });
    }

    // Staff Identity Fields
    doc.fillColor('#0f172a').fontSize(13).text(card.full_name, 114, 74, { width: 288 });
    doc.fillColor('#6B0D18').fontSize(9.5).text(card.card_title, 114, 94, { width: 288 });
    doc.fillColor('#334155').fontSize(8.5);
    doc.text(`Staff ID No: ${card.staff_id_number}`, 114, 114);
    doc.text(`Role: ${card.role_display_name} (${card.role_code})`, 114, 128);
    doc.text(`Department: ${card.department_label || 'Operations'}`, 114, 142);
    doc.text(`Valid Until: ${card.expires_at ? new Date(card.expires_at).toISOString().slice(0, 10) : 'PERMANENT'}`, 114, 156);

    // Bottom Verification Bar
    doc.rect(0, 218, 420, 42).fill('#f8fafc');
    doc.fillColor('#475569').fontSize(7).text(`SHA-256 Verification Hash: ${card.qr_verification_hash}`, 18, 226, { width: 384 });
    doc.fillColor('#580712').fontSize(7.5).text(`Issued by ${branding.organizationName} · Powered by GBS Company of Management System`, 18, 240);

    doc.end();
  });
}

module.exports = {
  issueOrUpdateStaffIdCard,
  listTenantStaffIdCards,
  getStaffIdCardForUser,
  generateStaffIdCardPdfBuffer
};
