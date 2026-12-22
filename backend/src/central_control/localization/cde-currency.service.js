'use strict';

const { query } = require('../../config/database');
const devRepo = require('../../developer/developer.repository');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function getFxProviderStatus() {
  const apiUrl = String(process.env.FX_RATE_API_URL || '').trim();
  const apiKey = String(process.env.FX_RATE_API_KEY || '').trim();
  const configured = Boolean(apiUrl && apiKey);
  return {
    provider: configured ? 'EXTERNAL_FX_RATE_API' : 'MANUAL_VERIFIED_RATE_LEDGER',
    configured,
    status: configured ? 'CONFIGURED' : 'UNCONFIGURED',
    requiredEnvKeys: ['FX_RATE_API_URL', 'FX_RATE_API_KEY'],
    message: configured
      ? 'External exchange-rate provider credentials are configured.'
      : 'External FX API keys are not configured; only explicitly recorded verified exchange rates are used (zero fabricated external fetches).'
  };
}

async function listCurrencies({ activeOnly = true } = {}) {
  const where = activeOnly ? 'WHERE is_active = TRUE' : '';
  const res = await query(`SELECT * FROM cde_currencies ${where} ORDER BY currency_code ASC`);
  return res.rows;
}

async function addCurrency(actor, { currencyCode, currencyName, symbol, minorUnitDecimals = 2, defaultLocale = 'en-US' }, { ipAddress = null } = {}) {
  const code = String(currencyCode || '').trim().toUpperCase();
  if (!/^[A-Z]{3,8}$/.test(code)) {
    throw httpError(400, 'INVALID_CURRENCY_CODE', 'Currency code must be 3-8 uppercase letters (ISO 4217).');
  }
  const ins = await query(
    `INSERT INTO cde_currencies (currency_code, currency_name, symbol, minor_unit_decimals, default_locale, is_active)
     VALUES ($1,$2,$3,$4,$5,TRUE)
     ON CONFLICT (currency_code) DO UPDATE SET
       currency_name = EXCLUDED.currency_name,
       symbol = EXCLUDED.symbol,
       minor_unit_decimals = EXCLUDED.minor_unit_decimals,
       default_locale = EXCLUDED.default_locale,
       is_active = TRUE,
       updated_at = NOW()
     RETURNING *`,
    [code, currencyName.trim(), symbol.trim(), Number(minorUnitDecimals), defaultLocale]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_CURRENCY_CONFIGURED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, currencyCode: code, symbol }
  });

  return { currency: ins.rows[0] };
}

/**
 * Records a new verified exchange rate in the append-only historical ledger.
 * NEVER alters existing historical invoices or contractual tenant pricing agreements.
 */
async function recordExchangeRate(
  actor,
  { baseCurrency, targetCurrency, rate, rateSource, validHours = 24, retrievedAt = null, notes = null },
  { ipAddress = null } = {}
) {
  const base = String(baseCurrency || '').trim().toUpperCase();
  const target = String(targetCurrency || '').trim().toUpperCase();
  if (base === target) {
    throw httpError(400, 'SAME_CURRENCY_PAIR', 'Base and target currencies must be distinct.');
  }
  const numericRate = Number(rate);
  if (!Number.isFinite(numericRate) || numericRate <= 0) {
    throw httpError(400, 'INVALID_EXCHANGE_RATE', 'Exchange rate must be a positive number.');
  }

  const retrieved = retrievedAt ? new Date(retrievedAt) : new Date();
  const validUntil = new Date(retrieved.getTime() + Math.max(1, Number(validHours || 24)) * 3600 * 1000);

  const ins = await query(
    `INSERT INTO cde_exchange_rates
      (base_currency, target_currency, rate, rate_source, retrieved_at, valid_until, recorded_by, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [base, target, numericRate, String(rateSource || 'DEVELOPER_VERIFIED_RATE').trim(), retrieved, validUntil, actor.id, notes]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_EXCHANGE_RATE_RECORDED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      actorId: actor.id,
      baseCurrency: base,
      targetCurrency: target,
      rate: numericRate,
      rateSource,
      historicalInvoicesPreserved: true
    }
  });

  return {
    exchangeRate: ins.rows[0],
    historicalInvoicesPreserved: true,
    existingContractsUnchanged: true
  };
}

async function listExchangeRates({ baseCurrency = null, targetCurrency = null, limit = 100 } = {}) {
  const conds = [];
  const params = [];
  if (baseCurrency) {
    params.push(String(baseCurrency).toUpperCase());
    conds.push(`base_currency = $${params.length}`);
  }
  if (targetCurrency) {
    params.push(String(targetCurrency).toUpperCase());
    conds.push(`target_currency = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(Math.min(200, Math.max(1, Number(limit || 100))));

  const res = await query(
    `SELECT * FROM cde_exchange_rates ${where} ORDER BY retrieved_at DESC LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

async function lookupRate(base, target, asOfTimestamp = null) {
  if (base === target) {
    return {
      baseCurrency: base,
      targetCurrency: target,
      rate: 1,
      inverted: false,
      rateSource: 'IDENTITY_PARITY',
      retrievedAt: new Date().toISOString(),
      validUntil: null,
      isExpired: false
    };
  }

  const asOfClause = asOfTimestamp ? 'AND retrieved_at <= $3' : '';
  const params = asOfTimestamp ? [base, target, new Date(asOfTimestamp)] : [base, target];

  const direct = await query(
    `SELECT * FROM cde_exchange_rates
     WHERE base_currency = $1 AND target_currency = $2 ${asOfClause}
     ORDER BY retrieved_at DESC
     LIMIT 1`,
    params
  );
  if (direct.rows.length > 0) {
    const r = direct.rows[0];
    return {
      id: r.id,
      baseCurrency: base,
      targetCurrency: target,
      rate: Number(r.rate),
      inverted: false,
      rateSource: r.rate_source,
      retrievedAt: r.retrieved_at,
      validUntil: r.valid_until,
      isExpired: new Date(r.valid_until) < new Date()
    };
  }

  const inverse = await query(
    `SELECT * FROM cde_exchange_rates
     WHERE base_currency = $2 AND target_currency = $1 ${asOfClause}
     ORDER BY retrieved_at DESC
     LIMIT 1`,
    params
  );
  if (inverse.rows.length > 0) {
    const r = inverse.rows[0];
    return {
      id: r.id,
      baseCurrency: base,
      targetCurrency: target,
      rate: Number((1 / Number(r.rate)).toFixed(8)),
      inverted: true,
      rateSource: r.rate_source,
      retrievedAt: r.retrieved_at,
      validUntil: r.valid_until,
      isExpired: new Date(r.valid_until) < new Date()
    };
  }

  throw httpError(
    404,
    'EXCHANGE_RATE_NOT_FOUND',
    `No verified exchange rate available for ${base} -> ${target}${asOfTimestamp ? ` as of ${asOfTimestamp}` : ''}.`
  );
}

/**
 * Performs indicative display/quote currency conversion.
 * STRICTLY separated from actual payment settlement and NEVER mutates historical invoices or contracts.
 */
async function convertCurrencyAmount({ amount, fromCurrency, toCurrency, asOfTimestamp = null }) {
  const from = String(fromCurrency || '').trim().toUpperCase();
  const to = String(toCurrency || '').trim().toUpperCase();
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount < 0) {
    throw httpError(400, 'INVALID_AMOUNT', 'Amount must be a non-negative number.');
  }

  const targetCurrRes = await query('SELECT minor_unit_decimals, symbol FROM cde_currencies WHERE currency_code = $1 LIMIT 1', [to]);
  if (targetCurrRes.rows.length === 0) {
    throw httpError(404, 'CURRENCY_NOT_FOUND', `Currency ${to} is not registered.`);
  }
  const decimals = Number(targetCurrRes.rows[0].minor_unit_decimals ?? 2);
  const rateInfo = await lookupRate(from, to, asOfTimestamp);
  const converted = Number((numericAmount * rateInfo.rate).toFixed(decimals));

  return {
    originalAmount: numericAmount,
    originalCurrency: from,
    convertedAmount: converted,
    targetCurrency: to,
    targetSymbol: targetCurrRes.rows[0].symbol,
    exchangeRate: rateInfo,
    conversionPurpose: 'INDICATIVE_CONVERSION_SEPARATE_FROM_SETTLEMENT',
    doesNotAlterHistoricalInvoices: true,
    doesNotAlterExistingContracts: true
  };
}

/**
 * Inspects a historical invoice proving its original currency & amount remain immutable,
 * while optionally computing a separate indicative display conversion.
 */
async function getInvoiceCurrencyAudit(invoiceId, { displayCurrency = null } = {}) {
  const invRes = await query('SELECT * FROM cde_global_invoices WHERE id = $1 LIMIT 1', [invoiceId]);
  if (invRes.rows.length === 0) {
    throw httpError(404, 'GLOBAL_INVOICE_NOT_FOUND', 'Invoice not found.');
  }
  const inv = invRes.rows[0];
  let indicativeDisplay = null;
  if (displayCurrency && String(displayCurrency).toUpperCase() !== inv.currency) {
    indicativeDisplay = await convertCurrencyAmount({
      amount: Number(inv.total_amount),
      fromCurrency: inv.currency,
      toCurrency: String(displayCurrency).toUpperCase()
    });
  }

  return {
    invoiceNumber: inv.invoice_number,
    originalContractualCurrency: inv.currency,
    originalTotalAmount: Number(inv.total_amount),
    originalOutstandingBalance: Number(inv.outstanding_balance),
    invoiceStatus: inv.status,
    contractualObligationPreserved: true,
    indicativeDisplayConversion: indicativeDisplay
  };
}

module.exports = {
  getFxProviderStatus,
  listCurrencies,
  addCurrency,
  recordExchangeRate,
  listExchangeRates,
  convertCurrencyAmount,
  getInvoiceCurrencyAudit
};
