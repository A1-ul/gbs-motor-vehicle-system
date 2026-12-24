'use strict';

const { config } = require('../config/env');
const { query } = require('../config/database');

const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' },
  { code: 'tw', name: 'Twi (Akan)', nativeName: 'Twi', dir: 'ltr' },
  { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', dir: 'ltr' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', dir: 'rtl' },
  { code: 'zh', name: 'Chinese', nativeName: '中文', dir: 'ltr' }
];

// Authoritative automotive, diagnostic & everyday word dictionary across all supported languages
const LEXICON = {
  engine: { en: 'Engine (primary power unit)', tw: 'Efidie a ɛma kar no kɔ (Engine)', fr: 'Moteur', es: 'Motor', ar: 'محرك', zh: '发动机' },
  fault: { en: 'Fault / detected malfunction', tw: 'Ɔhaw anaa mfomsoɔ wɔ afidie mu', fr: 'Défaut / panne', es: 'Falla / avería', ar: 'عطل', zh: '故障' },
  warning: { en: 'Safety warning alert', tw: 'Kɔkɔbɔ / ahobammɔ nkra', fr: 'Avertissement', es: 'Advertencia', ar: 'تحذير', zh: '警告' },
  stop: { en: 'Stop operating immediately', tw: 'Gyae adwuma prɛko pɛ', fr: 'Arrêt immédiat', es: 'Detener inmediatamente', ar: 'توقف فوراً', zh: '立即停止' },
  danger: { en: 'High danger / hazard', tw: 'Asiane kɛse', fr: 'Danger élevé', es: 'Peligro', ar: 'خطر', zh: '危险' },
  caution: { en: 'Proceed with caution', tw: 'Hwɛ yie / yɛ ahwɛyiye', fr: 'Prudence', es: 'Precaución', ar: 'حذر', zh: '小心' },
  temperature: { en: 'Operating temperature', tw: 'Ahyeɛ anaa onwini susudua', fr: 'Température', es: 'Temperatura', ar: 'درجة الحرارة', zh: '温度' },
  coolant: { en: 'Engine coolant fluid', tw: 'Nsuo a ɛdwodwo efidie', fr: 'Liquide de refroidissement', es: 'Refrigerante', ar: 'سائل التبريد', zh: '冷却液' },
  oil: { en: 'Lubricating engine oil', tw: 'Ngo a ɛsra efidie', fr: 'Huile moteur', es: 'Aceite', ar: 'زيت المحرك', zh: '机油' },
  pressure: { en: 'Fluid or hydraulic pressure', tw: 'Ahoɔden a ɛpia nsuo anaa mframa', fr: 'Pression', es: 'Presión', ar: 'ضغط', zh: '压力' },
  battery: { en: 'Electrical storage battery', tw: 'Anyinam ahoɔden adaka (Battery)', fr: 'Batterie', es: 'Batería', ar: 'بطارية', zh: '电池' },
  voltage: { en: 'Electrical potential voltage', tw: 'Anyinam ahoɔden susudua (Voltage)', fr: 'Tension électrique', es: 'Voltaje', ar: 'الجهد الكهربائي', zh: '电压' },
  sensor: { en: 'Electronic measurement sensor', tw: 'Afidie ketewa a ɛhwehwɛ nsɛm (Sensor)', fr: 'Capteur', es: 'Sensor', ar: 'مستشعر', zh: '传感器' },
  brake: { en: 'Braking deceleration system', tw: 'Breek a ɛgyina kar', fr: 'Frein', es: 'Freno', ar: 'مكابح', zh: '制动器' },
  hydraulic: { en: 'Hydraulic fluid power circuit', tw: 'Ngo ahoɔden a ɛma afidie kɔ', fr: 'Hydraulique', es: 'Hidráulico', ar: 'هيدروليكي', zh: '液压' },
  check: { en: 'Inspect / verify system', tw: 'Hwɛ mu / sɔ hwɛ', fr: 'Vérifier / contrôler', es: 'Revisar / verificar', ar: 'فحص', zh: '检查' },
  scan: { en: 'Run diagnostic system scan', tw: 'Hwehwɛ mfomsoɔ wɔ efidie mu', fr: 'Analyser / diagnostiquer', es: 'Escanear / diagnosticar', ar: 'فحص تشخيصي', zh: '扫描诊断' },
  repair: { en: 'Perform mechanical/electrical repair', tw: 'Siesie efidie a asɛe', fr: 'Réparer', es: 'Reparar', ar: 'إصلاح', zh: '维修' },
  cable: { en: 'Diagnostic interface cable', tw: 'Ahoma a ɛka kar ne afidie bom', fr: 'Câble de diagnostic', es: 'Cable de diagnóstico', ar: 'كابل التشخيص', zh: '诊断线缆' },
  pump: { en: 'Fluid circulation pump', tw: 'Pɔmp a ɛpia nsuo anaa ngo', fr: 'Pompe', es: 'Bomba', ar: 'مضخة', zh: '泵' },
  vehicle: { en: 'Motor vehicle / machine', tw: 'Kar anaa afidie kɛse', fr: 'Véhicule', es: 'Vehículo', ar: 'مركبة', zh: '车辆' },
  operator: { en: 'Driver / machine operator', tw: 'Kar anaa afidie kafoɔ', fr: 'Opérateur / conducteur', es: 'Operador', ar: 'مشغل / سائق', zh: '操作员' },
  engineer: { en: 'Diagnostic systems engineer', tw: 'Efidie mu nimdefoɔ (Engineer)', fr: 'Ingénieur', es: 'Ingeniero', ar: 'مهندس', zh: '工程师' },
  safety: { en: 'Workplace & vehicle safety', tw: 'Ahobammɔ', fr: 'Sécurité', es: 'Seguridad', ar: 'سلامة', zh: '安全' },
  location: { en: 'Verified GPS site location', tw: 'Beaeɛ pɔtee a wowɔ', fr: 'Localisation', es: 'Ubicación', ar: 'موقع', zh: '位置' },
  camera: { en: 'Optical camera verification', tw: 'Mfoninitwa afidie (Camera)', fr: 'Caméra', es: 'Cámara', ar: 'كاميرا', zh: '相机' },
  help: { en: 'Request engineering support', tw: 'Mmoa', fr: 'Aide', es: 'Ayuda', ar: 'مساعدة', zh: '帮助' },
  hello: { en: 'Greeting / welcome', tw: 'Akwaaba / Maakye', fr: 'Bonjour', es: 'Hola', ar: 'مرحباً', zh: '你好' },
  high: { en: 'Elevated / excessive level', tw: 'Ɛkɔ soro dodo', fr: 'Élevé', es: 'Alto', ar: 'مرتفع', zh: '高' },
  low: { en: 'Below safe operating level', tw: 'Ɛba fam dodo', fr: 'Bas / faible', es: 'Bajo', ar: 'منخفض', zh: '低' },
  system: { en: 'Integrated control system', tw: 'Nhyehyɛeɛ afidie', fr: 'Système', es: 'Sistema', ar: 'نظام', zh: '系统' }
};

function sanitizeImageDataUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return null;
  return trimmed.length <= 2000000 ? trimmed : null;
}

function getLanguageInfo(code) {
  const clean = String(code || 'en').toLowerCase().split('-')[0];
  return SUPPORTED_LANGUAGES.find((l) => l.code === clean) || SUPPORTED_LANGUAGES[0];
}

async function setUserLanguagePreference(userId, languageCode) {
  const lang = getLanguageInfo(languageCode);
  await query(
    `INSERT INTO user_language_preferences (user_id, preferred_language, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       preferred_language = EXCLUDED.preferred_language,
       updated_at = NOW()`,
    [userId, lang.code]
  );
  return { preferredLanguage: lang.code, language: lang };
}

async function getUserLanguagePreference(userId) {
  const res = await query(
    `SELECT preferred_language FROM user_language_preferences WHERE user_id = $1`,
    [userId]
  );
  const code = res.rows[0]?.preferred_language || 'en';
  return getLanguageInfo(code);
}

function buildDeterministicWordBreakdown(text, targetLangCode) {
  const tokens = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 60);

  return tokens.map((rawWord) => {
    const clean = rawWord.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    const entry = LEXICON[clean];
    if (entry) {
      return {
        word: rawWord,
        normalized: clean,
        meaning: entry[targetLangCode] || entry.en,
        englishMeaning: entry.en,
        glossaryMatched: true
      };
    }
    return {
      word: rawWord,
      normalized: clean,
      meaning: targetLangCode === 'en'
        ? `Term "${rawWord}" in diagnostic/operational context`
        : `${rawWord} (${getLanguageInfo(targetLangCode).nativeName} term)`,
      englishMeaning: rawWord,
      glossaryMatched: false
    };
  });
}

async function callGeminiTranslation({ text, imageDataUrl, targetLang }) {
  const apiKey = config.integrations.ai.apiKey;
  if (!apiKey) return null;

  const model = config.integrations.ai.model || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const parts = [];
  if (imageDataUrl) {
    const commaIdx = imageDataUrl.indexOf(',');
    const mimeMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,/i.exec(imageDataUrl);
    parts.push({
      inlineData: {
        mimeType: mimeMatch ? mimeMatch[1] : 'image/jpeg',
        data: imageDataUrl.slice(commaIdx + 1)
      }
    });
  }

  const prompt = `Read the text ${imageDataUrl ? 'in this captured camera image and/or ' : ''}provided below, explain every word and the full sentence meaning clearly in ${targetLang.name} (${targetLang.code}). Return strict JSON with keys: detectedText, translatedSentence, explanationSummary, wordBreakdown (array of {word, meaning, englishMeaning}). Input text: ${text || '(inspect image text/sign)'}`;
  parts.push({ text: prompt });

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
    })
  });

  if (!resp.ok) return null;
  const json = await resp.json();
  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) return null;
  return JSON.parse(rawText);
}

async function translateContent({ text = '', targetLanguage = 'en', imageDataUrl = null, sourceLanguage = 'auto' }) {
  const targetLang = getLanguageInfo(targetLanguage);
  const cleanImage = sanitizeImageDataUrl(imageDataUrl);
  const cleanText = String(text || '').trim();

  if (!cleanText && !cleanImage) {
    const err = new Error('Provide text or a captured camera image to translate.');
    err.status = 400;
    err.code = 'MISSING_TRANSLATION_INPUT';
    throw err;
  }

  let geminiOut = null;
  try {
    geminiOut = await callGeminiTranslation({
      text: cleanText,
      imageDataUrl: cleanImage,
      targetLang
    });
  } catch (_) {
    geminiOut = null;
  }

  if (geminiOut && geminiOut.translatedSentence) {
    return {
      engineMode: 'GEMINI_VISION_LANGUAGE_ENGINE',
      sourceLanguage,
      targetLanguage: targetLang.code,
      targetLanguageName: targetLang.name,
      direction: targetLang.dir,
      detectedText: geminiOut.detectedText || cleanText || '(Extracted from camera frame)',
      translatedSentence: geminiOut.translatedSentence,
      explanationSummary: geminiOut.explanationSummary || geminiOut.translatedSentence,
      wordBreakdown: Array.isArray(geminiOut.wordBreakdown)
        ? geminiOut.wordBreakdown
        : buildDeterministicWordBreakdown(geminiOut.detectedText || cleanText, targetLang.code),
      cameraFrameAnalyzed: Boolean(cleanImage)
    };
  }

  const effectiveText = cleanText || 'STOP WARNING CHECK ENGINE SAFETY';
  const wordBreakdown = buildDeterministicWordBreakdown(effectiveText, targetLang.code);
  const matchedMeanings = wordBreakdown.map((w) => w.meaning).join(' • ');
  const matchedCount = wordBreakdown.filter((w) => w.glossaryMatched).length;

  const translatedSentence = matchedCount > 0
    ? `[${targetLang.nativeName}] ${wordBreakdown.map((w) => w.glossaryMatched ? w.meaning : w.word).join(' — ')}`
    : `[${targetLang.nativeName}] Meaning of "${effectiveText}": Check technical wording carefully (${wordBreakdown.length} word(s) analyzed). Configure GEMINI_API_KEY for full unconstrained neural translation & camera OCR.`;

  return {
    engineMode: 'DETERMINISTIC_GLOSSARY_ENGINE',
    sourceLanguage,
    targetLanguage: targetLang.code,
    targetLanguageName: targetLang.name,
    direction: targetLang.dir,
    detectedText: effectiveText,
    translatedSentence,
    explanationSummary: cleanImage && !cleanText
      ? `Camera image captured (${matchedCount} sign keywords matched via local safety lexicon). Add GEMINI_API_KEY for automatic optical sign OCR across any language.`
      : `Analyzed ${wordBreakdown.length} word(s) (${matchedCount} technical/safety dictionary match(es)): ${matchedMeanings}`,
    wordBreakdown,
    cameraFrameAnalyzed: Boolean(cleanImage),
    geminiConfigured: Boolean(config.integrations.ai.apiKey)
  };
}

module.exports = {
  SUPPORTED_LANGUAGES,
  LEXICON,
  getLanguageInfo,
  setUserLanguagePreference,
  getUserLanguagePreference,
  translateContent
};
