'use strict';

const { config } = require('../config/env');

/**
 * Gemini Vision & Audio Diagnostic Adapter (REQ-087).
 * - Uses real Google Gemini API when GEMINI_API_KEY is configured.
 * - Truthfully falls back to deterministic preliminary engineering triage when GEMINI_API_KEY
 *   is unset or unreachable — NEVER fabricating a Gemini model response.
 */
async function analyzeMediaWithGemini({
  buffer,
  mimeType,
  analysisType,
  machineContext,
  symptomNotes = '',
  availableTestProtocols = []
}) {
  const apiKey = config.integrations.ai.apiKey;
  const model = config.integrations.ai.model || 'gemini-2.5-flash';

  if (!apiKey) {
    return {
      usedGemini: false,
      aiProvider: 'RULE_BASED_PRELIMINARY_AWAITING_GEMINI',
      aiModel: null,
      disclosure: 'GEMINI_API_KEY is not configured; returning truthful preliminary rule-based triage paired with OEM physical verification tests.'
    };
  }

  const protocolCodes = availableTestProtocols.map((p) => `${p.test_code} (${p.title})`).join('; ');
  const prompt = [
    'You are GBS UIMDES Senior Automotive & Heavy-Equipment Diagnostic Engineer.',
    `Analyze the attached ${analysisType} media for machine: ${machineContext.manufacturerName} ${machineContext.modelName} (${machineContext.productionYear}, ${machineContext.powertrainType}).`,
    `Technician/Owner Symptom Notes: ${symptomNotes || 'None provided.'}`,
    `Available OEM physical test codes: ${protocolCodes}.`,
    'Return ONLY strict JSON matching:',
    '{"findings":[{"title":"...","subsystem":"...","severity":"CRITICAL|HIGH|MEDIUM|LOW","confidence":0.85,"observation":"...","recommendedAction":"..."}],"suggestedTestCodes":["PT-..."],"bypassAndRecoverySteps":[{"step":1,"title":"...","instruction":"...","safetyAdvisory":"..."}]}',
    'Never guess unseen measurements; state clearly what requires physical test confirmation.'
  ].join('\n');

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body = {
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: mimeType || 'image/jpeg',
                data: buffer.toString('base64')
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json'
      }
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return {
        usedGemini: false,
        aiProvider: 'RULE_BASED_PRELIMINARY_AWAITING_GEMINI',
        aiModel: model,
        disclosure: `Gemini API returned HTTP ${resp.status}; falling back truthfully to preliminary engineering triage.`
      };
    }

    const json = await resp.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);
    return {
      usedGemini: true,
      aiProvider: 'GEMINI_API',
      aiModel: model,
      findings: Array.isArray(parsed.findings) ? parsed.findings : [],
      suggestedTestCodes: Array.isArray(parsed.suggestedTestCodes) ? parsed.suggestedTestCodes : [],
      bypassAndRecoverySteps: Array.isArray(parsed.bypassAndRecoverySteps) ? parsed.bypassAndRecoverySteps : [],
      disclosure: null
    };
  } catch (err) {
    return {
      usedGemini: false,
      aiProvider: 'RULE_BASED_PRELIMINARY_AWAITING_GEMINI',
      aiModel: model,
      disclosure: `Gemini API unreachable (${err.message}); returning truthful preliminary engineering triage.`
    };
  }
}

module.exports = {
  analyzeMediaWithGemini
};
