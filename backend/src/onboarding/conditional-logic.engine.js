'use strict';

const SUPPORTED_FIELD_TYPES = [
  'text',
  'long_text',
  'email',
  'phone',
  'date',
  'dropdown',
  'multi_select',
  'radio',
  'checkbox',
  'number',
  'country',
  'location',
  'file_upload',
  'url',
  'repeatable_group'
];

function isEmptyValue(val) {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') return val.trim().length === 0;
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

function evaluateRuleCondition(rule, responseMap) {
  const actual = responseMap[rule.source_field_key ?? rule.sourceFieldKey];
  const expected = rule.expected_value ?? rule.expectedValue;
  const op = String(rule.operator || '').toUpperCase();

  switch (op) {
    case 'EQUALS':
      return actual === expected || String(actual ?? '') === String(expected ?? '');
    case 'NOT_EQUALS':
      return actual !== expected && String(actual ?? '') !== String(expected ?? '');
    case 'IN':
      return Array.isArray(expected) ? expected.includes(actual) : false;
    case 'CONTAINS':
      if (Array.isArray(actual)) return actual.includes(expected);
      return String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'GT':
      return Number(actual) > Number(expected);
    case 'GTE':
      return Number(actual) >= Number(expected);
    case 'IS_TRUE':
      return actual === true || actual === 'true' || actual === 1;
    case 'IS_NOT_EMPTY':
      return !isEmptyValue(actual);
    default:
      return false;
  }
}

function validateSingleField(field, value, effectiveRequired) {
  const fieldType = field.field_type || field.fieldType;
  const label = field.label || field.field_key || field.fieldKey;
  const rules = field.validation_rules || field.validationRules || {};
  const options = Array.isArray(field.options) ? field.options : [];
  const subFields = Array.isArray(field.sub_fields || field.subFields) ? (field.sub_fields || field.subFields) : [];

  if (effectiveRequired) {
    if (fieldType === 'checkbox') {
      if (value !== true) {
        return `${label} must be confirmed.`;
      }
    } else if (isEmptyValue(value)) {
      return `${label} is required.`;
    }
  }

  if (isEmptyValue(value)) {
    return null;
  }

  switch (fieldType) {
    case 'email': {
      const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRe.test(String(value).trim())) {
        return `${label} must be a valid email address.`;
      }
      break;
    }
    case 'phone': {
      if (!/^[+\d][\d\s\-()]{5,28}$/.test(String(value).trim())) {
        return `${label} must be a valid phone number.`;
      }
      break;
    }
    case 'url': {
      try {
        const parsed = new URL(String(value).trim());
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          return `${label} must use http:// or https://.`;
        }
      } catch (_) {
        return `${label} must be a valid URL.`;
      }
      break;
    }
    case 'number': {
      const num = Number(value);
      if (!Number.isFinite(num)) {
        return `${label} must be a valid number.`;
      }
      if (rules.min !== undefined && num < Number(rules.min)) {
        return `${label} must be at least ${rules.min}.`;
      }
      if (rules.max !== undefined && num > Number(rules.max)) {
        return `${label} must be at most ${rules.max}.`;
      }
      break;
    }
    case 'date': {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) {
        return `${label} must be a valid date.`;
      }
      break;
    }
    case 'dropdown':
    case 'radio': {
      if (options.length > 0 && !options.includes(value)) {
        return `${label} contains an unsupported option.`;
      }
      break;
    }
    case 'multi_select': {
      if (!Array.isArray(value)) {
        return `${label} must be a list of selected options.`;
      }
      if (options.length > 0) {
        const invalid = value.filter((v) => !options.includes(v));
        if (invalid.length > 0) {
          return `${label} contains invalid selection(s): ${invalid.join(', ')}.`;
        }
      }
      break;
    }
    case 'repeatable_group': {
      if (!Array.isArray(value)) {
        return `${label} must be a list of entries.`;
      }
      for (let i = 0; i < value.length; i += 1) {
        const entry = value[i];
        if (!entry || typeof entry !== 'object') {
          return `${label} entry #${i + 1} is invalid.`;
        }
        for (const sf of subFields) {
          if (sf.required && isEmptyValue(entry[sf.key])) {
            return `${label} entry #${i + 1}: ${sf.label || sf.key} is required.`;
          }
        }
      }
      break;
    }
    default: {
      const str = String(value);
      if (rules.minLength !== undefined && str.length < Number(rules.minLength)) {
        return `${label} must be at least ${rules.minLength} characters.`;
      }
      if (rules.maxLength !== undefined && str.length > Number(rules.maxLength)) {
        return `${label} must be at most ${rules.maxLength} characters.`;
      }
      break;
    }
  }

  return null;
}

/**
 * Evaluates visibility, conditional requirements, field errors, document requirements,
 * and completion percentage for a resolved template version + applicant response map.
 */
function evaluateConditionalForm({ sections = [], fields = [], conditionalRules = [], requiredDocuments = [], responses = {}, uploadedDocCategories = [] }) {
  const responseMap = responses && typeof responses === 'object' ? responses : {};

  // Sections explicitly gated by a SHOW_SECTION rule start hidden until their rule matches
  const gatedSections = new Set(
    conditionalRules
      .filter((r) => (r.action_type || r.actionType) === 'SHOW_SECTION')
      .map((r) => r.target_key || r.targetKey)
  );
  const gatedFields = new Set(
    conditionalRules
      .filter((r) => (r.action_type || r.actionType) === 'SHOW_FIELD')
      .map((r) => r.target_key || r.targetKey)
  );

  const visibleSections = new Set();
  for (const sec of sections) {
    const key = sec.section_key || sec.sectionKey;
    if (!gatedSections.has(key)) {
      visibleSections.add(key);
    }
  }

  const visibleFields = new Set();
  for (const fld of fields) {
    const key = fld.field_key || fld.fieldKey;
    if (!gatedFields.has(key)) {
      visibleFields.add(key);
    }
  }

  const extraRequiredFields = new Set();
  const extraRequiredDocs = new Set();
  const matchedRules = [];

  for (const rule of conditionalRules) {
    const matched = evaluateRuleCondition(rule, responseMap);
    const action = rule.action_type || rule.actionType;
    const target = rule.target_key || rule.targetKey;
    if (!matched) continue;

    matchedRules.push({ ruleName: rule.rule_name || rule.ruleName, action, target });

    if (action === 'SHOW_SECTION') visibleSections.add(target);
    if (action === 'HIDE_SECTION') visibleSections.delete(target);
    if (action === 'SHOW_FIELD') visibleFields.add(target);
    if (action === 'HIDE_FIELD') visibleFields.delete(target);
    if (action === 'REQUIRE_FIELD') extraRequiredFields.add(target);
    if (action === 'REQUIRE_DOCUMENT') extraRequiredDocs.add(target);
  }

  const sectionIdToKey = new Map();
  for (const sec of sections) {
    sectionIdToKey.set(sec.id || sec.section_key || sec.sectionKey, sec.section_key || sec.sectionKey);
  }

  const fieldErrors = [];
  let totalRequiredVisibleFields = 0;
  let completedRequiredVisibleFields = 0;
  const evaluatedFields = [];

  for (const fld of fields) {
    const fieldKey = fld.field_key || fld.fieldKey;
    const secKey = fld.section_key || fld.sectionKey || sectionIdToKey.get(fld.section_id) || '';
    const isVisible = (!secKey || visibleSections.has(secKey)) && visibleFields.has(fieldKey);
    const isRequired = isVisible && (Boolean(fld.is_required ?? fld.isRequired) || extraRequiredFields.has(fieldKey));
    const value = responseMap[fieldKey];

    evaluatedFields.push({
      fieldKey,
      sectionKey: secKey,
      isVisible,
      isRequired
    });

    if (!isVisible) {
      continue;
    }

    if (isRequired) {
      totalRequiredVisibleFields += 1;
      const err = validateSingleField(fld, value, true);
      if (err) {
        fieldErrors.push({ fieldKey, message: err });
      } else {
        completedRequiredVisibleFields += 1;
      }
    } else if (!isEmptyValue(value)) {
      const err = validateSingleField(fld, value, false);
      if (err) {
        fieldErrors.push({ fieldKey, message: err });
      }
    }
  }

  const uploadedSet = new Set((uploadedDocCategories || []).map((c) => String(c).trim()));
  const evaluatedDocuments = (requiredDocuments || []).map((doc) => {
    const key = doc.key || doc.documentCategory;
    const required = Boolean(doc.required) || extraRequiredDocs.has(key);
    const uploaded = uploadedSet.has(key);
    return {
      key,
      label: doc.label || key,
      required,
      uploaded
    };
  });

  // Include any dynamically required document not yet in base requiredDocuments list
  for (const dynDocKey of extraRequiredDocs) {
    if (!evaluatedDocuments.some((d) => d.key === dynDocKey)) {
      evaluatedDocuments.push({
        key: dynDocKey,
        label: dynDocKey,
        required: true,
        uploaded: uploadedSet.has(dynDocKey)
      });
    }
  }

  const missingDocuments = evaluatedDocuments
    .filter((d) => d.required && !d.uploaded)
    .map((d) => ({ key: d.key, label: d.label, message: `Required document missing: ${d.label}` }));

  const requiredDocsCount = evaluatedDocuments.filter((d) => d.required).length;
  const uploadedRequiredDocsCount = evaluatedDocuments.filter((d) => d.required && d.uploaded).length;
  const totalCheckpoints = totalRequiredVisibleFields + requiredDocsCount;
  const doneCheckpoints = completedRequiredVisibleFields + uploadedRequiredDocsCount;
  const completionPercent = totalCheckpoints === 0 ? 100 : Math.min(100, Math.round((doneCheckpoints / totalCheckpoints) * 100));

  return {
    validForSubmission: fieldErrors.length === 0 && missingDocuments.length === 0,
    visibleSectionKeys: Array.from(visibleSections),
    visibleFieldKeys: evaluatedFields.filter((f) => f.isVisible).map((f) => f.fieldKey),
    evaluatedFields,
    evaluatedDocuments,
    matchedRules,
    fieldErrors,
    missingDocuments,
    completionPercent
  };
}

module.exports = {
  SUPPORTED_FIELD_TYPES,
  evaluateRuleCondition,
  evaluateConditionalForm
};
