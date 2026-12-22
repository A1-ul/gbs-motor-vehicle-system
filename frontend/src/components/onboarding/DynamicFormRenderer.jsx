import React, { useMemo } from 'react';
import { Plus, Trash2, CheckSquare, AlertCircle } from 'lucide-react';

function evaluateConditionClient(rule, responses) {
  const actual = responses[rule.source_field_key ?? rule.sourceFieldKey];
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
      return actual !== null && actual !== undefined && String(actual).trim().length > 0;
    default:
      return false;
  }
}

export function computeClientVisibility(sections = [], fields = [], conditionalRules = [], responses = {}) {
  const gatedSections = new Set(
    conditionalRules.filter((r) => (r.action_type || r.actionType) === 'SHOW_SECTION').map((r) => r.target_key || r.targetKey)
  );
  const gatedFields = new Set(
    conditionalRules.filter((r) => (r.action_type || r.actionType) === 'SHOW_FIELD').map((r) => r.target_key || r.targetKey)
  );

  const visibleSections = new Set(sections.map((s) => s.section_key || s.sectionKey).filter((k) => !gatedSections.has(k)));
  const visibleFields = new Set(fields.map((f) => f.field_key || f.fieldKey).filter((k) => !gatedFields.has(k)));
  const extraRequiredFields = new Set();
  const extraRequiredDocs = new Set();

  for (const rule of conditionalRules) {
    if (!evaluateConditionClient(rule, responses)) continue;
    const action = rule.action_type || rule.actionType;
    const target = rule.target_key || rule.targetKey;
    if (action === 'SHOW_SECTION') visibleSections.add(target);
    if (action === 'HIDE_SECTION') visibleSections.delete(target);
    if (action === 'SHOW_FIELD') visibleFields.add(target);
    if (action === 'HIDE_FIELD') visibleFields.delete(target);
    if (action === 'REQUIRE_FIELD') extraRequiredFields.add(target);
    if (action === 'REQUIRE_DOCUMENT') extraRequiredDocs.add(target);
  }

  return { visibleSections, visibleFields, extraRequiredFields, extraRequiredDocs };
}

export default function DynamicFormRenderer({
  sections = [],
  fields = [],
  conditionalRules = [],
  responses = {},
  onChange,
  fieldErrors = [],
  readOnly = false
}) {
  const { visibleSections, visibleFields, extraRequiredFields } = useMemo(
    () => computeClientVisibility(sections, fields, conditionalRules, responses),
    [sections, fields, conditionalRules, responses]
  );

  const errorByField = useMemo(() => {
    const map = {};
    for (const e of fieldErrors || []) {
      map[e.fieldKey] = e.message;
    }
    return map;
  }, [fieldErrors]);

  const setVal = (key, val) => {
    if (readOnly || !onChange) return;
    onChange({ ...responses, [key]: val });
  };

  const toggleMultiOption = (key, opt) => {
    const cur = Array.isArray(responses[key]) ? responses[key] : [];
    const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
    setVal(key, next);
  };

  const renderFieldInput = (fld, isRequired) => {
    const key = fld.field_key || fld.fieldKey;
    const type = fld.field_type || fld.fieldType || 'text';
    const val = responses[key];
    const options = Array.isArray(fld.options) ? fld.options : [];
    const subFields = Array.isArray(fld.sub_fields || fld.subFields) ? (fld.sub_fields || fld.subFields) : [];

    switch (type) {
      case 'long_text':
        return (
          <textarea
            rows={3}
            disabled={readOnly}
            value={val ?? ''}
            onChange={(e) => setVal(key, e.target.value)}
            placeholder={fld.placeholder || ''}
            className="gbs-input"
            required={isRequired}
          />
        );
      case 'dropdown':
        return (
          <select
            disabled={readOnly}
            value={val ?? ''}
            onChange={(e) => setVal(key, e.target.value)}
            className="gbs-input"
            required={isRequired}
          >
            <option value="">-- Select {fld.label} --</option>
            {options.map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        );
      case 'radio':
        return (
          <div className="flex flex-wrap gap-2 pt-1">
            {options.map((opt) => (
              <label
                key={opt}
                className={`px-3 py-1.5 rounded-lg border text-xs cursor-pointer transition ${
                  val === opt
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                    : 'bg-slate-900/70 border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                <input
                  type="radio"
                  name={key}
                  disabled={readOnly}
                  checked={val === opt}
                  onChange={() => setVal(key, opt)}
                  className="sr-only"
                />
                {opt}
              </label>
            ))}
          </div>
        );
      case 'multi_select':
        return (
          <div className="grid sm:grid-cols-2 gap-1.5 pt-1">
            {options.map((opt) => {
              const selected = Array.isArray(val) && val.includes(opt);
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={readOnly}
                  onClick={() => toggleMultiOption(key, opt)}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-left text-xs transition ${
                    selected
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                      : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <CheckSquare className={`w-3.5 h-3.5 shrink-0 ${selected ? 'text-sky-300' : 'text-slate-600'}`} />
                  <span>{opt}</span>
                </button>
              );
            })}
          </div>
        );
      case 'checkbox':
        return (
          <label className="inline-flex items-center gap-2.5 pt-1 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              disabled={readOnly}
              checked={Boolean(val)}
              onChange={(e) => setVal(key, e.target.checked)}
              className="w-4 h-4 rounded border-slate-600 bg-slate-900 text-sky-500"
            />
            <span>{fld.label}</span>
          </label>
        );
      case 'number':
        return (
          <input
            type="number"
            disabled={readOnly}
            value={val ?? ''}
            onChange={(e) => setVal(key, e.target.value === '' ? '' : Number(e.target.value))}
            placeholder={fld.placeholder || ''}
            className="gbs-input"
            required={isRequired}
          />
        );
      case 'date':
        return (
          <input
            type="date"
            disabled={readOnly}
            value={val ?? ''}
            onChange={(e) => setVal(key, e.target.value)}
            className="gbs-input"
            required={isRequired}
          />
        );
      case 'email':
        return (
          <input
            type="email"
            disabled={readOnly}
            value={val ?? ''}
            onChange={(e) => setVal(key, e.target.value)}
            placeholder={fld.placeholder || 'name@institution.org'}
            className="gbs-input"
            required={isRequired}
          />
        );
      case 'url':
        return (
          <input
            type="url"
            disabled={readOnly}
            value={val ?? ''}
            onChange={(e) => setVal(key, e.target.value)}
            placeholder={fld.placeholder || 'https://...'}
            className="gbs-input"
            required={isRequired}
          />
        );
      case 'repeatable_group': {
        const rows = Array.isArray(val) ? val : [];
        const addRow = () => {
          const blank = {};
          subFields.forEach((sf) => { blank[sf.key] = ''; });
          setVal(key, [...rows, blank]);
        };
        const updateRow = (idx, sfKey, sfVal) => {
          const next = rows.map((r, i) => (i === idx ? { ...r, [sfKey]: sfVal } : r));
          setVal(key, next);
        };
        const removeRow = (idx) => {
          setVal(key, rows.filter((_, i) => i !== idx));
        };
        return (
          <div className="space-y-2.5 pt-1">
            {rows.map((row, idx) => (
              <div key={idx} className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold text-sky-300">
                  <span>Entry #{idx + 1}</span>
                  {!readOnly && (
                    <button type="button" onClick={() => removeRow(idx)} className="text-red-400 hover:text-red-300 inline-flex items-center gap-1">
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  )}
                </div>
                <div className="grid sm:grid-cols-3 gap-2">
                  {subFields.map((sf) => (
                    <div key={sf.key}>
                      <label className="text-[11px] text-slate-400 block mb-1">
                        {sf.label}{sf.required ? ' *' : ''}
                      </label>
                      <input
                        type={sf.type === 'number' ? 'number' : 'text'}
                        disabled={readOnly}
                        value={row[sf.key] ?? ''}
                        onChange={(e) => updateRow(idx, sf.key, sf.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)}
                        className="gbs-input py-1.5 text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {!readOnly && (
              <button type="button" onClick={addRow} className="gbs-btn-secondary text-xs py-1.5">
                <Plus className="w-3.5 h-3.5" /> Add {fld.label} Entry
              </button>
            )}
          </div>
        );
      }
      default:
        return (
          <input
            type="text"
            disabled={readOnly}
            value={val ?? ''}
            onChange={(e) => setVal(key, e.target.value)}
            placeholder={fld.placeholder || ''}
            className="gbs-input"
            required={isRequired}
          />
        );
    }
  };

  return (
    <div className="space-y-5">
      {sections.map((sec) => {
        const secKey = sec.section_key || sec.sectionKey;
        if (!visibleSections.has(secKey)) return null;

        const secFields = fields.filter((f) => {
          const fk = f.field_key || f.fieldKey;
          const fSec = f.section_key || f.sectionKey;
          return (fSec === secKey || f.section_id === sec.id) && visibleFields.has(fk);
        });

        if (secFields.length === 0) return null;

        return (
          <div key={secKey} className="p-4 rounded-xl bg-slate-900/75 border border-slate-800 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-white">{sec.title}</h3>
              {sec.description && <p className="text-xs text-slate-400 mt-0.5">{sec.description}</p>}
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              {secFields.map((fld) => {
                const key = fld.field_key || fld.fieldKey;
                const type = fld.field_type || fld.fieldType;
                const isRequired = Boolean(fld.is_required ?? fld.isRequired) || extraRequiredFields.has(key);
                const fullWidth = ['long_text', 'multi_select', 'repeatable_group', 'checkbox'].includes(type);
                const errText = errorByField[key];

                return (
                  <div key={key} className={fullWidth ? 'sm:col-span-2' : ''}>
                    {type !== 'checkbox' && (
                      <label className="gbs-label">
                        {fld.label}
                        {isRequired && <span className="text-red-400 ml-1">*</span>}
                      </label>
                    )}
                    {renderFieldInput(fld, isRequired)}
                    {fld.help_text && <div className="text-[11px] text-slate-400 mt-1">{fld.help_text}</div>}
                    {errText && (
                      <div className="text-[11px] text-red-300 mt-1 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{errText}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
