'use strict';

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { parse: parseCsvSync } = require('csv-parse/sync');

function parseSqlInsertStatements(sqlText) {
  const rows = [];
  const stmtRegex = /INSERT\s+INTO\s+["`\w.]+\s*\(([^)]+)\)\s*VALUES\s*([\s\S]+?);/gi;
  let match;
  while ((match = stmtRegex.exec(sqlText)) !== null) {
    const columns = match[1]
      .split(',')
      .map((c) => c.trim().replace(/^["`]|["`]$/g, ''));

    const valuesBlock = match[2];
    const tupleRegex = /\(([^()]+)\)/g;
    let tMatch;
    while ((tMatch = tupleRegex.exec(valuesBlock)) !== null) {
      const rawVals = tMatch[1].split(',').map((v) => {
        const trimmed = v.trim();
        if (/^null$/i.test(trimmed)) return null;
        if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
          return trimmed.slice(1, -1).replace(/''/g, "'");
        }
        if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true';
        if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
        return trimmed;
      });
      const obj = {};
      columns.forEach((col, idx) => {
        obj[col] = rawVals[idx] !== undefined ? rawVals[idx] : null;
      });
      rows.push(obj);
    }
  }
  return rows;
}

function parseMigrationSource({ sourceFormat, fileBuffer, textContent, directRows }) {
  if (Array.isArray(directRows)) {
    return directRows.map((r) => (r && typeof r === 'object' ? r : {}));
  }

  if (sourceFormat === 'EXCEL') {
    if (!fileBuffer || fileBuffer.length === 0) {
      throw new Error('Excel file buffer is empty or missing.');
    }
    const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = workbook.Sheets[firstSheetName];
    return XLSX.utils.sheet_to_json(sheet, { defval: '' });
  }

  const content = fileBuffer ? fileBuffer.toString('utf8') : String(textContent || '');
  if (!content.trim()) return [];

  if (sourceFormat === 'CSV') {
    return parseCsvSync(content, {
      columns: true,
      skip_empty_lines: true,
      trim: true
    });
  }

  if (sourceFormat === 'JSON' || sourceFormat === 'API') {
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.rows)) return parsed.rows;
    if (parsed && Array.isArray(parsed.data)) return parsed.data;
    throw new Error('JSON/API source must be an array of records or contain a rows/data array.');
  }

  if (sourceFormat === 'SQL') {
    const rows = parseSqlInsertStatements(content);
    if (rows.length === 0) {
      throw new Error('No valid SQL INSERT INTO ... VALUES (...); rows found in uploaded SQL file.');
    }
    return rows;
  }

  throw new Error(`Unsupported migration sourceFormat: ${sourceFormat}`);
}

function saveMigrationSourceFile({ uploadRootDir, tenantId, jobId, originalFilename, fileBuffer, textContent, directRows }) {
  const targetDir = path.join(uploadRootDir, 'migrations', String(tenantId));
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const hasBinaryOrText = Boolean((fileBuffer && fileBuffer.length > 0) || (typeof textContent === 'string' && textContent.length > 0));
  const rawName = String(originalFilename || 'batch.json').replace(/[^A-Za-z0-9._-]/g, '_');
  const safeName = hasBinaryOrText ? `${jobId}-${rawName}` : `${jobId}-${rawName}.json`;
  const fullPath = path.join(targetDir, safeName);

  if (fileBuffer && fileBuffer.length > 0) {
    fs.writeFileSync(fullPath, fileBuffer);
  } else if (typeof textContent === 'string' && textContent.length > 0) {
    fs.writeFileSync(fullPath, textContent, 'utf8');
  } else {
    fs.writeFileSync(fullPath, JSON.stringify(directRows || [], null, 2), 'utf8');
  }
  return fullPath;
}

function loadStoredMigrationRows(storedFilePath, sourceFormat) {
  const buf = fs.readFileSync(storedFilePath);
  if (path.extname(storedFilePath).toLowerCase() === '.json') {
    return parseMigrationSource({ sourceFormat: 'JSON', fileBuffer: buf });
  }
  if (sourceFormat === 'EXCEL') {
    return parseMigrationSource({ sourceFormat: 'EXCEL', fileBuffer: buf });
  }
  if (sourceFormat === 'CSV') {
    return parseMigrationSource({ sourceFormat: 'CSV', fileBuffer: buf });
  }
  if (sourceFormat === 'SQL') {
    return parseMigrationSource({ sourceFormat: 'SQL', fileBuffer: buf });
  }
  return parseMigrationSource({ sourceFormat: 'JSON', fileBuffer: buf });
}

function applyFieldMapping(rawRow, fieldMapping) {
  if (!fieldMapping || Object.keys(fieldMapping).length === 0) {
    return { ...rawRow };
  }
  const mapped = {};
  for (const [targetField, sourceColumn] of Object.entries(fieldMapping)) {
    if (sourceColumn && Object.prototype.hasOwnProperty.call(rawRow, sourceColumn)) {
      mapped[targetField] = rawRow[sourceColumn];
    } else if (Object.prototype.hasOwnProperty.call(rawRow, targetField)) {
      mapped[targetField] = rawRow[targetField];
    }
  }
  return mapped;
}

module.exports = {
  parseMigrationSource,
  saveMigrationSourceFile,
  loadStoredMigrationRows,
  applyFieldMapping
};
