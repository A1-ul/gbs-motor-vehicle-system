'use strict';

const { query } = require('../config/database');
const repo = require('./ai-voice.repository');

const MODULE_METADATA_CATALOG = Object.freeze({
  overview: { label: 'Home & Staff Access', description: 'Organization KPIs, pending staff approvals, fleet summary, and quick actions.', aliases: ['home', 'overview', 'dashboard', 'staff', 'users', 'approvals'] },
  home: { label: 'Home Overview', description: 'Role overview with live KPIs, active faults, quick actions, and notifications.', aliases: ['home', 'overview', 'dashboard', 'main'] },
  safety: { label: 'Home & Safety Status', description: 'Operator critical stop alerts, fleet readiness, and safety advisories.', aliases: ['home', 'safety', 'alerts', 'warnings', 'status'] },
  summary: { label: 'Home & Vehicle Health', description: 'Plain-language vehicle health summary, active alerts, and service visits.', aliases: ['home', 'summary', 'health', 'overview'] },
  fleet: { label: 'Vehicles & Machines', description: 'Register, search, and manage organization vehicles and heavy equipment.', aliases: ['fleet', 'vehicles', 'machines', 'cars', 'trucks', 'equipment'] },
  fleetHistory: { label: 'Fleet Service History', description: 'Chronological diagnostic, maintenance, and repair records across the fleet.', aliases: ['fleet history', 'service history', 'history', 'past repairs'] },
  diagnostics: { label: 'Diagnostics & Cables', description: 'Visual cable matching, OBD-II/J1939 auto full-system ECU scan, and Local VCI Hardware Bridge.', aliases: ['diagnostics', 'scan', 'ecu', 'dtc', 'faults', 'cables', 'obd', 'vci', 'bridge'] },
  cables: { label: 'Cable Match & Auto Scan', description: 'Match vehicle diagnostic ports and launch automated fault scanning.', aliases: ['cables', 'cable', 'port', 'connector', 'scan', 'obd', 'diagnostics'] },
  protocols: { label: 'OEM Protocols & Signal Bench', description: 'OEM protocol profiles (CAN-FD, UDS, DoIP, J1939, J2534) and motherboard signal intelligence.', aliases: ['protocols', 'oem', 'signal', 'bench', 'j2534', 'can', 'motherboard'] },
  engineering: { label: 'Tests & Knowledge Base', description: 'Guided physical/electrical tests, instrument readings, wiring diagnostics, and OEM coverage matrix.', aliases: ['engineering', 'tests', 'physical tests', 'knowledge', 'wiring', 'coverage'] },
  aiMedia: { label: 'AI Photo & Sound Lab', description: 'Upload vehicle/engine photos or acoustic clips for visual and sound fault analysis.', aliases: ['photo', 'sound', 'audio', 'camera', 'media', 'ai lab', 'image'] },
  anatomy: { label: '3D Vehicle Digital Twin', description: 'Version-controlled 3D exploded machine anatomy, component coordinates, and torque sequences.', aliases: ['3d', 'anatomy', 'twin', 'exploded', 'blueprint', 'torque', 'components'] },
  heavy: { label: 'Heavy-Duty & Hydraulics', description: 'Excavator 15-point checks, hydraulic pressure, wear detection, structural load, and lifespan intelligence.', aliases: ['heavy', 'heavy duty', 'hydraulics', 'excavator', 'bulldozer', 'crane', 'tractor'] },
  firmware: { label: 'Firmware Safety & Verification', description: 'OEM firmware compatibility checks, voltage safety gates, and post-flash verification.', aliases: ['firmware', 'flash', 'software', 'ecu update', 'calibration'] },
  repair: { label: 'Repairs & PDF Reports', description: 'Step-by-step repair guidance, spare parts compatibility, verification checks, and PDF reports.', aliases: ['repair', 'repairs', 'fix', 'parts', 'spare parts', 'verification', 'guide'] },
  reports: { label: 'Service History & PDF Reports', description: 'Download certified PDF engineering reports and inspect verified service visits.', aliases: ['reports', 'report', 'pdf', 'service history', 'download'] },
  migration: { label: 'Data Import & Migration', description: 'Enterprise institutional data migration with profiling, field/role mapping, backup gate, reconciliation, and official PDF certification.', aliases: ['migration', 'import', 'excel', 'csv', 'upload data', 'data migration'] },
  billing: { label: 'Subscription & Payments', description: 'Multi-gateway payments (MoMo, Card, Bank), subscription countdown, invoices, and tenant audit trail.', aliases: ['billing', 'subscription', 'invoices', 'payments', 'payment hub', 'momo', 'audit', 'renewal', 'fees'] },
  payments: { label: 'Service Payments & Receipts', description: 'Pay workshop invoices securely via MoMo, Card, or Bank Transfer and download official PDF receipts.', aliases: ['payments', 'payment hub', 'momo', 'pay invoice', 'receipts'] },
  attendance: { label: 'Attendance & Clock-In', description: 'Geofenced live-camera staff clock-in/out, multi-branch site management, exceptions, and security monitor.', aliases: ['attendance', 'clock in', 'clock out', 'check in', 'geofence', 'staff attendance'] },
  cctv: { label: 'Workshop CCTV', description: 'Live workshop surveillance feeds and footage retention controls.', aliases: ['cctv', 'surveillance', 'cameras', 'workshop cameras'] },
  brandingIds: { label: 'Branding & Staff IDs', description: 'Organization name/logo branding and printable Staff Digital ID cards.', aliases: ['branding', 'logo', 'staff id', 'id card', 'digital id'] },
  support: { label: 'Developer Support', description: 'Direct secure messaging and voice/video support calls with GBS Platform Support.', aliases: ['developer support', 'platform support', 'support channel', 'contact gbs'] },
  consultation: { label: 'Live Video Consultations', description: 'HD video and voice consultation rooms with certified engineers and OEM specialists.', aliases: ['consultation', 'video', 'call', 'support', 'help', 'engineer help'] }
});

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function listRegisteredAiSystems(actor) {
  const connectors = await repo.listSystemConnectors({ activeOnly: true });
  const roleCode = String(actor?.roleCode || '').toUpperCase();

  return connectors.map((c) => {
    const roleMap = c.role_route_map || {};
    const roleEntry = roleMap[roleCode] || null;
    return {
      systemId: c.system_id,
      systemName: c.system_name,
      productCategory: c.product_category,
      description: c.description,
      integrationMode: c.integration_mode,
      adapterStatus: c.adapter_status,
      healthStatus: c.health_status,
      apiVersion: c.api_version,
      versionTag: c.version_tag,
      supportedOperations: c.supported_operations || [],
      authorizedForCurrentRole: Boolean(roleEntry || c.adapter_status !== 'LIVE_CONNECTED'),
      authorizedHomeRoute: roleEntry ? roleEntry.home : null,
      authorizedModulesCount: roleEntry ? (roleEntry.modules || []).length : 0
    };
  });
}

/**
 * Returns the exact authorized dashboard & tab/module routes + voice trigger aliases
 * for the authenticated user's role. Strictly excludes unauthorized modules & Developer Portal.
 */
async function getAuthorizedNavigationMapForUser(actor, systemId = 'gbs-motor-vehicle-system') {
  const connector = await repo.findSystemConnectorById(systemId);
  if (!connector) {
    throw httpError(404, 'AI_SYSTEM_NOT_FOUND', `GBS system ${systemId} is not registered in the AI registry.`);
  }

  const roleCode = String(actor?.roleCode || '').toUpperCase();
  const roleEntry = (connector.role_route_map || {})[roleCode] || null;

  if (!roleEntry) {
    return {
      systemId: connector.system_id,
      systemName: connector.system_name,
      roleCode,
      adapterStatus: connector.adapter_status,
      homeRoute: null,
      modules: []
    };
  }

  const ROLE_EXTRA_MODULES = {
    TENANT_ADMIN: ['heavy', 'attendance', 'cctv', 'brandingIds', 'support'],
    ENGINEER: ['attendance'],
    MECHANIC: ['heavy', 'attendance'],
    MANUFACTURER_TECH: ['attendance'],
    OPERATOR: ['attendance'],
    VEHICLE_OWNER: ['payments']
  };
  const baseModules = Array.isArray(roleEntry.modules) ? [...roleEntry.modules] : [];
  for (const extra of (ROLE_EXTRA_MODULES[roleCode] || [])) {
    if (!baseModules.includes(extra)) baseModules.push(extra);
  }

  const homeTabId = baseModules[0] || 'home';
  const modules = baseModules.map((modId) => {
    const meta = MODULE_METADATA_CATALOG[modId] || {
      label: modId,
      description: `${modId} module`,
      aliases: [modId.toLowerCase()]
    };
    const route = modId === homeTabId ? roleEntry.home : `${roleEntry.home}/${modId}`;
    return {
      moduleId: modId,
      isHome: modId === homeTabId,
      route,
      label: meta.label,
      description: meta.description,
      aliases: meta.aliases
    };
  });

  // Also include authorized shared detail pages for this role (never developer routes)
  const sharedPages = [
    { moduleId: 'notifications', isHome: false, route: '/dashboard/notifications', label: 'Notifications Center', description: 'View and mark organization notifications as read.', aliases: ['notifications', 'alerts', 'inbox', 'messages'] },
    { moduleId: 'guides', isHome: false, route: '/dashboard/guides', label: 'Operating Guides', description: 'Role walkthroughs and step-by-step operating manuals.', aliases: ['guides', 'manual', 'walkthrough', 'tutorial'] }
  ];
  if (roleCode === 'TENANT_ADMIN') {
    sharedPages.push(
      { moduleId: 'subscription', isHome: false, route: '/dashboard/subscription', label: 'Subscription & Renewal', description: 'Full organization subscription countdown, invoices, and renewals.', aliases: ['subscription page', 'renew', 'renewal', 'plan'] },
      { moduleId: 'audit', isHome: false, route: '/dashboard/audit', label: 'Organization Audit Trail', description: 'Full immutable organization activity and security log.', aliases: ['audit trail', 'audit log', 'activity log'] }
    );
  }

  return {
    systemId: connector.system_id,
    systemName: connector.system_name,
    roleCode,
    adapterStatus: connector.adapter_status,
    homeRoute: roleEntry.home,
    homeTabId,
    modules: [...modules, ...sharedPages]
  };
}

/**
 * Probes genuine live connector health. Never fabricates green for unmounted external repositories.
 */
async function probeConnectorHealth(systemId) {
  const connector = await repo.findSystemConnectorById(systemId);
  if (!connector) {
    throw httpError(404, 'AI_SYSTEM_NOT_FOUND', `GBS system ${systemId} is not registered.`);
  }

  if (connector.integration_mode === 'NATIVE_LOCAL' && connector.system_id === 'gbs-motor-vehicle-system') {
    const started = Date.now();
    await query('SELECT 1 AS ok');
    const latencyMs = Date.now() - started;
    await query(
      `UPDATE gbs_ai_system_connectors
       SET health_status = 'HEALTHY', adapter_status = 'LIVE_CONNECTED', updated_at = NOW()
       WHERE id = $1`,
      [connector.id]
    );
    return {
      systemId: connector.system_id,
      systemName: connector.system_name,
      integrationMode: connector.integration_mode,
      adapterStatus: 'LIVE_CONNECTED',
      healthStatus: 'HEALTHY',
      databaseReachable: true,
      latencyMs,
      checkedAt: new Date().toISOString()
    };
  }

  return {
    systemId: connector.system_id,
    systemName: connector.system_name,
    integrationMode: connector.integration_mode,
    adapterStatus: connector.adapter_status,
    healthStatus: 'EXTERNAL_CONNECTOR_NOT_MOUNTED',
    databaseReachable: false,
    truthfulNotice: `${connector.system_name} runs in an external repository/service. Mount the standardized GBS AI Connector endpoint before enabling live voice operations.`,
    checkedAt: new Date().toISOString()
  };
}

/**
 * Registers a future GBS system into the Universal AI System Registry without modifying AI engine code.
 * Always starts truthfully in REGISTERED_EXTERNAL_CONNECTOR_READY (zero automatic live trust).
 */
async function registerFutureAiSystemConnector(centralDevActor, payload) {
  const systemId = String(payload.systemId || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,78}$/.test(systemId)) {
    throw httpError(400, 'INVALID_SYSTEM_ID', 'systemId must be 3-80 lowercase alphanumeric characters with hyphens.');
  }
  const existing = await repo.findSystemConnectorById(systemId);
  if (existing) {
    throw httpError(409, 'AI_CONNECTOR_ALREADY_EXISTS', `AI connector for ${systemId} is already registered.`);
  }

  const ins = await query(
    `INSERT INTO gbs_ai_system_connectors
      (system_id, system_name, product_category, description, integration_mode, adapter_status,
       api_base_path, api_version, supported_modules, supported_operations, role_route_map, health_status, version_tag)
     VALUES ($1,$2,$3,$4,'EXTERNAL_API','REGISTERED_EXTERNAL_CONNECTOR_READY',$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,'UNVERIFIED',$10)
     RETURNING *`,
    [
      systemId,
      payload.systemName,
      String(payload.productCategory || 'CUSTOM').toUpperCase(),
      payload.description || `${payload.systemName} external GBS AI connector.`,
      payload.apiBasePath || '/api/v1/ai-connector',
      payload.apiVersion || 'v1',
      JSON.stringify(payload.supportedModules || []),
      JSON.stringify(payload.supportedOperations || ['get_dashboard_summary', 'navigate_to_module']),
      JSON.stringify(payload.roleRouteMap || {}),
      payload.versionTag || '1.0.0'
    ]
  );

  await repo.recordVoiceAuditEvent({
    activeSystemId: systemId,
    roleCode: centralDevActor?.roleCode || 'DEVELOPER_OWNER',
    eventType: 'AI_CONNECTOR_REGISTERED',
    authorizationDecision: 'ALLOWED',
    executionStatus: 'SUCCESS',
    transactionRef: systemId,
    metadata: { registeredBy: centralDevActor?.email || null }
  });

  return { connector: ins.rows[0] };
}

module.exports = {
  MODULE_METADATA_CATALOG,
  listRegisteredAiSystems,
  getAuthorizedNavigationMapForUser,
  probeConnectorHealth,
  registerFutureAiSystemConnector
};
