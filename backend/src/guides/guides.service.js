'use strict';

const { query } = require('../config/database');
const { recordActivity } = require('../audit/audit.service');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function listPublicOperatingGuides() {
  const res = await query(
    `SELECT rog.id, rog.role_code, r.display_name, r.competence_tier,
            rog.section_order, rog.title, rog.voice_script, rog.visual_steps, rog.presentation_duration_sec
     FROM role_operating_guides rog
     JOIN roles r ON r.code = rog.role_code
     WHERE r.is_hidden = FALSE AND r.code <> 'DEVELOPER'
     ORDER BY r.competence_tier DESC, rog.section_order ASC`
  );
  return res.rows;
}

async function getRoleOperatingGuide(roleCode, requester = null) {
  const normalized = String(roleCode || '').trim().toUpperCase();
  if (normalized === 'DEVELOPER' && (!requester || requester.roleCode !== 'DEVELOPER')) {
    throw httpError(404, 'GUIDE_NOT_FOUND', 'Operating guide not found.');
  }

  const res = await query(
    `SELECT rog.id, rog.role_code, r.display_name, r.competence_tier,
            rog.section_order, rog.title, rog.voice_script, rog.visual_steps, rog.presentation_duration_sec
     FROM role_operating_guides rog
     JOIN roles r ON r.code = rog.role_code
     WHERE rog.role_code = $1
     ORDER BY rog.section_order ASC`,
    [normalized]
  );

  if (res.rows.length === 0) {
    throw httpError(404, 'GUIDE_NOT_FOUND', `No operating guide found for role ${normalized}.`);
  }
  return res.rows;
}

function resolveVoiceSynthesisConfig() {
  const hasExternalTts = Boolean(process.env.ELEVENLABS_API_KEY || process.env.OPENAI_API_KEY);
  return {
    clientWebSpeechSupported: true,
    serverTtsProviderStatus: hasExternalTts ? 'CONFIGURED' : 'UNCONFIGURED',
    deliveryMode: hasExternalTts ? 'SERVER_TTS_AND_BROWSER_SPEECH' : 'BROWSER_WEB_SPEECH_SYNTHESIS_AND_TRANSCRIPT',
    truthfulNotice: hasExternalTts
      ? 'External cloud TTS key configured.'
      : 'External cloud TTS API key unconfigured; voice output executes natively via browser Web Speech Synthesis and full structured transcript.'
  };
}

/**
 * Contextual Role-Adapted AI Voice & Guided Walkthrough Assistant (M43 / REQ-037 / REQ-055).
 * Grounds every answer in real tenant database machine/fault records and adapts depth strictly to role.
 */
async function askAiVoiceAssistant(tenantId, actor, { question, machineId = null, faultId = null, preferredLanguage = 'en' }) {
  const guidesRes = await query(
    `SELECT title, voice_script, visual_steps FROM role_operating_guides WHERE role_code = $1 ORDER BY section_order ASC LIMIT 3`,
    [actor.roleCode]
  );

  let machineContext = null;
  let activeFaults = [];
  if (machineId) {
    const mRes = await query(
      `SELECT rm.id, rm.vin_or_serial, rm.production_year, rm.diagnostic_status, rm.health_score,
              mm.model_name, mm.machine_category, mfr.name AS manufacturer_name, mg.generation_code
       FROM registered_machines rm
       JOIN machine_models mm ON mm.id = rm.model_id
       JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
       JOIN machine_generations mg ON mg.id = rm.generation_id
       WHERE rm.id = $1 AND rm.tenant_id = $2`,
      [machineId, tenantId]
    );
    if (mRes.rows.length === 0) {
      throw httpError(404, 'MACHINE_NOT_FOUND', 'Referenced machine not found in your organization.');
    }
    machineContext = mRes.rows[0];

    const fRes = await query(
      `SELECT id, fault_code, title, severity, status, simple_explanation, technical_explanation, confirmation_status
       FROM detected_faults WHERE tenant_id = $1 AND machine_id = $2 AND status <> 'RESOLVED_VERIFIED'
       ORDER BY detected_at DESC LIMIT 5`,
      [tenantId, machineId]
    );
    activeFaults = fRes.rows;
  }

  let focusedFault = null;
  if (faultId) {
    const fRes = await query(
      `SELECT * FROM detected_faults WHERE id = $1 AND tenant_id = $2`,
      [faultId, tenantId]
    );
    if (fRes.rows.length === 0) {
      throw httpError(404, 'FAULT_NOT_FOUND', 'Referenced fault not found in your organization.');
    }
    focusedFault = fRes.rows[0];
  }

  const qLower = String(question || '').toLowerCase();
  const safetyAdvisories = [
    'All diagnostic, disassembly, calibration, and field-repair methods remain accessible with appropriate PPE, cooling-down, hydraulic depressurization, and voltage-isolation precautions.'
  ];
  const recommendedActions = [];
  let spokenAnswer;

  if (actor.roleCode === 'VEHICLE_OWNER') {
    if (focusedFault) {
      spokenAnswer = `For fault ${focusedFault.fault_code}, ${focusedFault.simple_explanation}. Keep safety first: avoid opening hot coolant caps or high-voltage orange harnesses, inspect fluid levels only when cool, or start a live video session with a certified technician.`;
    } else if (machineContext) {
      spokenAnswer = `Your ${machineContext.manufacturer_name} ${machineContext.model_name} currently reports status ${machineContext.diagnostic_status} with ${activeFaults.length} active fault alerts. Follow plain-language checks or connect to a technician for verified service.`;
    } else {
      spokenAnswer = guidesRes.rows[0]
        ? guidesRes.rows[0].voice_script
        : 'Ask me about any vehicle warning, cable check, cost estimate, or verified repair history.';
    }
    recommendedActions.push('View Simple Fault Summary', 'Request Live Engineering Video Help');
  } else if (actor.roleCode === 'OPERATOR') {
    if (focusedFault && focusedFault.severity === 'CRITICAL') {
      spokenAnswer = `CRITICAL SAFETY ADVISORY for ${focusedFault.fault_code}: ${focusedFault.simple_explanation}. Park safely on level ground, lower hydraulic attachments, and lock isolation switches before inspection. All troubleshooting and diagnostic scan tools remain unlocked for your use with safety advisories.`;
    } else if (qLower.includes('cable') || qLower.includes('connect')) {
      spokenAnswer = 'Open Visual Diagnostic Cable Guide, verify the port pinout photo and chassis location on your cab or engine harness, and connect in READ_ONLY safe mode before launching an automatic scan.';
    } else {
      spokenAnswer = machineContext
        ? `Operator briefing for ${machineContext.model_name} (${machineContext.vin_or_serial}): current status is ${machineContext.diagnostic_status} with ${activeFaults.length} open alert(s). All diagnostic and troubleshooting workflows remain unlocked with pre-operation safety checks.`
        : (guidesRes.rows[0] ? guidesRes.rows[0].voice_script : 'All operator safety checklists and diagnostic tools are ready.');
    }
    recommendedActions.push('Review Safety Advisories', 'Match Diagnostic Cable', 'Run Full-System Scan');
  } else {
    if (focusedFault) {
      spokenAnswer = `Technical guidance for ${focusedFault.fault_code} (${focusedFault.title}, ${focusedFault.confirmation_status}): ${focusedFault.technical_explanation}. Confirm physical/electrical test evidence before part replacement, follow torque-locked step-by-step repair guidance (or direct non-disassembly procedure), and verify post-repair measurements to prevent auto-reopening.`;
    } else if (qLower.includes('cable') || qLower.includes('protocol') || qLower.includes('j1939')) {
      spokenAnswer = 'Match the exact cable SKU in Universal Connection & Visual Cable ID first (e.g. SAE J1939 9/14-pin CAT heavy-duty vs 16-pin OBD-II J1962), confirm voltage limits, and expand OEM protocol packages where licensed.';
    } else if (machineContext) {
      spokenAnswer = `Engineering context for ${machineContext.manufacturer_name} ${machineContext.model_name} (${machineContext.generation_code}): status ${machineContext.diagnostic_status}, health score ${machineContext.health_score ?? 'unassessed'}%, active faults ${activeFaults.length}. Proceed through Auto Full-System Scan, 3D Exploded Component Localization, Root-Cause Evidence confirmation, and Verification Engine checks.`;
    } else {
      spokenAnswer = guidesRes.rows[0]
        ? guidesRes.rows[0].voice_script
        : 'All GBS UIMDES unrestricted diagnostic, 3D anatomy, root-cause, and verification workflows are active.';
    }
    recommendedActions.push('Auto Full-System Scan', '3D Anatomy Localization', 'Repair Verification Engine');
  }

  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M43_AI_VOICE_ASSISTANT',
    activityDescription: `AI Voice Assistant answered query for ${actor.roleCode}`,
    metadata: { preferredLanguage, machineId, faultId, questionLength: String(question || '').length }
  }).catch(() => {});

  return {
    roleCode: actor.roleCode,
    preferredLanguage,
    spokenAnswer,
    bulletSteps: guidesRes.rows[0] ? guidesRes.rows[0].visual_steps : [],
    safetyAdvisories,
    recommendedActions,
    referencedContext: {
      machine: machineContext,
      activeFaultCount: activeFaults.length,
      focusedFault: focusedFault
        ? { id: focusedFault.id, faultCode: focusedFault.fault_code, severity: focusedFault.severity, status: focusedFault.status }
        : null
    },
    voiceSynthesis: resolveVoiceSynthesisConfig()
  };
}

const ROLE_WALKTHROUGH_IMAGES = {
  TENANT_ADMIN: [
    '/assets/images/login-admin.png',
    '/assets/images/dashboard-automotive.png',
    '/assets/images/consultation-live-mesh.png',
    '/assets/images/dashboard-heavy-excavator.png'
  ],
  ENGINEER: [
    '/assets/images/login-engineer.png',
    '/assets/images/dashboard-motherboard-ecu.png',
    '/assets/images/dashboard-heavy-excavator.png',
    '/assets/images/consultation-live-mesh.png'
  ],
  MECHANIC: [
    '/assets/images/login-mechanic.png',
    '/assets/images/cable-obd2-connector.png',
    '/assets/images/dashboard-automotive.png',
    '/assets/images/consultation-live-mesh.png'
  ],
  MANUFACTURER_TECH: [
    '/assets/images/login-manufacturer-tech.png',
    '/assets/images/dashboard-motherboard-ecu.png',
    '/assets/images/dashboard-industrial-motor.png',
    '/assets/images/cable-j1939-heavy.png'
  ],
  OPERATOR: [
    '/assets/images/login-operator.png',
    '/assets/images/dashboard-heavy-excavator.png',
    '/assets/images/cable-j1939-heavy.png',
    '/assets/images/consultation-live-mesh.png'
  ],
  VEHICLE_OWNER: [
    '/assets/images/login-vehicle-owner.png',
    '/assets/images/dashboard-automotive.png',
    '/assets/images/consultation-live-mesh.png',
    '/assets/images/cable-obd2-connector.png'
  ]
};

async function getRoleWalkthroughPresentation(roleCode) {
  const normalized = String(roleCode || '').trim().toUpperCase();
  if (normalized === 'DEVELOPER') {
    throw httpError(404, 'GUIDE_NOT_FOUND', 'Walkthrough presentation not found.');
  }

  const guides = await getRoleOperatingGuide(normalized, null);
  const images = ROLE_WALKTHROUGH_IMAGES[normalized] || ['/assets/images/dashboard-automotive.png'];
  const chapters = [];

  guides.forEach((g) => {
    const steps = Array.isArray(g.visual_steps) ? g.visual_steps : [];
    chapters.push({
      title: g.title,
      shortTitle: g.title.split(':')[0].slice(0, 26),
      narration: g.voice_script,
      keyAction: steps[0] || 'Follow the guided role workflow on your dashboard.',
      imageUrl: images[0],
      durationSec: Math.max(10, Math.round((g.presentation_duration_sec || 60) / Math.max(steps.length + 1, 2)))
    });
    steps.forEach((st, idx) => {
      chapters.push({
        title: `Step ${idx + 1}: ${st}`,
        shortTitle: `Step ${idx + 1}`,
        narration: `${st}. ${g.voice_script}`,
        keyAction: st,
        imageUrl: images[(idx + 1) % images.length],
        durationSec: 10
      });
    });
  });

  const totalDurationSec = chapters.reduce((acc, c) => acc + c.durationSec, 0);
  return {
    roleCode: normalized,
    displayName: guides[0]?.display_name || normalized,
    totalDurationSec,
    chapterCount: chapters.length,
    chapters,
    voiceSynthesis: resolveVoiceSynthesisConfig()
  };
}

module.exports = {
  listPublicOperatingGuides,
  getRoleOperatingGuide,
  getRoleWalkthroughPresentation,
  askAiVoiceAssistant
};
