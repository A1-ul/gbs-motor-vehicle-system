'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const http = require('http');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { decryptText } = require('../security/crypto.service');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { hashPassword, verifyPassword, needsRehash, getActivePasswordAlgorithm } = require('../security/password.service');
const {
  decodeDtcHexResponse,
  decodeMode01Pid,
  decodeVoltageResponse,
  decodeVinHexResponse,
  enrichDtcMetadata
} = require('../../../workshop-bridge/obd2-protocol');
const { createBridgeServer } = require('../../../workshop-bridge/gbs-vci-bridge');

describe('Phase 51 (CP-051) — Central Developer Identity & Auth Foundation (CDE Phase 3) + Local Workshop VCI Hardware Bridge', () => {
  let srv;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('CDE Phase 3.1: Argon2id password hashing works with constant-time verify & seamless backward-compatible bcrypt upgrade detection', async () => {
    const algo = getActivePasswordAlgorithm();
    expect(['argon2id', 'scrypt']).toContain(algo);

    const hashed = await hashPassword('GbsEnterprise#2026!');
    expect(hashed.startsWith(`$${algo}$`)).toBe(true);
    expect(await verifyPassword('GbsEnterprise#2026!', hashed)).toBe(true);
    expect(await verifyPassword('WrongPass#999', hashed)).toBe(false);
    expect(needsRehash(hashed)).toBe(false);

    const legacyBcrypt = await bcrypt.hash('LegacyPass#2025', 6);
    expect(await verifyPassword('LegacyPass#2025', legacyBcrypt)).toBe(true);
    expect(needsRehash(legacyBcrypt)).toBe(true);
  });

  test('CDE Phase 3.2: Central Developer Owner identify -> login (HttpOnly rotating cookie) -> refresh rotation -> reuse-attack family revocation -> emergency recovery codes & individual roles', async () => {
    const devEmail = config.developer.email;
    const devPassword = config.developer.initialPassword;

    // 1. Step 1: Identify approved developer account
    const idRes = await request(srv.app)
      .post('/api/v1/central-control/identity/identify')
      .send({ email: devEmail });
    expect(idRes.status).toBe(200);
    expect(idRes.body.roleCode).toBe('DEVELOPER_OWNER');

    // Fetch TOTP secret directly from DB for test MFA verification
    const devRow = await query('SELECT totp_secret_encrypted FROM cde_developer_identities WHERE LOWER(email) = LOWER($1)', [devEmail]);
    const totpCode = generateCurrentTotpCode(decryptText(devRow.rows[0].totp_secret_encrypted));

    // 2. Login -> short-lived 15m JWT + HttpOnly SameSite=Strict refresh cookie
    const loginRes = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({
        email: devEmail,
        password: devPassword,
        totpCode,
        deviceFingerprint: 'cde-phase3-workstation-01',
        deviceLabel: 'Primary Central Control Workstation'
      });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.accessToken).toBeTruthy();
    expect(loginRes.body.accessTokenExpiresInSec).toBe(900);
    const setCookies1 = loginRes.headers['set-cookie'] || [];
    const cookie1 = setCookies1.find((c) => c.startsWith('gbs_cde_refresh='));
    expect(cookie1).toBeTruthy();
    expect(cookie1).toContain('HttpOnly');
    expect(cookie1).toContain('SameSite=Strict');

    const token1 = loginRes.body.accessToken;

    // 3. Profile, 5 roles & truthful Google OIDC status
    const meRes = await request(srv.app)
      .get('/api/v1/central-control/identity/me')
      .set('Authorization', `Bearer ${token1}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.developer.roleCode).toBe('DEVELOPER_OWNER');
    expect(['CONFIGURED', 'UNCONFIGURED']).toContain(meRes.body.googleOidc.status);

    const rolesRes = await request(srv.app)
      .get('/api/v1/central-control/identity/roles')
      .set('Authorization', `Bearer ${token1}`);
    expect(rolesRes.status).toBe(200);
    expect(rolesRes.body.roles.length).toBe(5);

    // 4. Generate 8 hashed one-time emergency recovery codes & verify one-time login
    const recRes = await request(srv.app)
      .post('/api/v1/central-control/identity/recovery-codes')
      .set('Authorization', `Bearer ${token1}`);
    expect(recRes.status).toBe(201);
    expect(recRes.body.codes.length).toBe(8);
    const firstRecoveryCode = recRes.body.codes[0];

    const recLogin = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({
        email: devEmail,
        password: devPassword,
        recoveryCode: firstRecoveryCode,
        deviceFingerprint: 'cde-emergency-workstation'
      });
    expect(recLogin.status).toBe(200);
    expect(recLogin.body.mfaMethod).toBe('EMERGENCY_RECOVERY_CODE');

    // Reusing the same recovery code MUST be rejected
    const recReplay = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({
        email: devEmail,
        password: devPassword,
        recoveryCode: firstRecoveryCode,
        deviceFingerprint: 'cde-emergency-workstation'
      });
    expect(recReplay.status).toBe(401);

    // 5. Rotate HttpOnly Refresh Cookie -> new cookie issued, old cookie replay triggers family revocation!
    const rotRes = await request(srv.app)
      .post('/api/v1/central-control/identity/refresh')
      .set('Cookie', cookie1.split(';')[0]);
    expect(rotRes.status).toBe(200);
    expect(rotRes.body.accessToken).toBeTruthy();
    const cookie2 = (rotRes.headers['set-cookie'] || []).find((c) => c.startsWith('gbs_cde_refresh='));
    expect(cookie2).toBeTruthy();

    // Replay revoked cookie1 -> MUST revoke entire token family (including cookie2!)
    const replayRes = await request(srv.app)
      .post('/api/v1/central-control/identity/refresh')
      .set('Cookie', cookie1.split(';')[0]);
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe('REFRESH_TOKEN_REUSE_REVOKED');

    const cookie2AfterRevoke = await request(srv.app)
      .post('/api/v1/central-control/identity/refresh')
      .set('Cookie', cookie2.split(';')[0]);
    expect(cookie2AfterRevoke.status).toBe(401);

    // 6. Create an individual Security Admin identity (no shared master password!)
    const freshTotp = generateCurrentTotpCode(decryptText(devRow.rows[0].totp_secret_encrypted));
    const reLogin = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: devEmail, password: devPassword, totpCode: freshTotp, deviceFingerprint: 'cde-phase3-workstation-01' });
    const ownerToken = reLogin.body.accessToken;

    const secEmail = `sec-admin-${Date.now()}@gbs-company.internal`;
    const createSec = await request(srv.app)
      .post('/api/v1/central-control/identity/identities')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: secEmail,
        fullName: 'GBS Security Officer',
        roleCode: 'SECURITY_ADMIN',
        password: 'UniqueSecPassword#2026!'
      });
    expect(createSec.status).toBe(201);
    expect(createSec.body.identity.roleCode).toBe('SECURITY_ADMIN');
  });

  test('VCI Bridge 1: Genuine SAE J1979 OBD-II PID, Mode 03/07 DTC, Voltage & VIN hex decoders parse real ECU frames accurately', () => {
    // Mode 01 PID 010C (RPM): 0x1A 0xF8 = 6904 / 4 = 1726 RPM
    const rpm = decodeMode01Pid('010C', '41 0C 1A F8');
    expect(rpm.value).toBe(1726);
    expect(rpm.unit).toBe('RPM');

    // Mode 01 PID 0105 (Coolant Temp): 0x82 (130) - 40 = 90 C
    const ect = decodeMode01Pid('0105', '41 05 82');
    expect(ect.value).toBe(90);
    expect(ect.unit).toBe('°C');

    // Mode 01 PID 010D (Speed): 0x3C = 60 km/h
    expect(decodeMode01Pid('010D', '41 0D 3C').value).toBe(60);

    // Mode 03 Active DTCs: 0x0300 -> P0300, 0x0118 -> P0118, 0xC100 -> U0100, 0x4035 -> C0035
    const dtcs = decodeDtcHexResponse('43 03 00 01 18 C1 00 40 35 00 00', 0x43);
    expect(dtcs).toEqual(expect.arrayContaining(['P0300', 'P0118', 'U0100', 'C0035']));
    expect(enrichDtcMetadata('P0300').subsystemName).toContain('Ignition');
    expect(decodeVoltageResponse('14.2V')).toBe(14.2);

    // Mode 0902 VIN decode: 17-char ASCII "1HGCM82633A004352"
    const vinAscii = Buffer.from('1HGCM82633A004352', 'ascii').toString('hex').toUpperCase();
    expect(decodeVinHexResponse(`490201${vinAscii}`)).toBe('1HGCM82633A004352');
  });

  test('VCI Bridge 2: Local Workshop Bridge server truthfully reports disconnected state & live /devices/vci-bridge/ingest-scan persists real ECU telemetry and faults into PostgreSQL', async () => {
    // 1. Boot local bridge server on ephemeral port -> truthfully disconnected when no cable attached
    const bridgeSrv = createBridgeServer();
    await new Promise((resolve) => bridgeSrv.listen(0, '127.0.0.1', resolve));
    const bridgePort = bridgeSrv.address().port;
    try {
      const statusJson = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${bridgePort}/bridge/status`, (res) => {
          let body = '';
          res.on('data', (c) => { body += c; });
          res.on('end', () => resolve(JSON.parse(body)));
        }).on('error', reject);
      });
      expect(statusJson.success).toBe(true);
      expect(statusJson.connected).toBe(false);

      const scanNoCable = await new Promise((resolve, reject) => {
        const req = http.request(
          { hostname: '127.0.0.1', port: bridgePort, path: '/bridge/scan', method: 'POST' },
          (res) => {
            let body = '';
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
          }
        );
        req.on('error', reject);
        req.end();
      });
      expect(scanNoCable.status).toBe(409);
      expect(scanNoCable.body.error.code).toBe('NO_PHYSICAL_ADAPTER_CONNECTED');
    } finally {
      await new Promise((resolve) => bridgeSrv.close(resolve));
    }

    // 2. End-to-end live ingestion via isolated demo engineer -> persists sensor_readings + auto-full scan faults
    const demoRes = await request(srv.app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    const tenantId = demoRes.body.demoSession.tenantId;
    const engineer = demoRes.body.roleAccounts.find((r) => r.roleCode === 'ENGINEER');
    const machineId = demoRes.body.demoMachines[0].id;

    try {
      const ingestRes = await request(srv.app)
        .post('/api/v1/devices/vci-bridge/ingest-scan')
        .set('Authorization', `Bearer ${engineer.accessToken}`)
        .send({
          machineId,
          transportType: 'WEBSERIAL_USB',
          adapterName: 'USB ELM327 v2.1 (Workshop Bay 1)',
          protocolDetected: 'ISO 15765-4 CAN (11 bit, 500 kbaud)',
          busVoltageV: 14.1,
          vinDetected: '1HGCM82633A004352',
          rawDtcHex: { mode03: '43 03 00 01 18', mode07: '47 01 71' },
          rawPidResponses: { '010C': '41 0C 0B B8', '0105': '41 05 88', '010D': '41 0D 00' }
        });

      expect(ingestRes.status).toBe(201);
      expect(ingestRes.body.vciBridgeSummary.activeDtcsCount).toBe(2);
      expect(ingestRes.body.vciBridgeSummary.pendingDtcsCount).toBe(1);
      expect(ingestRes.body.vciBridgeSummary.liveSensorsPersisted).toBe(3);
      expect(ingestRes.body.persistedSensors.map((s) => s.pid)).toEqual(
        expect.arrayContaining(['010C', '0105', '010D'])
      );
      expect(ingestRes.body.scan?.id).toBeTruthy();

      // Verify frontend WebSerial/WebBluetooth VCI Bridge panel is cleanly wired
      const frontendSrc = path.resolve(__dirname, '../../../frontend/src');
      const vciPanelSrc = fs.readFileSync(path.join(frontendSrc, 'components/WorkshopVciBridgePanel.jsx'), 'utf8');
      const vciSvcSrc = fs.readFileSync(path.join(frontendSrc, 'services/vciHardwareBridge.js'), 'utf8');
      expect(vciPanelSrc).toContain('/devices/vci-bridge/ingest-scan');
      expect(vciSvcSrc).toContain('navigator.serial');
      expect(vciSvcSrc).toContain('navigator.bluetooth');
    } finally {
      await request(srv.app)
        .delete(`/api/v1/demo/sessions/${tenantId}`)
        .set('Authorization', `Bearer ${engineer.accessToken}`);
    }
  });
});
