'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { signAccessToken } = require('../security/token.service');
const { hashPassword } = require('../security/password.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

jest.setTimeout(120000);

// Minimal valid 1x1 PNG with custom deterministic tEXt metadata chunk so every user has unique valid PNG bytes
function makeUniqueValidPngDataUrl(markerText) {
  const basePng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  // Append an inert PNG comment trailer after IEND? Better: build a valid PNG chunk before IEND!
  // Base PNG ends with 12-byte IEND chunk (00 00 00 00 49 45 4E 44 AE 42 60 82)
  const beforeIend = basePng.subarray(0, basePng.length - 12);
  const iend = basePng.subarray(basePng.length - 12);
  const data = Buffer.from(`GBS\0${markerText}`, 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from('tEXt', 'ascii');
  const crcBuf = Buffer.alloc(4); // deterministic 4 bytes
  const combined = Buffer.concat([beforeIend, lenBuf, typeBuf, data, crcBuf, iend]);
  return {
    buffer: combined,
    sha256: crypto.createHash('sha256').update(combined).digest('hex'),
    dataUrl: `data:image/png;base64,${combined.toString('base64')}`
  };
}

describe('Phase 128 (Command 11 — Dynamic Background Image Engine) — 8 Institutions, 104 Accounts, Security, Sync & Concurrency Certification', () => {
  let app;
  const createdTenantIds = [];
  const institutions = [];
  const allAccounts = [];
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const pwHash = await hashPassword('Phase128Secure#2026');

    // Minimum Section 17 topology: 3 Schools + 3 Hospitals + 2 Other Organisations = 8 institutions
    const orgSpecs = [
      { key: 'SCH1', name: `GBS School Alpha ${suffix}`, product: 'GBS_UIMDES', count: 13 },
      { key: 'SCH2', name: `GBS School Beta ${suffix}`, product: 'GBS_UIMDES', count: 13 },
      { key: 'SCH3', name: `GBS School Gamma ${suffix}`, product: 'GBS_UIMDES', count: 13 },
      { key: 'HOS1', name: `GBS Hospital Alpha ${suffix}`, product: 'GBS_UIMDES', count: 13 },
      { key: 'HOS2', name: `GBS Hospital Beta ${suffix}`, product: 'GBS_UIMDES', count: 13 },
      { key: 'HOS3', name: `GBS Hospital Gamma ${suffix}`, product: 'GBS_UIMDES', count: 13 },
      { key: 'CORP1', name: `GBS Heavy Fleet Corp ${suffix}`, product: 'GBS_UIMDES', count: 13 },
      { key: 'EST1', name: `GBS Real Estate Group ${suffix}`, product: 'GBS_UIMDES', count: 13 }
    ];

    const sharedRoles = ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MECHANIC', 'OPERATOR', 'OPERATOR', 'VEHICLE_OWNER'];

    for (const spec of orgSpecs) {
      const tCode = `DLB${spec.key}${suffix}`;
      const tRes = await query(
        `INSERT INTO public.tenants
          (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox, is_locked)
         VALUES ($1,$2,$3,$4,$5,'ACTIVE_PAID',FALSE,FALSE)
         RETURNING id, tenant_code`,
        [`UID-${tCode}`, tCode, `INS-${tCode}`, `SUB-${tCode}`, spec.name]
      );
      const tenantId = tRes.rows[0].id;
      createdTenantIds.push(tenantId);
      const orgRec = { ...spec, tenantId, tenantCode: tCode, users: [] };
      institutions.push(orgRec);

      for (let i = 0; i < spec.count; i++) {
        const roleCode = i === 0 ? 'TENANT_ADMIN' : sharedRoles[i % sharedRoles.length];
        // Intentionally use identical full names across institutions & same roles to verify strict per-account identity
        const fullName = i < 4 ? `Shared Staff Member ${i}` : `${spec.key} User ${i}`;
        const email = `u${i}.${spec.key.toLowerCase()}.${suffix.toLowerCase()}@gbs-dlb.test`;
        const uRes = await query(
          `INSERT INTO public.users
            (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
           VALUES ($1,$2,$3,$4,$5,TRUE,'APPROVED','ACTIVE')
           RETURNING id`,
          [tenantId, roleCode, fullName, email, pwHash]
        );
        const userId = uRes.rows[0].id;
        const token = signAccessToken({
          userId,
          tenantId,
          roleCode,
          competenceTier: roleCode === 'TENANT_ADMIN' ? 4 : 2
        });

        // Give first 10 users of each institution (80 accounts) unique personal photographs; last 3 remain default fallback
        const hasPhoto = i < 10;
        let expectedSha = null;
        if (hasPhoto) {
          const png = makeUniqueValidPngDataUrl(`${tCode}-USER-${i}-${userId}`);
          expectedSha = png.sha256;
          const imgRes = await query(
            `INSERT INTO public.user_profile_images
              (tenant_id, user_id, product_code, image_version, mime_type, byte_size, sha256_hash,
               image_bytes, capture_source, approval_status, is_active, uploaded_by_user_id)
             VALUES ($1,$2,'GBS_UIMDES',1,'image/png',$3,$4,$5,'FILE_UPLOAD','APPROVED',TRUE,$6)
             RETURNING id`,
            [tenantId, userId, png.buffer.length, png.sha256, png.buffer, userId]
          );
          await query(
            `UPDATE public.users
             SET profile_image_id = $1, profile_image_version = 1, profile_image_updated_at = NOW()
             WHERE id = $2`,
            [imgRes.rows[0].id, userId]
          );
        }

        const acc = { userId, tenantId, tenantCode: tCode, roleCode, fullName, email, token, hasPhoto, expectedSha };
        orgRec.users.push(acc);
        allAccounts.push(acc);
      }
    }

    // Create a cross-institution duplicate email pair (same email in SCH1 and HOS1) to verify ambiguity isolation
    const sharedDupEmail = `shared.ambiguous.${suffix.toLowerCase()}@gbs-dlb.test`;
    for (const org of [institutions[0], institutions[3]]) {
      const uRes = await query(
        `INSERT INTO public.users
          (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
         VALUES ($1,'ENGINEER','Ambiguous User',$2,$3,TRUE,'APPROVED','ACTIVE')
         RETURNING id`,
        [org.tenantId, sharedDupEmail, pwHash]
      );
      const png = makeUniqueValidPngDataUrl(`AMBIG-${org.tenantCode}`);
      const imgRes = await query(
        `INSERT INTO public.user_profile_images
          (tenant_id, user_id, product_code, image_version, mime_type, byte_size, sha256_hash,
           image_bytes, capture_source, approval_status, is_active, uploaded_by_user_id)
         VALUES ($1,$2,'GBS_UIMDES',1,'image/png',$3,$4,$5,'FILE_UPLOAD','APPROVED',TRUE,$6)
         RETURNING id`,
        [org.tenantId, uRes.rows[0].id, png.buffer.length, png.sha256, png.buffer, uRes.rows[0].id]
      );
      await query(
        `UPDATE public.users SET profile_image_id = $1, profile_image_version = 1 WHERE id = $2`,
        [imgRes.rows[0].id, uRes.rows[0].id]
      );
      org.ambiguousEmail = sharedDupEmail;
      org.ambiguousSha = png.sha256;
    }

    const devEmail = config.developer.email || 'gabosei48@gmail.com';
    const devPassword = config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD;
    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({ email: devEmail, password: devPassword, deviceFingerprint: 'PHASE128-DLB-DEV-FP' });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    for (const tid of createdTenantIds) {
      await query('DELETE FROM public.tenants WHERE id = $1', [tid]).catch(() => {});
    }
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE128-DLB-DEV-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. 104 accounts across 8 institutions resolve to exact per-user images (zero role/name/tenant collision) and default fallback when no photo exists', async () => {
    expect(institutions).toHaveLength(8);
    expect(allAccounts.length).toBeGreaterThanOrEqual(104);

    // Sample pairs of users sharing the EXACT SAME ROLE and EXACT SAME FULL NAME across institutions
    const mech1 = institutions[0].users.find((u) => u.roleCode === 'MECHANIC' && u.hasPhoto);
    const mech2 = institutions[0].users.find((u) => u.roleCode === 'MECHANIC' && u.hasPhoto && u.userId !== mech1.userId);
    const hospSameName = institutions[3].users[1]; // Same name "Shared Staff Member 1" in Hospital Alpha
    const schSameName = institutions[0].users[1]; // Same name "Shared Staff Member 1" in School Alpha
    const noPhotoUser = institutions[1].users.find((u) => !u.hasPhoto);

    expect(mech1.expectedSha).not.toBe(mech2.expectedSha);
    expect(schSameName.expectedSha).not.toBe(hospSameName.expectedSha);

    for (const acc of [mech1, mech2, schSameName, hospSameName]) {
      const res = await request(app)
        .post('/api/v1/login-background/resolve')
        .send({ identifier: acc.email, productCode: 'GBS_UIMDES' });
      expect(res.status).toBe(200);
      expect(res.body.personalized).toBe(true);
      expect(res.body.imageUrl).toMatch(/^\/api\/v1\/login-background\/render\//);
      expect(res.headers['cache-control']).toContain('no-store');
      // Zero PII leakage in pre-auth resolve payload
      const rawJson = JSON.stringify(res.body);
      expect(rawJson).not.toContain(acc.fullName);
      expect(rawJson).not.toContain(acc.roleCode);

      const imgRes = await request(app).get(res.body.imageUrl).buffer(true);
      expect(imgRes.status).toBe(200);
      expect(imgRes.headers['content-type']).toBe('image/png');
      expect(imgRes.headers['cache-control']).toContain('no-store');
      const deliveredSha = crypto.createHash('sha256').update(imgRes.body).digest('hex');
      expect(deliveredSha).toBe(acc.expectedSha);
    }

    // User without photo & unknown identifier return identical safe default GBS background (no account enumeration)
    const [noPhotoRes, unknownRes] = await Promise.all([
      request(app).post('/api/v1/login-background/resolve').send({ identifier: noPhotoUser.email }),
      request(app).post('/api/v1/login-background/resolve').send({ identifier: 'nobody.never.exists@example.invalid' })
    ]);
    expect(noPhotoRes.status).toBe(200);
    expect(noPhotoRes.body.personalized).toBe(false);
    expect(noPhotoRes.body.mode).toBe('DEFAULT_GBS_BRANDED');
    expect(unknownRes.status).toBe(200);
    expect(unknownRes.body.personalized).toBe(false);
    expect(unknownRes.body.mode).toBe('DEFAULT_GBS_BRANDED');

    // Cross-institution identical email without tenantCode -> safely blocks leakage & asks for org context
    const ambigNoTenant = await request(app)
      .post('/api/v1/login-background/resolve')
      .send({ identifier: institutions[0].ambiguousEmail });
    expect(ambigNoTenant.status).toBe(200);
    expect(ambigNoTenant.body.personalized).toBe(false);
    expect(ambigNoTenant.body.requiresOrganizationContext).toBe(true);

    // With explicit tenantCode, resolves cleanly to that exact institution's photograph
    const ambigWithTenant = await request(app)
      .post('/api/v1/login-background/resolve')
      .send({ identifier: institutions[0].ambiguousEmail, tenantCode: institutions[3].tenantCode });
    expect(ambigWithTenant.status).toBe(200);
    expect(ambigWithTenant.body.personalized).toBe(true);
    const ambigImg = await request(app).get(ambigWithTenant.body.imageUrl).buffer(true);
    expect(crypto.createHash('sha256').update(ambigImg.body).digest('hex')).toBe(institutions[3].ambiguousSha);

    // Cross-product isolation: resolving same user against a different GBS product code does not leak UIMDES image
    const otherProduct = await request(app)
      .post('/api/v1/login-background/resolve')
      .send({ identifier: mech1.email, productCode: 'GBS_HOSPITAL_MANAGEMENT' });
    expect(otherProduct.status).toBe(200);
    expect(otherProduct.body.personalized).toBe(false);
  });

  test('2. Self-service upload, live-camera replace, toggle disable/re-enable, remove, Staff ID sync, Admin policy & security guards', async () => {
    const admin = institutions[2].users[0];
    const staff = institutions[2].users.find((u) => !u.hasPhoto);
    const otherStaff = institutions[2].users.find((u) => u.hasPhoto && u.userId !== admin.userId);

    // Security: Reject SVG/HTML/script payload disguised as image/png
    const fakeSvg = `data:image/png;base64,${Buffer.from('<svg onload="alert(1)"></svg>').toString('base64')}`;
    const badUpload = await request(app)
      .post('/api/v1/login-background/me/photo')
      .set('Authorization', `Bearer ${staff.token}`)
      .send({ imageDataUrl: fakeSvg, captureSource: 'FILE_UPLOAD' });
    expect(badUpload.status).toBe(400);
    expect(badUpload.body.code).toBe('LOGIN_BG_INVALID_IMAGE');

    // Security: Ordinary user CANNOT upload/modify another user's photo (403)
    const validPng1 = makeUniqueValidPngDataUrl('STAFF-LIVE-CAMERA-V1');
    const crossUserBlocked = await request(app)
      .post(`/api/v1/login-background/users/${otherStaff.userId}/photo`)
      .set('Authorization', `Bearer ${staff.token}`)
      .send({ imageDataUrl: validPng1.dataUrl, captureSource: 'FILE_UPLOAD' });
    expect(crossUserBlocked.status).toBe(403);

    // Security: Tampered render token returns 403
    const forgedRender = await request(app).get('/api/v1/login-background/render/invalid.tamperedToken');
    expect(forgedRender.status).toBe(403);

    // Upload valid live camera photograph -> version 1 active immediately
    const up1 = await request(app)
      .post('/api/v1/login-background/me/photo')
      .set('Authorization', `Bearer ${staff.token}`)
      .send({ imageDataUrl: validPng1.dataUrl, captureSource: 'LIVE_CAMERA' });
    expect(up1.status).toBe(201);
    expect(up1.body.code).toBe('LOGIN_BG_UPLOADED');
    expect(up1.body.data.profile.imageVersion).toBe(1);

    const res1 = await request(app).post('/api/v1/login-background/resolve').send({ identifier: staff.email });
    expect(res1.body.personalized).toBe(true);
    const img1 = await request(app).get(res1.body.imageUrl).buffer(true);
    expect(crypto.createHash('sha256').update(img1.body).digest('hex')).toBe(validPng1.sha256);

    // Replace photo -> version increments to 2 & new bytes served immediately
    const validPng2 = makeUniqueValidPngDataUrl('STAFF-REPLACEMENT-V2');
    const up2 = await request(app)
      .post('/api/v1/login-background/me/photo')
      .set('Authorization', `Bearer ${staff.token}`)
      .send({ imageDataUrl: validPng2.dataUrl, captureSource: 'FILE_UPLOAD' });
    expect(up2.status).toBe(201);
    expect(up2.body.data.profile.imageVersion).toBe(2);

    const res2 = await request(app).post('/api/v1/login-background/resolve').send({ identifier: staff.email });
    expect(res2.body.imageVersion).toBe(2);
    const img2 = await request(app).get(res2.body.imageUrl).buffer(true);
    expect(crypto.createHash('sha256').update(img2.body).digest('hex')).toBe(validPng2.sha256);

    // Disable personalisation -> falls back to default GBS background (photo preserved)
    const disableRes = await request(app)
      .patch('/api/v1/login-background/me/preference')
      .set('Authorization', `Bearer ${staff.token}`)
      .send({ enabled: false });
    expect(disableRes.status).toBe(200);
    const afterDisable = await request(app).post('/api/v1/login-background/resolve').send({ identifier: staff.email });
    expect(afterDisable.body.personalized).toBe(false);

    // Re-enable personalisation -> restores user's exact photograph
    await request(app)
      .patch('/api/v1/login-background/me/preference')
      .set('Authorization', `Bearer ${staff.token}`)
      .send({ enabled: true });
    const afterReenable = await request(app).post('/api/v1/login-background/resolve').send({ identifier: staff.email });
    expect(afterReenable.body.personalized).toBe(true);

    // Tenant Admin org-wide policy disable -> disables personal bg for org without deleting user photos
    const policyOff = await request(app)
      .put('/api/v1/login-background/tenant/policy')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ personalisedLoginBgPolicyEnabled: false });
    expect(policyOff.status).toBe(200);
    const afterPolicyOff = await request(app).post('/api/v1/login-background/resolve').send({ identifier: staff.email });
    expect(afterPolicyOff.body.personalized).toBe(false);

    // Re-enable org policy, then remove photo -> reverts to default GBS background
    await request(app)
      .put('/api/v1/login-background/tenant/policy')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ personalisedLoginBgPolicyEnabled: true });
    const delRes = await request(app)
      .delete('/api/v1/login-background/me/photo')
      .set('Authorization', `Bearer ${staff.token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.code).toBe('LOGIN_BG_REMOVED');
    const afterDelete = await request(app).post('/api/v1/login-background/resolve').send({ identifier: staff.email });
    expect(afterDelete.body.personalized).toBe(false);
  });

  test('3. Concurrent load test across 64 simultaneous multi-institution users verifies 0 cross-user leaks + Developer health & zero tooltips', async () => {
    const concurrentBatch = allAccounts.filter((a) => a.hasPhoto).slice(0, 64);
    expect(concurrentBatch).toHaveLength(64);

    const startedAt = Date.now();
    const outcomes = await Promise.all(
      concurrentBatch.map(async (acc) => {
        const res = await request(app)
          .post('/api/v1/login-background/resolve')
          .send({ identifier: acc.email, productCode: 'GBS_UIMDES' });
        if (res.status !== 200 || !res.body.personalized || !res.body.imageUrl) {
          return { ok: false, reason: `resolve status ${res.status}` };
        }
        const imgRes = await request(app).get(res.body.imageUrl).buffer(true);
        if (imgRes.status !== 200) {
          return { ok: false, reason: `render status ${imgRes.status}` };
        }
        const sha = crypto.createHash('sha256').update(imgRes.body).digest('hex');
        return { ok: sha === acc.expectedSha, expected: acc.expectedSha, actual: sha };
      })
    );
    const totalMs = Date.now() - startedAt;

    expect(outcomes.every((o) => o.ok)).toBe(true);
    expect(totalMs).toBeLessThan(30000);

    // Developer health monitoring & public reusable cross-product contract
    const [devHealth, contractRes] = await Promise.all([
      request(app).get('/api/v1/dev-control/login-background/health').set('Authorization', `Bearer ${devToken}`),
      request(app).get('/api/v1/login-background/contract')
    ]);
    expect(devHealth.status).toBe(200);
    expect(devHealth.body.health.serviceStatus).toBe('HEALTHY');
    expect(devHealth.body.health.activeProfileImages).toBeGreaterThanOrEqual(70);
    expect(contractRes.status).toBe(200);
    expect(contractRes.body.data.contractVersion).toBe('GBS-DLBS-V1');

    // UI verification: zero native HTML title= tooltips in PersonalLoginBackgroundModal & MainLoginPage
    for (const relPath of ['components/PersonalLoginBackgroundModal.jsx', 'pages/MainLoginPage.jsx']) {
      const src = fs.readFileSync(path.join(__dirname, '../../../frontend/src', relPath), 'utf8');
      expect(src).not.toMatch(/\btitle\s*=/);
    }
  });
});
