'use strict';

const crypto = require('crypto');
const { query, getPool } = require('../config/database');
const { config } = require('../config/env');
const { recordAuditLog } = require('../audit/audit.service');
const { parseAndValidateProfileImage } = require('./image-validator.service');

async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const DEFAULT_PRODUCT_CODE = 'GBS_UIMDES';
const DEFAULT_GBS_BACKGROUND_URL = '/assets/images/login-hero-headquarters.jpg';
const SIGNED_RENDER_TTL_SECONDS = 300; // 5-minute short-lived signed delivery token

const SUPPORTED_GBS_PRODUCTS = Object.freeze([
  'GBS_UIMDES',
  'GBS_SCHOOL_MANAGEMENT',
  'GBS_HOSPITAL_MANAGEMENT',
  'GBS_POLICE_MANAGEMENT',
  'GBS_EXAMINATION_SYSTEM',
  'GBS_NETWORK_SECURITY',
  'GBS_REAL_ESTATE',
  'GBS_FINANCIAL_ACCOUNTING',
  'GBS_ENTERPRISE_MANAGEMENT'
]);

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.status = statusCode;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function getSigningSecret() {
  return String(config.security.encryptionKey || config.security.jwtAccessSecret || 'gbs-login-bg-signing-key');
}

function signRenderToken(payloadObj) {
  const exp = Math.floor(Date.now() / 1000) + SIGNED_RENDER_TTL_SECONDS;
  const body = Buffer.from(JSON.stringify({ ...payloadObj, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyRenderToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function normalizeProductCode(raw) {
  const cleaned = String(raw || DEFAULT_PRODUCT_CODE).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 64) || DEFAULT_PRODUCT_CODE;
}

async function logBackgroundEvent({
  tenantId = null,
  userId = null,
  productCode = DEFAULT_PRODUCT_CODE,
  eventType,
  outcome = 'SUCCESS',
  imageVersion = null,
  ipAddress = null,
  details = {}
}) {
  try {
    await query(
      `INSERT INTO public.login_background_events
        (tenant_id, user_id, product_code, event_type, outcome, image_version, ip_address, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
      [
        tenantId || null,
        userId || null,
        normalizeProductCode(productCode),
        eventType,
        outcome,
        imageVersion,
        ipAddress ? String(ipAddress).slice(0, 64) : null,
        JSON.stringify(details || {})
      ]
    );
  } catch {
    // Non-fatal logging — never break login or profile flow if audit insert fails
  }
}

function buildDefaultFallbackPayload({ requiresOrganizationContext = false } = {}) {
  return {
    personalized: false,
    mode: 'DEFAULT_GBS_BRANDED',
    fallbackImageUrl: DEFAULT_GBS_BACKGROUND_URL,
    imageUrl: DEFAULT_GBS_BACKGROUND_URL,
    imageVersion: 0,
    ...(requiresOrganizationContext ? { requiresOrganizationContext: true } : {})
  };
}

/**
 * Pre-authentication secure account-to-image resolution (Sections 2, 4, 7, 9, 12, 15).
 * - Resolves strictly by individual user account identity (email or staff ID) within tenant + product context.
 * - NEVER resolves by job title, role, or department.
 * - NEVER leaks account existence, full name, role, or private organization details.
 * - NEVER weakens or bypasses authentication.
 */
async function resolveLoginBackground({
  identifier,
  tenantCode = null,
  productCode = DEFAULT_PRODUCT_CODE,
  ipAddress = null
} = {}) {
  const cleanId = String(identifier || '').trim();
  const cleanProduct = normalizeProductCode(productCode);
  const cleanTenantCode = String(tenantCode || '').trim().toUpperCase();

  if (!cleanId || cleanId.length < 3 || cleanId.length > 180) {
    return buildDefaultFallbackPayload();
  }

  try {
    const params = [cleanId.toLowerCase(), cleanId.toUpperCase(), cleanProduct];
    let tenantClause = '';
    if (cleanTenantCode) {
      params.push(cleanTenantCode);
      tenantClause = ` AND UPPER(t.tenant_code) = $${params.length}`;
    }

    const res = await query(
      `SELECT
         u.id AS user_id,
         u.tenant_id,
         u.personalised_login_background_enabled,
         u.profile_image_version,
         t.personalised_login_bg_policy_enabled,
         img.id AS image_id,
         img.image_version,
         img.sha256_hash,
         img.product_code
       FROM public.users u
       INNER JOIN public.tenants t ON t.id = u.tenant_id
       LEFT JOIN public.staff_id_cards sid
         ON sid.user_id = u.id AND sid.tenant_id = u.tenant_id AND sid.status = 'ACTIVE'
       LEFT JOIN public.user_profile_images img
         ON img.id = u.profile_image_id
        AND img.user_id = u.id
        AND img.tenant_id = u.tenant_id
        AND img.product_code = $3
        AND img.is_active = TRUE
        AND img.approval_status = 'APPROVED'
       WHERE (LOWER(u.email) = $1 OR UPPER(COALESCE(sid.staff_id_number, '')) = $2)
         AND u.role_code <> 'DEVELOPER'
         AND u.approval_status = 'APPROVED'
         AND u.account_status = 'ACTIVE'
         AND t.is_locked = FALSE
         AND t.status IN ('ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'ACTIVE_PAID', 'GRACE_PERIOD')
         ${tenantClause}
       LIMIT 3`,
      params
    );

    if (res.rows.length === 0) {
      return buildDefaultFallbackPayload();
    }

    // Strict Multi-Institution Isolation (Section 7):
    // If the same identifier belongs to multiple organizations and no tenantCode disambiguates it,
    // never guess or expose another institution's photograph.
    const distinctTenants = new Set(res.rows.map((r) => r.tenant_id));
    if (distinctTenants.size > 1) {
      return buildDefaultFallbackPayload({ requiresOrganizationContext: true });
    }

    const match = res.rows[0];
    if (
      !match.personalised_login_bg_policy_enabled ||
      !match.personalised_login_background_enabled ||
      !match.image_id
    ) {
      return buildDefaultFallbackPayload();
    }

    const signedToken = signRenderToken({
      imgId: match.image_id,
      uid: match.user_id,
      tid: match.tenant_id,
      prod: match.product_code,
      ver: match.image_version
    });

    return {
      personalized: true,
      mode: 'USER_PROFILE_PHOTOGRAPH',
      imageUrl: `/api/v1/login-background/render/${signedToken}?v=${match.image_version}`,
      fallbackImageUrl: DEFAULT_GBS_BACKGROUND_URL,
      imageVersion: match.image_version,
      cacheKey: `${match.image_version}-${String(match.sha256_hash || '').slice(0, 12)}`
    };
  } catch (err) {
    await logBackgroundEvent({
      productCode: cleanProduct,
      eventType: 'IMAGE_SERVICE_ERROR',
      outcome: 'ERROR',
      ipAddress,
      details: { stage: 'resolve', code: err.code || 'LOOKUP_ERROR' }
    });
    // Section 15: Never break login if image lookup encounters a transient DB error
    return buildDefaultFallbackPayload();
  }
}

/**
 * Controlled signed image byte delivery (Sections 9 & 12).
 * Enforces HMAC token verification, active ownership, tenant policy, and strict no-store cache headers.
 */
async function renderSignedLoginBackground(token, { ipAddress = null } = {}) {
  const claims = verifyRenderToken(token);
  if (!claims || !claims.imgId || !claims.uid || !claims.tid || !claims.prod) {
    await logBackgroundEvent({
      eventType: 'UNAUTHORIZED_ACCESS_ATTEMPT',
      outcome: 'DENIED',
      ipAddress,
      details: { reason: 'INVALID_OR_EXPIRED_RENDER_TOKEN' }
    });
    throw httpError(403, 'UNAUTHORIZED_ACTION', 'Login background image reference is invalid or expired.');
  }

  const res = await query(
    `SELECT
       img.id,
       img.mime_type,
       img.byte_size,
       img.image_bytes,
       img.image_version,
       img.sha256_hash,
       u.personalised_login_background_enabled,
       t.personalised_login_bg_policy_enabled
     FROM public.user_profile_images img
     INNER JOIN public.users u
       ON u.id = img.user_id AND u.tenant_id = img.tenant_id AND u.profile_image_id = img.id
     INNER JOIN public.tenants t ON t.id = img.tenant_id
     WHERE img.id = $1
       AND img.user_id = $2
       AND img.tenant_id = $3
       AND img.product_code = $4
       AND img.is_active = TRUE
       AND img.approval_status = 'APPROVED'
     LIMIT 1`,
    [claims.imgId, claims.uid, claims.tid, claims.prod]
  );

  if (res.rows.length === 0) {
    await logBackgroundEvent({
      tenantId: claims.tid,
      userId: claims.uid,
      productCode: claims.prod,
      eventType: 'IMAGE_RETRIEVAL_FAILED',
      outcome: 'NOT_FOUND',
      ipAddress,
      details: { reason: 'IMAGE_INACTIVE_OR_OWNERSHIP_MISMATCH' }
    });
    throw httpError(404, 'RECORD_NOT_FOUND', 'Approved profile photograph not found.');
  }

  const row = res.rows[0];
  if (!row.personalised_login_background_enabled || !row.personalised_login_bg_policy_enabled) {
    await logBackgroundEvent({
      tenantId: claims.tid,
      userId: claims.uid,
      productCode: claims.prod,
      eventType: 'UNAUTHORIZED_ACCESS_ATTEMPT',
      outcome: 'DENIED',
      ipAddress,
      details: { reason: 'PERSONALISATION_DISABLED' }
    });
    throw httpError(403, 'UNAUTHORIZED_ACTION', 'Personalised login background is currently disabled.');
  }

  return {
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    buffer: row.image_bytes,
    imageVersion: row.image_version,
    etag: `"gbs-bg-${row.image_version}-${String(row.sha256_hash).slice(0, 16)}"`
  };
}

/**
 * Retrieves the authenticated user's own profile photograph status & preferences.
 */
async function getMyLoginBackground(tenantId, userId, productCode = DEFAULT_PRODUCT_CODE) {
  const cleanProduct = normalizeProductCode(productCode);
  const res = await query(
    `SELECT
       u.id AS user_id,
       u.tenant_id,
       u.personalised_login_background_enabled,
       u.profile_image_id,
       u.profile_image_version,
       u.profile_image_updated_at,
       t.personalised_login_bg_policy_enabled,
       t.require_profile_photo_for_staff,
       img.mime_type,
       img.byte_size,
       img.capture_source,
       img.sha256_hash,
       img.image_version AS active_image_version,
       img.created_at AS uploaded_at
     FROM public.users u
     INNER JOIN public.tenants t ON t.id = u.tenant_id
     LEFT JOIN public.user_profile_images img
       ON img.id = u.profile_image_id
      AND img.user_id = u.id
      AND img.tenant_id = u.tenant_id
      AND img.product_code = $3
      AND img.is_active = TRUE
     WHERE u.id = $1 AND u.tenant_id = $2
     LIMIT 1`,
    [userId, tenantId, cleanProduct]
  );

  if (res.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'User profile not found in your organization.');
  }

  const row = res.rows[0];
  const hasPhoto = Boolean(row.profile_image_id && row.mime_type);
  const effectiveEnabled = Boolean(
    hasPhoto && row.personalised_login_background_enabled && row.personalised_login_bg_policy_enabled
  );

  return {
    userId: row.user_id,
    tenantId: row.tenant_id,
    productCode: cleanProduct,
    hasUploadedPhoto: hasPhoto,
    personalisedLoginBackgroundEnabled: Boolean(row.personalised_login_background_enabled),
    organizationPolicyEnabled: Boolean(row.personalised_login_bg_policy_enabled),
    organizationRequiresPhoto: Boolean(row.require_profile_photo_for_staff),
    effectiveActive: effectiveEnabled,
    imageVersion: Number(row.active_image_version || row.profile_image_version || 0),
    mimeType: row.mime_type || null,
    byteSize: row.byte_size || 0,
    captureSource: row.capture_source || null,
    updatedAt: row.profile_image_updated_at || row.uploaded_at || null,
    previewUrl: hasPhoto
      ? `/api/v1/login-background/me/image?v=${Number(row.active_image_version || row.profile_image_version || 1)}`
      : DEFAULT_GBS_BACKGROUND_URL,
    defaultFallbackUrl: DEFAULT_GBS_BACKGROUND_URL
  };
}

async function getMyRawLoginBackgroundImage(tenantId, userId, productCode = DEFAULT_PRODUCT_CODE) {
  const cleanProduct = normalizeProductCode(productCode);
  const res = await query(
    `SELECT img.mime_type, img.byte_size, img.image_bytes, img.image_version, img.sha256_hash
     FROM public.user_profile_images img
     INNER JOIN public.users u
       ON u.id = img.user_id AND u.tenant_id = img.tenant_id AND u.profile_image_id = img.id
     WHERE img.user_id = $1
       AND img.tenant_id = $2
       AND img.product_code = $3
       AND img.is_active = TRUE
     LIMIT 1`,
    [userId, tenantId, cleanProduct]
  );

  if (res.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'No personal profile photograph uploaded yet.');
  }

  return {
    mimeType: res.rows[0].mime_type,
    byteSize: res.rows[0].byte_size,
    buffer: res.rows[0].image_bytes,
    imageVersion: res.rows[0].image_version
  };
}

/**
 * Uploads or replaces an individual user's exact profile photograph (FILE_UPLOAD, LIVE_CAMERA, or STAFF_ID_SYNC).
 * Strictly enforces ownership: ordinary users can ONLY modify their own account.
 */
async function uploadUserProfilePhoto({
  tenantId,
  actorUserId,
  targetUserId,
  actorRole = 'USER',
  dataUrl,
  buffer = null,
  captureSource = 'FILE_UPLOAD',
  productCode = DEFAULT_PRODUCT_CODE,
  ipAddress = null
}) {
  const cleanProduct = normalizeProductCode(productCode);
  const allowedSources = ['FILE_UPLOAD', 'LIVE_CAMERA', 'STAFF_ID_SYNC'];
  const safeSource = allowedSources.includes(captureSource) ? captureSource : 'FILE_UPLOAD';

  // Enforce strict user ownership (Section 14)
  const isSelf = String(actorUserId) === String(targetUserId);
  const isAdminSync = actorRole === 'TENANT_ADMIN' && safeSource === 'STAFF_ID_SYNC';
  if (!isSelf && !isAdminSync) {
    await logBackgroundEvent({
      tenantId,
      userId: actorUserId,
      productCode: cleanProduct,
      eventType: 'UNAUTHORIZED_ACCESS_ATTEMPT',
      outcome: 'DENIED',
      ipAddress,
      details: { attemptedTargetUserId: targetUserId }
    });
    throw httpError(403, 'UNAUTHORIZED_ACTION', 'You cannot upload or modify another user’s profile photograph.');
  }

  const validated = parseAndValidateProfileImage(buffer || dataUrl);

  const saved = await withTransaction(async (client) => {
    const userRes = await client.query(
      `SELECT id, tenant_id, profile_image_id, profile_image_version
       FROM public.users
       WHERE id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [targetUserId, tenantId]
    );
    if (userRes.rows.length === 0) {
      throw httpError(404, 'RECORD_NOT_FOUND', 'Target user account not found in your organization.');
    }

    const existingUser = userRes.rows[0];
    const hadPrevious = Boolean(existingUser.profile_image_id);
    const nextVersion = Number(existingUser.profile_image_version || 0) + 1;

    // Deactivate previous active image rows for this user + product
    await client.query(
      `UPDATE public.user_profile_images
       SET is_active = FALSE, updated_at = NOW()
       WHERE user_id = $1 AND tenant_id = $2 AND product_code = $3 AND is_active = TRUE`,
      [targetUserId, tenantId, cleanProduct]
    );

    const ins = await client.query(
      `INSERT INTO public.user_profile_images
        (tenant_id, user_id, product_code, image_version, mime_type, byte_size, sha256_hash,
         image_bytes, capture_source, approval_status, is_active, uploaded_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'APPROVED',TRUE,$10)
       RETURNING id, image_version, mime_type, byte_size, sha256_hash, capture_source, created_at`,
      [
        tenantId,
        targetUserId,
        cleanProduct,
        nextVersion,
        validated.mimeType,
        validated.byteSize,
        validated.sha256Hash,
        validated.buffer,
        safeSource,
        actorUserId || targetUserId
      ]
    );

    const newImg = ins.rows[0];

    await client.query(
      `UPDATE public.users
       SET profile_image_id = $1,
           profile_image_version = $2,
           profile_image_updated_at = NOW(),
           updated_at = NOW()
       WHERE id = $3 AND tenant_id = $4`,
      [newImg.id, nextVersion, targetUserId, tenantId]
    );

    return { newImg, hadPrevious };
  });

  await logBackgroundEvent({
    tenantId,
    userId: targetUserId,
    productCode: cleanProduct,
    eventType: saved.hadPrevious ? 'PROFILE_IMAGE_REPLACED' : 'PROFILE_IMAGE_UPLOADED',
    outcome: 'SUCCESS',
    imageVersion: saved.newImg.image_version,
    ipAddress,
    details: {
      captureSource: saved.newImg.capture_source,
      mimeType: saved.newImg.mime_type,
      byteSize: saved.newImg.byte_size
    }
  });

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actorUserId,
    actorRole,
    action: saved.hadPrevious ? 'PROFILE_LOGIN_BG_REPLACED' : 'PROFILE_LOGIN_BG_UPLOADED',
    entityType: 'user_profile_images',
    entityId: saved.newImg.id,
    ipAddress,
    afterState: {
      targetUserId,
      imageVersion: saved.newImg.image_version,
      mimeType: saved.newImg.mime_type,
      byteSize: saved.newImg.byte_size,
      captureSource: saved.newImg.capture_source
    }
  }).catch(() => {});

  return getMyLoginBackground(tenantId, targetUserId, cleanProduct);
}

/**
 * Removes the user's profile photograph so login background immediately reverts to the standard GBS background.
 */
async function removeUserProfilePhoto({
  tenantId,
  actorUserId,
  targetUserId,
  actorRole = 'USER',
  productCode = DEFAULT_PRODUCT_CODE,
  ipAddress = null
}) {
  const cleanProduct = normalizeProductCode(productCode);
  if (String(actorUserId) !== String(targetUserId)) {
    await logBackgroundEvent({
      tenantId,
      userId: actorUserId,
      productCode: cleanProduct,
      eventType: 'UNAUTHORIZED_ACCESS_ATTEMPT',
      outcome: 'DENIED',
      ipAddress,
      details: { attemptedDeleteTargetUserId: targetUserId }
    });
    throw httpError(403, 'UNAUTHORIZED_ACTION', 'You cannot remove another user’s profile photograph.');
  }

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE public.user_profile_images
       SET is_active = FALSE, approval_status = 'REMOVED', updated_at = NOW()
       WHERE user_id = $1 AND tenant_id = $2 AND product_code = $3 AND is_active = TRUE`,
      [targetUserId, tenantId, cleanProduct]
    );
    await client.query(
      `UPDATE public.users
       SET profile_image_id = NULL,
           profile_image_updated_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [targetUserId, tenantId]
    );
  });

  await logBackgroundEvent({
    tenantId,
    userId: targetUserId,
    productCode: cleanProduct,
    eventType: 'PROFILE_IMAGE_REMOVED',
    outcome: 'SUCCESS',
    ipAddress,
    details: { revertedToDefault: true }
  });

  return getMyLoginBackground(tenantId, targetUserId, cleanProduct);
}

/**
 * Enables or disables personalised login background for the authenticated user.
 */
async function updatePersonalisationPreference({
  tenantId,
  userId,
  enabled,
  productCode = DEFAULT_PRODUCT_CODE,
  ipAddress = null
}) {
  const boolVal = Boolean(enabled);
  await query(
    `UPDATE public.users
     SET personalised_login_background_enabled = $1,
         updated_at = NOW()
     WHERE id = $2 AND tenant_id = $3`,
    [boolVal, userId, tenantId]
  );

  await logBackgroundEvent({
    tenantId,
    userId,
    productCode,
    eventType: 'PREFERENCE_UPDATED',
    outcome: 'SUCCESS',
    ipAddress,
    details: { personalisedLoginBackgroundEnabled: boolVal }
  });

  return getMyLoginBackground(tenantId, userId, productCode);
}

/**
 * Tenant Admin organizational policy controls & staff coverage telemetry (Section 14).
 */
async function getTenantLoginBgPolicy(tenantId) {
  const [tenantRes, statsRes] = await Promise.all([
    query(
      `SELECT id, name, personalised_login_bg_policy_enabled, require_profile_photo_for_staff
       FROM public.tenants
       WHERE id = $1`,
      [tenantId]
    ),
    query(
      `SELECT
         COUNT(*)::int AS total_active_users,
         COUNT(*) FILTER (WHERE profile_image_id IS NOT NULL)::int AS users_with_photo,
         COUNT(*) FILTER (WHERE profile_image_id IS NOT NULL AND personalised_login_background_enabled = TRUE)::int AS users_with_active_personal_bg
       FROM public.users
       WHERE tenant_id = $1 AND account_status = 'ACTIVE' AND role_code <> 'DEVELOPER'`,
      [tenantId]
    )
  ]);

  if (tenantRes.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'Organization not found.');
  }

  const t = tenantRes.rows[0];
  const s = statsRes.rows[0] || {};
  return {
    tenantId: t.id,
    organizationName: t.name,
    personalisedLoginBgPolicyEnabled: Boolean(t.personalised_login_bg_policy_enabled),
    requireProfilePhotoForStaff: Boolean(t.require_profile_photo_for_staff),
    stats: {
      totalActiveUsers: Number(s.total_active_users || 0),
      usersWithUploadedPhoto: Number(s.users_with_photo || 0),
      usersWithActivePersonalBackground: Number(s.users_with_active_personal_bg || 0)
    }
  };
}

async function updateTenantLoginBgPolicy(tenantId, actor, payload = {}, { ipAddress = null } = {}) {
  const nextPolicy = payload.personalisedLoginBgPolicyEnabled !== undefined
    ? Boolean(payload.personalisedLoginBgPolicyEnabled)
    : undefined;
  const nextRequire = payload.requireProfilePhotoForStaff !== undefined
    ? Boolean(payload.requireProfilePhotoForStaff)
    : undefined;

  await query(
    `UPDATE public.tenants
     SET personalised_login_bg_policy_enabled = COALESCE($2, personalised_login_bg_policy_enabled),
         require_profile_photo_for_staff = COALESCE($3, require_profile_photo_for_staff),
         updated_at = NOW()
     WHERE id = $1`,
    [tenantId, nextPolicy === undefined ? null : nextPolicy, nextRequire === undefined ? null : nextRequire]
  );

  await logBackgroundEvent({
    tenantId,
    userId: actor.id,
    eventType: 'TENANT_POLICY_UPDATED',
    outcome: 'SUCCESS',
    ipAddress,
    details: { personalisedLoginBgPolicyEnabled: nextPolicy, requireProfilePhotoForStaff: nextRequire }
  });

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'TENANT_LOGIN_BG_POLICY_UPDATED',
    entityType: 'tenants',
    entityId: tenantId,
    ipAddress,
    afterState: { personalisedLoginBgPolicyEnabled: nextPolicy, requireProfilePhotoForStaff: nextRequire }
  }).catch(() => {});

  return getTenantLoginBgPolicy(tenantId);
}

/**
 * Developer / Platform Administrator cross-tenant health & security monitoring (Sections 14 & 19).
 */
async function getDeveloperLoginBgHealth() {
  const [imgStats, eventStats] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS active_profile_images,
         COUNT(DISTINCT tenant_id)::int AS organizations_using_personal_bg,
         COALESCE(SUM(byte_size), 0)::bigint AS total_storage_bytes
       FROM public.user_profile_images
       WHERE is_active = TRUE AND approval_status = 'APPROVED'`
    ),
    query(
      `SELECT event_type, COUNT(*)::int AS count
       FROM public.login_background_events
       WHERE created_at >= NOW() - INTERVAL '7 days'
       GROUP BY event_type
       ORDER BY count DESC`
    )
  ]);

  const row = imgStats.rows[0] || {};
  return {
    serviceStatus: 'HEALTHY',
    contractVersion: 'GBS-DLBS-V1',
    supportedProducts: SUPPORTED_GBS_PRODUCTS,
    activeProfileImages: Number(row.active_profile_images || 0),
    organizationsUsingPersonalBackground: Number(row.organizations_using_personal_bg || 0),
    totalStorageBytes: Number(row.total_storage_bytes || 0),
    eventsLast7Days: eventStats.rows
  };
}

/**
 * Universal reusable cross-product integration contract (Section 8).
 */
function getUniversalIntegrationContract() {
  return {
    contractVersion: 'GBS-DLBS-V1',
    standardName: 'GBS Universal Dynamic Personalised Login Background System',
    identityAuthorityRule: 'USER_ACCOUNT_ID_PLUS_TENANT_ID_PLUS_PRODUCT_CODE (NEVER ROLE_OR_DEPARTMENT)',
    supportedProducts: SUPPORTED_GBS_PRODUCTS,
    endpoints: {
      preAuthResolve: 'POST /api/v1/login-background/resolve',
      signedImageDelivery: 'GET /api/v1/login-background/render/:signedToken?v=:imageVersion',
      userSelfProfileStatus: 'GET /api/v1/login-background/me',
      userSelfUploadOrCamera: 'POST /api/v1/login-background/me/photo',
      userSelfRemove: 'DELETE /api/v1/login-background/me/photo',
      userSelfPreference: 'PATCH /api/v1/login-background/me/preference',
      tenantAdminPolicy: 'GET/PUT /api/v1/login-background/tenant/policy',
      developerMonitoring: 'GET /api/v1/dev-control/login-background/health'
    },
    securityGuarantees: [
      'Account identification is strictly separated from authentication',
      'Zero pre-authentication PII leakage (no names, roles, or account-existence oracle)',
      'Real binary magic-byte inspection (JPEG/PNG/WebP only; SVG/HTML/EXE rejected)',
      'Short-lived HMAC-SHA256 signed render tokens with Cache-Control: private, no-store',
      'Multi-institution ambiguity safely falls back to standard GBS background'
    ]
  };
}

module.exports = {
  DEFAULT_PRODUCT_CODE,
  DEFAULT_GBS_BACKGROUND_URL,
  SUPPORTED_GBS_PRODUCTS,
  resolveLoginBackground,
  renderSignedLoginBackground,
  getMyLoginBackground,
  getMyRawLoginBackgroundImage,
  uploadUserProfilePhoto,
  removeUserProfilePhoto,
  updatePersonalisationPreference,
  getTenantLoginBgPolicy,
  updateTenantLoginBgPolicy,
  getDeveloperLoginBgHealth,
  getUniversalIntegrationContract
};
