'use strict';

const { getPool, query } = require('../../config/database');
const devRepo = require('../../developer/developer.repository');

const FORBIDDEN_COVERT_TRACKING_KEYS = new Set([
  'trackworkers', 'individualusertracking', 'backgroundemployeegps', 'coverttracking', 'trackstaffcovertly'
]);

const PERMITTED_CONTACT_ROLES = new Set(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'BILLING_ADMIN', 'SECURITY_ADMIN']);

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function getMappingProviderStatus() {
  const hasGoogleMaps = Boolean(String(process.env.GOOGLE_MAPS_API_KEY || '').trim());
  return {
    activeProvider: hasGoogleMaps ? 'GOOGLE_MAPS_PLATFORM_BACKEND' : 'OPENSTREETMAP_LEAFLET',
    googleMapsConfigured: hasGoogleMaps,
    openStreetMapLeafletReady: true,
    credentialsKeptStrictlyOnBackend: true,
    covertWorkerTrackingProhibited: true,
    ipLocationTreatedAsPhysicalPremises: false,
    requiredEnvKeyForGoogleMaps: 'GOOGLE_MAPS_API_KEY'
  };
}

function assertPrivacyCompliantLocationPayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  for (const [k, v] of Object.entries(payload)) {
    if (FORBIDDEN_COVERT_TRACKING_KEYS.has(String(k).toLowerCase()) && v === true) {
      throw httpError(
        400,
        'COVERT_LOCATION_TRACKING_FORBIDDEN',
        'Privacy policy violation: covert tracking of workers or individual users is strictly prohibited. Register organization premises only.'
      );
    }
  }
  const src = String(payload.locationSource || '').toUpperCase();
  if (src === 'IP_GEOLOCATION' || src === 'IP_DERIVED' || payload.fromIpAddress === true) {
    throw httpError(
      400,
      'IP_LOCATION_NOT_PHYSICAL_ADDRESS',
      'IP-derived geolocation must NEVER be assumed as a tenant physical premises address. Use explicit GPS consent or manual street address entry.'
    );
  }
  if (payload.consentNoticeAcknowledged === false) {
    throw httpError(
      400,
      'LOCATION_CONSENT_NOTICE_REQUIRED',
      'Transparent location permission notice must be acknowledged before registering organization coordinates or address.'
    );
  }
}

function buildNavigationMetadata(latitude, longitude, address) {
  const hasCoords = latitude != null && longitude != null;
  const latNum = hasCoords ? Number(latitude) : null;
  const lngNum = hasCoords ? Number(longitude) : null;
  const queryTarget = hasCoords ? `${latNum},${lngNum}` : encodeURIComponent(String(address || ''));
  return {
    hasCoordinates: hasCoords,
    googleMapsDirectionsUrl: queryTarget ? `https://www.google.com/maps/search/?api=1&query=${queryTarget}` : null,
    openStreetMapUrl: hasCoords ? `https://www.openstreetmap.org/?mlat=${latNum}&mlon=${lngNum}#map=16/${latNum}/${lngNum}` : null
  };
}

function clusterMappedTenants(items, gridDegrees = 0.5) {
  const cell = Math.max(0.05, Math.min(10, Number(gridDegrees || 0.5)));
  const buckets = new Map();

  for (const t of items) {
    if (t.latitude == null || t.longitude == null) continue;
    const lat = Number(t.latitude);
    const lng = Number(t.longitude);
    const latKey = Math.floor(lat / cell);
    const lngKey = Math.floor(lng / cell);
    const key = `${latKey}:${lngKey}`;
    if (!buckets.has(key)) {
      buckets.set(key, { latSum: 0, lngSum: 0, count: 0, tenantCodes: [], systems: new Set(), countries: new Set() });
    }
    const b = buckets.get(key);
    b.latSum += lat;
    b.lngSum += lng;
    b.count += 1;
    b.tenantCodes.push(t.tenantCode);
    b.systems.add(t.systemId);
    b.countries.add(t.country);
  }

  return Array.from(buckets.entries()).map(([clusterId, b]) => ({
    clusterId,
    centroidLatitude: Number((b.latSum / b.count).toFixed(6)),
    centroidLongitude: Number((b.lngSum / b.count).toFixed(6)),
    tenantCount: b.count,
    tenantCodes: b.tenantCodes,
    systemsRepresented: Array.from(b.systems),
    countries: Array.from(b.countries)
  }));
}

async function registerOrUpdateTenantLocation(actor, tenantId, payload, { ipAddress = null } = {}) {
  assertPrivacyCompliantLocationPayload(payload);

  const tRes = await query('SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1', [tenantId]);
  if (tRes.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Global tenant not found.');
  }
  const tenant = tRes.rows[0];

  const consentMode = String(payload.locationConsentMode || 'MANUAL_ENTRY').toUpperCase();
  if (consentMode === 'EXPLICIT_GPS' && (payload.latitude == null || payload.longitude == null)) {
    throw httpError(400, 'GPS_COORDINATES_REQUIRED', 'Latitude and longitude are required when EXPLICIT_GPS consent is selected.');
  }
  const address = String(payload.registeredAddress || tenant.registered_address || '').trim();
  if (!address) {
    throw httpError(400, 'REGISTERED_ADDRESS_REQUIRED', 'A registered organization street/premises address is required.');
  }

  const locationSource = payload.locationSource
    ? String(payload.locationSource).toUpperCase()
    : consentMode === 'EXPLICIT_GPS'
      ? 'EXPLICIT_BROWSER_GPS'
      : 'MANUAL_ADDRESS';

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const prevRes = await client.query('SELECT * FROM cde_tenant_registered_locations WHERE global_tenant_id = $1 LIMIT 1', [tenant.id]);
    const prev = prevRes.rows[0] || null;

    const up = await client.query(
      `INSERT INTO cde_tenant_registered_locations
        (global_tenant_id, registered_system_id, country, region, city, registered_address,
         latitude, longitude, location_consent_mode, location_source, consent_notice_acknowledged,
         covert_worker_tracking_prohibited, verification_status, last_authorized_update_by, last_authorized_update_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,TRUE,'UNVERIFIED',$11,NOW())
       ON CONFLICT (global_tenant_id) DO UPDATE SET
         country = EXCLUDED.country,
         region = EXCLUDED.region,
         city = EXCLUDED.city,
         registered_address = EXCLUDED.registered_address,
         latitude = EXCLUDED.latitude,
         longitude = EXCLUDED.longitude,
         location_consent_mode = EXCLUDED.location_consent_mode,
         location_source = EXCLUDED.location_source,
         verification_status = 'UNVERIFIED',
         last_authorized_update_by = EXCLUDED.last_authorized_update_by,
         last_authorized_update_at = NOW(),
         updated_at = NOW()
       RETURNING *`,
      [
        tenant.id,
        tenant.registered_system_id,
        payload.country || tenant.country || 'Ghana',
        payload.region ?? tenant.region ?? null,
        payload.city ?? tenant.city ?? null,
        address,
        payload.latitude ?? null,
        payload.longitude ?? null,
        consentMode,
        locationSource,
        actor?.id || null
      ]
    );

    await client.query(
      `UPDATE cde_global_tenants
       SET country = $2, region = $3, city = $4, registered_address = $5,
           latitude = $6, longitude = $7, location_consent_mode = $8, updated_at = NOW()
       WHERE id = $1`,
      [
        tenant.id,
        payload.country || tenant.country || 'Ghana',
        payload.region ?? tenant.region ?? null,
        payload.city ?? tenant.city ?? null,
        address,
        payload.latitude ?? null,
        payload.longitude ?? null,
        consentMode
      ]
    );

    await client.query(
      `INSERT INTO cde_tenant_location_history
        (global_tenant_id, previous_address, new_address, previous_latitude, previous_longitude,
         new_latitude, new_longitude, location_consent_mode, change_reason, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        tenant.id,
        prev?.registered_address || tenant.registered_address || null,
        address,
        prev?.latitude ?? tenant.latitude ?? null,
        prev?.longitude ?? tenant.longitude ?? null,
        payload.latitude ?? null,
        payload.longitude ?? null,
        consentMode,
        payload.changeReason || 'Authorized registered premises update',
        actor?.id || null
      ]
    );

    await client.query('COMMIT');

    await devRepo.recordDeveloperLog({
      channel: 'AUDIT',
      action: 'CDE_TENANT_LOCATION_REGISTERED',
      ipAddress,
      severity: 'INFO',
      metadata: {
        actorId: actor?.id || null,
        tenantCode: tenant.tenant_code,
        consentMode,
        locationSource
      }
    });

    const loc = up.rows[0];
    return {
      location: loc,
      navigation: buildNavigationMetadata(loc.latitude, loc.longitude, loc.registered_address)
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function verifyTenantLocation(actor, tenantId, { verificationStatus, verificationNote = '' }, { ipAddress = null } = {}) {
  const status = String(verificationStatus || '').toUpperCase();
  if (!['VERIFIED', 'NEEDS_CORRECTION'].includes(status)) {
    throw httpError(400, 'INVALID_VERIFICATION_STATUS', 'verificationStatus must be VERIFIED or NEEDS_CORRECTION.');
  }

  const upd = await query(
    `UPDATE cde_tenant_registered_locations
     SET verification_status = $2,
         verified_by = $3,
         verified_at = NOW(),
         verification_note = $4,
         updated_at = NOW()
     WHERE global_tenant_id = $1
     RETURNING *`,
    [tenantId, status, actor.id, verificationNote || null]
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'TENANT_LOCATION_NOT_FOUND', 'Registered tenant location record not found.');
  }

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: `CDE_TENANT_LOCATION_${status}`,
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, tenantId, verificationStatus: status, verificationNote }
  });

  return { location: upd.rows[0] };
}

async function listMappedTenants(
  actor,
  {
    systemId = null,
    country = null,
    region = null,
    verificationStatus = null,
    licenseStatus = null,
    subscriptionStatus = null,
    search = null,
    clusterGridDeg = 0.5
  } = {}
) {
  const conds = [];
  const params = [];

  if (systemId) {
    params.push(String(systemId).toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (country) {
    params.push(String(country).toLowerCase());
    conds.push(`LOWER(COALESCE(l.country, t.country)) = $${params.length}`);
  }
  if (region) {
    params.push(String(region).toLowerCase());
    conds.push(`LOWER(COALESCE(l.region, t.region, '')) = $${params.length}`);
  }
  if (verificationStatus) {
    params.push(String(verificationStatus).toUpperCase());
    conds.push(`COALESCE(l.verification_status, 'UNVERIFIED') = $${params.length}`);
  }
  if (licenseStatus) {
    params.push(String(licenseStatus).toUpperCase());
    conds.push(`t.license_status = $${params.length}`);
  }
  if (subscriptionStatus) {
    params.push(String(subscriptionStatus).toUpperCase());
    conds.push(`t.subscription_status = $${params.length}`);
  }
  if (search) {
    params.push(`%${String(search).trim().toLowerCase()}%`);
    conds.push(`(LOWER(t.organization_name) LIKE $${params.length} OR LOWER(t.tenant_code) LIKE $${params.length} OR LOWER(COALESCE(l.registered_address, t.registered_address, '')) LIKE $${params.length})`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT t.id, t.tenant_code, t.organization_name, t.onboarding_status, t.license_status, t.subscription_status,
            t.admin_full_name, t.admin_email, t.admin_phone,
            COALESCE(l.country, t.country) AS country,
            COALESCE(l.region, t.region) AS region,
            COALESCE(l.city, t.city) AS city,
            COALESCE(l.registered_address, t.registered_address) AS registered_address,
            COALESCE(l.latitude, t.latitude) AS latitude,
            COALESCE(l.longitude, t.longitude) AS longitude,
            COALESCE(l.location_consent_mode, t.location_consent_mode) AS location_consent_mode,
            COALESCE(l.verification_status, 'UNVERIFIED') AS verification_status,
            COALESCE(l.last_authorized_update_at, t.updated_at) AS last_authorized_update_at,
            s.system_id, s.system_name, s.product_category
     FROM cde_global_tenants t
     JOIN cde_registered_systems s ON s.id = t.registered_system_id
     LEFT JOIN cde_tenant_registered_locations l ON l.global_tenant_id = t.id
     ${where}
     ORDER BY t.created_at DESC
     LIMIT 500`,
    params
  );

  const canSeeContacts = PERMITTED_CONTACT_ROLES.has(actor?.roleCode);
  const tenants = res.rows.map((r) => ({
    tenantId: r.id,
    tenantCode: r.tenant_code,
    tenantName: r.organization_name,
    systemId: r.system_id,
    systemName: r.system_name,
    productCategory: r.product_category,
    country: r.country,
    region: r.region,
    city: r.city,
    registeredAddress: r.registered_address,
    latitude: r.latitude != null ? Number(r.latitude) : null,
    longitude: r.longitude != null ? Number(r.longitude) : null,
    locationConsentMode: r.location_consent_mode,
    verificationStatus: r.verification_status,
    onboardingStatus: r.onboarding_status,
    licenseStatus: r.license_status,
    subscriptionStatus: r.subscription_status,
    lastAuthorizedLocationUpdate: r.last_authorized_update_at,
    contactDetails: canSeeContacts
      ? { adminFullName: r.admin_full_name, adminEmail: r.admin_email, adminPhone: r.admin_phone }
      : { restricted: true, reason: 'Contact details restricted for read-only auditor role.' },
    navigation: buildNavigationMetadata(r.latitude, r.longitude, r.registered_address)
  }));

  const clusters = clusterMappedTenants(tenants, clusterGridDeg);

  return {
    provider: getMappingProviderStatus(),
    total: tenants.length,
    mappedWithCoordinates: tenants.filter((t) => t.latitude != null && t.longitude != null).length,
    clusters,
    tenants
  };
}

async function getTenantLocationDetail(actor, tenantId) {
  const [locRes, histRes] = await Promise.all([
    query(
      `SELECT t.id, t.tenant_code, t.organization_name, t.license_status, t.subscription_status, t.onboarding_status,
              t.admin_full_name, t.admin_email, t.admin_phone,
              COALESCE(l.country, t.country) AS country,
              COALESCE(l.region, t.region) AS region,
              COALESCE(l.city, t.city) AS city,
              COALESCE(l.registered_address, t.registered_address) AS registered_address,
              COALESCE(l.latitude, t.latitude) AS latitude,
              COALESCE(l.longitude, t.longitude) AS longitude,
              COALESCE(l.location_consent_mode, t.location_consent_mode) AS location_consent_mode,
              COALESCE(l.location_source, 'MANUAL_ADDRESS') AS location_source,
              COALESCE(l.verification_status, 'UNVERIFIED') AS verification_status,
              l.verified_at, l.verification_note,
              COALESCE(l.last_authorized_update_at, t.updated_at) AS last_authorized_update_at,
              s.system_id, s.system_name
       FROM cde_global_tenants t
       JOIN cde_registered_systems s ON s.id = t.registered_system_id
       LEFT JOIN cde_tenant_registered_locations l ON l.global_tenant_id = t.id
       WHERE t.id = $1
       LIMIT 1`,
      [tenantId]
    ),
    query(
      `SELECT h.*, d.email AS updated_by_email
       FROM cde_tenant_location_history h
       LEFT JOIN cde_developer_identities d ON d.id = h.updated_by
       WHERE h.global_tenant_id = $1
       ORDER BY h.recorded_at DESC
       LIMIT 50`,
      [tenantId]
    )
  ]);

  if (locRes.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Tenant location detail not found.');
  }

  const r = locRes.rows[0];
  const canSeeContacts = PERMITTED_CONTACT_ROLES.has(actor?.roleCode);
  return {
    tenantLocation: {
      tenantId: r.id,
      tenantCode: r.tenant_code,
      tenantName: r.organization_name,
      systemId: r.system_id,
      systemName: r.system_name,
      country: r.country,
      region: r.region,
      city: r.city,
      registeredAddress: r.registered_address,
      latitude: r.latitude != null ? Number(r.latitude) : null,
      longitude: r.longitude != null ? Number(r.longitude) : null,
      locationConsentMode: r.location_consent_mode,
      locationSource: r.location_source,
      verificationStatus: r.verification_status,
      verifiedAt: r.verified_at,
      verificationNote: r.verification_note,
      lastAuthorizedLocationUpdate: r.last_authorized_update_at,
      licenseStatus: r.license_status,
      subscriptionStatus: r.subscription_status,
      contactDetails: canSeeContacts
        ? { adminFullName: r.admin_full_name, adminEmail: r.admin_email, adminPhone: r.admin_phone }
        : { restricted: true },
      navigation: buildNavigationMetadata(r.latitude, r.longitude, r.registered_address)
    },
    history: histRes.rows
  };
}

module.exports = {
  getMappingProviderStatus,
  registerOrUpdateTenantLocation,
  verifyTenantLocation,
  listMappedTenants,
  getTenantLocationDetail
};
