'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const XLSX = require('xlsx');
const { parse: parseCsv } = require('csv-parse/sync');

const MIGRATION_UPLOAD_DIR = path.resolve(__dirname, '../../../storage/uploads/migrations');

const ALLOWED_MIGRATION_ROLES = [
  'TENANT_ADMIN',
  'ENGINEER',
  'MECHANIC',
  'MANUFACTURER_TECH',
  'OPERATOR',
  'VEHICLE_OWNER'
];

const TARGET_ENTITY_SCHEMAS = {
  MACHINES: [
    { key: 'vinOrSerial', label: 'VIN / Serial Number', required: true, aliases: ['vin', 'vin_or_serial', 'vin_col', 'serial', 'serial_number', 'chassis', 'chassis_no', 'machine_id', 'asset_serial'] },
    { key: 'productionYear', label: 'Production Year', required: true, aliases: ['year', 'production_year', 'yr', 'yr_col', 'model_year', 'manufacture_year'] },
    { key: 'generationCode', label: 'Generation Code', required: true, aliases: ['generation', 'generation_code', 'gen', 'gen_col', 'model_gen', 'series_code'] },
    { key: 'registrationPlate', label: 'Registration Plate', required: false, aliases: ['plate', 'registration_plate', 'plate_col', 'license_plate', 'reg_no', 'number_plate'] },
    { key: 'operatingHours', label: 'Operating Hours', required: false, aliases: ['hours', 'operating_hours', 'engine_hours', 'meter_hours'] },
    { key: 'odometerKm', label: 'Odometer (km)', required: false, aliases: ['odometer', 'odometer_km', 'mileage', 'mileage_km', 'km'] },
    { key: 'legacySourceId', label: 'Legacy Source Record ID', required: false, aliases: ['id', 'legacy_id', 'source_id', 'old_id', 'external_id', 'asset_id'] }
  ],
  USERS: [
    { key: 'email', label: 'Email Address', required: true, aliases: ['email', 'email_address', 'work_email', 'staff_email', 'user_email'] },
    { key: 'fullName', label: 'Full Name', required: true, aliases: ['full_name', 'name', 'staff_name', 'employee_name', 'user_name'] },
    { key: 'roleCode', label: 'Role / Job Title', required: true, aliases: ['role', 'role_code', 'staff_role', 'job_role', 'designation', 'position', 'user_role'] },
    { key: 'phone', label: 'Phone Number', required: false, aliases: ['phone', 'phone_number', 'mobile', 'tel', 'contact_number'] },
    { key: 'certificationRef', label: 'Certification Ref', required: false, aliases: ['certification', 'certification_ref', 'license_no', 'cert_id'] },
    { key: 'legacySourceId', label: 'Legacy Source User ID', required: false, aliases: ['id', 'legacy_id', 'source_id', 'staff_id', 'employee_id', 'user_id'] }
  ],
  SPARE_PARTS: [
    { key: 'partNumber', label: 'Part Number', required: true, aliases: ['part_number', 'part_no', 'sku', 'item_code', 'oem_part_no', 'code'] },
    { key: 'partName', label: 'Part Name', required: true, aliases: ['part_name', 'name', 'item_name', 'description', 'component_name'] },
    { key: 'manufacturerName', label: 'Manufacturer / OEM', required: false, aliases: ['manufacturer', 'manufacturer_name', 'brand', 'oem', 'vendor', 'make'] },
    { key: 'classification', label: 'Classification', required: false, aliases: ['classification', 'category', 'part_type', 'grade'] },
    { key: 'estimatedUnitCostUsd', label: 'Unit Cost (USD)', required: false, aliases: ['cost', 'unit_cost', 'price', 'unit_price', 'estimated_unit_cost_usd', 'amount'] },
    { key: 'pricingVerified', label: 'Pricing Verified', required: false, aliases: ['verified', 'pricing_verified', 'is_verified'] },
    { key: 'legacySourceId', label: 'Legacy Source Part ID', required: false, aliases: ['id', 'legacy_id', 'source_id', 'part_id'] }
  ],
  SERVICE_HISTORY: [
    { key: 'vinOrSerial', label: 'Machine VIN / Serial', required: true, aliases: ['vin', 'vin_or_serial', 'serial', 'machine_vin', 'vehicle_vin', 'asset_serial'] },
    { key: 'serviceSummary', label: 'Service Summary', required: true, aliases: ['summary', 'service_summary', 'work_done', 'repair_notes', 'description', 'notes'] },
    { key: 'totalCostUsd', label: 'Total Service Cost (USD)', required: false, aliases: ['total_cost', 'total_cost_usd', 'cost', 'invoice_total', 'amount', 'bill_amount'] },
    { key: 'verifiedResolved', label: 'Verified Resolved', required: false, aliases: ['resolved', 'verified_resolved', 'completed', 'is_resolved'] },
    { key: 'serviceDate', label: 'Historical Service Date', required: false, aliases: ['date', 'service_date', 'completed_date', 'work_date', 'invoice_date'] },
    { key: 'legacySourceId', label: 'Legacy Work Order ID', required: false, aliases: ['id', 'legacy_id', 'source_id', 'work_order_id', 'ticket_id', 'job_card_no'] }
  ]
};

const DEFAULT_LEGACY_ROLE_HINTS = [
  { pattern: /(admin|director|owner_admin|workshop\s*manager|branch\s*manager|head\s*of\s*ops|super\s*admin|finance)/i, target: 'TENANT_ADMIN' },
  { pattern: /(engineer|diagnostic\s*lead|chief\s*tech|supervisor|lead\s*tech)/i, target: 'ENGINEER' },
  { pattern: /(manufacturer|oem|dealer\s*tech|factory\s*tech)/i, target: 'MANUFACTURER_TECH' },
  { pattern: /(mechanic|technician|fitter|workshop\s*staff|repair\s*tech)/i, target: 'MECHANIC' },
  { pattern: /(operator|driver|equipment\s*operator|machine\s*operator)/i, target: 'OPERATOR' },
  { pattern: /(vehicle\s*owner|fleet\s*owner|customer|client)/i, target: 'VEHICLE_OWNER' }
];

function ensureDir() {
  if (!fs.existsSync(MIGRATION_UPLOAD_DIR)) {
    fs.mkdirSync(MIGRATION_UPLOAD_DIR, { recursive: true });
  }
}

function saveRawUpload(tenantId, originalFilename, buffer) {
  ensureDir();
  const safeExt = path.extname(originalFilename || '.dat').replace(/[^a-zA-Z0-9.]/g, '') || '.dat';
  const storedName = `${tenantId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${safeExt}`;
  const fullPath = path.join(MIGRATION_UPLOAD_DIR, storedName);
  fs.writeFileSync(fullPath, buffer);
  return fullPath;
}

function parseSqlInserts(sqlText) {
  const rows = [];
  const regex = /INSERT\s+INTO\s+[\w."`]+\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/gi;
  let match;
  while ((match = regex.exec(sqlText)) !== null) {
    const cols = match[1].split(',').map((c) => c.trim().replace(/["`[\]]/g, ''));
    const vals = match[2].split(',').map((v) => v.trim().replace(/^['"]|['"]$/g, ''));
    const obj = {};
    cols.forEach((col, idx) => {
      obj[col] = vals[idx] === 'NULL' ? null : vals[idx];
    });
    rows.push(obj);
  }
  return rows;
}

function parseMigrationInput({ sourceFormat, fileBuffer, textContent, directRows }) {
  const fmt = String(sourceFormat || '').toUpperCase();

  if (fmt === 'API' && Array.isArray(directRows)) {
    return directRows;
  }

  if (fmt === 'EXCEL') {
    const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) return [];
    return XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet], { defval: '' });
  }

  const rawText = textContent !== undefined && textContent !== null
    ? String(textContent)
    : (fileBuffer ? fileBuffer.toString('utf8') : '');

  if (fmt === 'CSV') {
    return parseCsv(rawText, {
      columns: true,
      skip_empty_lines: true,
      trim: true
    });
  }

  if (fmt === 'JSON') {
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.rows)) return parsed.rows;
    if (Array.isArray(parsed.data)) return parsed.data;
    return [];
  }

  if (fmt === 'SQL') {
    return parseSqlInserts(rawText);
  }

  throw new Error(`Unsupported migration source format: ${sourceFormat}`);
}

function loadStoredMigrationRows(storedFilePath, sourceFormat) {
  const buf = fs.readFileSync(storedFilePath);
  const fmt = String(sourceFormat || '').toUpperCase();
  if (fmt === 'API') {
    const parsed = JSON.parse(buf.toString('utf8'));
    return Array.isArray(parsed) ? parsed : [];
  }
  return parseMigrationInput({ sourceFormat: fmt, fileBuffer: buf });
}

function parseNumericCurrency(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const cleaned = String(val)
    .replace(/^(USD|GHS|EUR|GBP|NGN|KES|ZAR|\$|€|£|₵)\s*/i, '')
    .replace(/,/g, '')
    .trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseNormalizedBoolean(val) {
  if (typeof val === 'boolean') return val;
  const s = String(val || '').trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'verified', 'resolved', 'completed'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'unverified', 'open'].includes(s)) return false;
  return Boolean(val);
}

function normalizeDateString(val) {
  if (!val) return null;
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const slashMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = slashMatch[3];
    const month = a > 12 ? b : a;
    const day = a > 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function autoSuggestFieldMapping(detectedColumns, targetEntity) {
  const schema = TARGET_ENTITY_SCHEMAS[String(targetEntity || '').toUpperCase()] || [];
  const mapping = {};
  const normalizedCols = detectedColumns.map((col) => ({
    raw: col,
    norm: String(col).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
  }));

  for (const field of schema) {
    const keyNorm = field.key.replace(/([A-Z])/g, '_$1').toLowerCase();
    const candidates = [field.key.toLowerCase(), keyNorm, ...(field.aliases || [])];

    let matched = normalizedCols.find((c) => candidates.includes(c.norm));
    if (!matched) {
      matched = normalizedCols.find((c) =>
        candidates.some((alias) => alias.length >= 4 && (c.norm.includes(alias) || alias.includes(c.norm)))
      );
    }
    if (matched) {
      mapping[field.key] = matched.raw;
    }
  }
  return mapping;
}

function suggestRoleForLegacyLabel(legacyLabel) {
  const raw = String(legacyLabel || '').trim();
  if (!raw) return 'OPERATOR';
  const upper = raw.toUpperCase().replace(/[\s-]+/g, '_');
  if (ALLOWED_MIGRATION_ROLES.includes(upper)) return upper;
  if (upper === 'DEVELOPER' || upper === 'SYSTEM_DEVELOPER' || upper === 'LANDLORD') {
    return null; // Explicitly never suggest DEVELOPER!
  }
  for (const hint of DEFAULT_LEGACY_ROLE_HINTS) {
    if (hint.pattern.test(raw)) return hint.target;
  }
  return 'OPERATOR';
}

function inferValueType(v) {
  if (v === null || v === undefined || String(v).trim() === '') return 'EMPTY';
  const s = String(v).trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'EMAIL';
  if (/^(USD|GHS|EUR|GBP|\$|€|£|₵)\s*-?[\d,]+(\.\d+)?$/i.test(s)) return 'CURRENCY';
  if (/^-?\d+$/.test(s)) return 'INTEGER';
  if (/^-?\d+(\.\d+)?$/.test(s)) return 'NUMBER';
  if (/^\d{4}-\d{2}-\d{2}/.test(s) || /^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(s)) return 'DATE';
  if (/^(true|false|yes|no)$/i.test(s)) return 'BOOLEAN';
  return 'STRING';
}

function profileMigrationRows(rows, targetEntity) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const columnSet = new Set();
  for (const r of safeRows) {
    if (r && typeof r === 'object') {
      Object.keys(r).forEach((k) => columnSet.add(k));
    }
  }
  const detectedColumns = Array.from(columnSet);
  const autoSuggestedMapping = autoSuggestFieldMapping(detectedColumns, targetEntity);
  const mappedSourceCols = new Set(Object.values(autoSuggestedMapping));

  const columns = detectedColumns.map((col) => {
    const types = new Set();
    let missingCount = 0;
    const freq = new Map();
    const samples = [];
    let currencyFormattedCount = 0;
    let nonIsoDateCount = 0;

    for (const r of safeRows) {
      const val = r ? r[col] : undefined;
      const t = inferValueType(val);
      if (t === 'EMPTY') {
        missingCount += 1;
        continue;
      }
      types.add(t);
      if (t === 'CURRENCY') currencyFormattedCount += 1;
      if (t === 'DATE' && !/^\d{4}-\d{2}-\d{2}/.test(String(val).trim())) nonIsoDateCount += 1;
      const key = String(val).trim();
      freq.set(key, (freq.get(key) || 0) + 1);
      if (samples.length < 3 && !samples.includes(key)) samples.push(key);
    }

    let duplicateValueCount = 0;
    for (const cnt of freq.values()) {
      if (cnt > 1) duplicateValueCount += (cnt - 1);
    }

    const inferredType = types.size === 0 ? 'EMPTY' : (types.size === 1 ? Array.from(types)[0] : 'MIXED');
    const securityWarning = /(password|passwd|pwd|secret|token|private_key)/i.test(col)
      ? 'Sensitive credential column detected — plaintext passwords are never stored; secure hashed onboarding is enforced.'
      : null;

    return {
      columnName: col,
      inferredType,
      nonEmptyCount: safeRows.length - missingCount,
      missingCount,
      uniqueCount: freq.size,
      duplicateValueCount,
      sampleValues: samples,
      normalizationHints: {
        hasCurrencySymbols: currencyFormattedCount > 0,
        hasNonIsoDates: nonIsoDateCount > 0
      },
      unrecognized: !mappedSourceCols.has(col),
      securityWarning
    };
  });

  // Compute source financial sum if a cost/amount column exists
  const financialCol = autoSuggestedMapping.totalCostUsd
    || autoSuggestedMapping.estimatedUnitCostUsd
    || detectedColumns.find((c) => /(cost|price|amount|total_usd|invoice)/i.test(c))
    || null;
  let estimatedFinancialTotal = 0;
  if (financialCol) {
    for (const r of safeRows) {
      const n = parseNumericCurrency(r?.[financialCol]);
      if (n !== null) estimatedFinancialTotal += n;
    }
    estimatedFinancialTotal = Number(estimatedFinancialTotal.toFixed(2));
  }

  // Detect distinct legacy roles for USERS imports
  const detectedLegacyRoles = [];
  const autoSuggestedRoleMapping = {};
  if (String(targetEntity || '').toUpperCase() === 'USERS') {
    const roleCol = autoSuggestedMapping.roleCode || detectedColumns.find((c) => /role|position|designation/i.test(c));
    if (roleCol) {
      const roleSet = new Set();
      for (const r of safeRows) {
        const rv = String(r?.[roleCol] || '').trim();
        if (rv) roleSet.add(rv);
      }
      for (const legacyRole of roleSet) {
        detectedLegacyRoles.push(legacyRole);
        const suggested = suggestRoleForLegacyLabel(legacyRole);
        if (suggested) {
          autoSuggestedRoleMapping[legacyRole] = suggested;
        }
      }
    }
  }

  const securityWarnings = columns
    .filter((c) => c.securityWarning)
    .map((c) => ({ columnName: c.columnName, warning: c.securityWarning }));

  const schema = TARGET_ENTITY_SCHEMAS[String(targetEntity || '').toUpperCase()] || [];
  const missingRequiredSuggestions = schema
    .filter((f) => f.required && !autoSuggestedMapping[f.key])
    .map((f) => f.key);

  return {
    targetEntity: String(targetEntity || '').toUpperCase(),
    totalRows: safeRows.length,
    columnCount: detectedColumns.length,
    detectedColumns,
    columns,
    autoSuggestedMapping,
    missingRequiredSuggestions,
    financialColumn: financialCol,
    estimatedFinancialTotal,
    detectedLegacyRoles,
    autoSuggestedRoleMapping,
    securityWarnings,
    profiledAt: new Date().toISOString()
  };
}

function applyFieldMapping(rawRow, fieldMapping, roleMapping = null) {
  const mapped = {};
  const mapping = fieldMapping && typeof fieldMapping === 'object' ? fieldMapping : {};

  if (Object.keys(mapping).length === 0) {
    Object.assign(mapped, rawRow);
  } else {
    for (const [targetKey, sourceKey] of Object.entries(mapping)) {
      if (sourceKey && rawRow && Object.prototype.hasOwnProperty.call(rawRow, sourceKey)) {
        mapped[targetKey] = rawRow[sourceKey];
      }
    }
  }

  // Deterministic safe normalization of currency/numeric/boolean/date fields
  if (mapped.estimatedUnitCostUsd !== undefined && mapped.estimatedUnitCostUsd !== '') {
    const parsed = parseNumericCurrency(mapped.estimatedUnitCostUsd);
    if (parsed !== null) mapped.estimatedUnitCostUsd = parsed;
  }
  if (mapped.totalCostUsd !== undefined && mapped.totalCostUsd !== '') {
    const parsed = parseNumericCurrency(mapped.totalCostUsd);
    if (parsed !== null) mapped.totalCostUsd = parsed;
  }
  if (mapped.operatingHours !== undefined && mapped.operatingHours !== '') {
    const parsed = parseNumericCurrency(mapped.operatingHours);
    if (parsed !== null) mapped.operatingHours = parsed;
  }
  if (mapped.odometerKm !== undefined && mapped.odometerKm !== '') {
    const parsed = parseNumericCurrency(mapped.odometerKm);
    if (parsed !== null) mapped.odometerKm = parsed;
  }
  if (mapped.pricingVerified !== undefined && mapped.pricingVerified !== '') {
    mapped.pricingVerified = parseNormalizedBoolean(mapped.pricingVerified);
  }
  if (mapped.verifiedResolved !== undefined && mapped.verifiedResolved !== '') {
    mapped.verifiedResolved = parseNormalizedBoolean(mapped.verifiedResolved);
  }
  if (mapped.serviceDate) {
    mapped.serviceDate = normalizeDateString(mapped.serviceDate) || mapped.serviceDate;
  }

  // Apply explicit legacy role mapping when provided
  if (roleMapping && typeof roleMapping === 'object' && Object.keys(roleMapping).length > 0) {
    const rawRole = String(mapped.roleCode || mapped.role_code || '').trim();
    if (rawRole) {
      const matchedKey = Object.keys(roleMapping).find((k) => k.toLowerCase() === rawRole.toLowerCase());
      if (matchedKey && roleMapping[matchedKey]) {
        mapped.roleCode = String(roleMapping[matchedKey]).trim().toUpperCase();
      }
    }
  }

  return mapped;
}

module.exports = {
  MIGRATION_UPLOAD_DIR,
  ALLOWED_MIGRATION_ROLES,
  TARGET_ENTITY_SCHEMAS,
  saveRawUpload,
  parseMigrationInput,
  loadStoredMigrationRows,
  applyFieldMapping,
  profileMigrationRows,
  autoSuggestFieldMapping,
  parseNumericCurrency,
  normalizeDateString
};
