'use strict';

const currencyService = require('./cde-currency.service');
const multilingualService = require('./cde-multilingual.service');

async function fxProviderStatus(req, res, next) {
  try {
    res.json({ success: true, fxProvider: currencyService.getFxProviderStatus() });
  } catch (err) {
    next(err);
  }
}

async function listCurrencies(req, res, next) {
  try {
    const currencies = await currencyService.listCurrencies({ activeOnly: req.query.all !== 'true' });
    res.json({ success: true, total: currencies.length, currencies });
  } catch (err) {
    next(err);
  }
}

async function addCurrency(req, res, next) {
  try {
    const data = await currencyService.addCurrency(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listRates(req, res, next) {
  try {
    const rates = await currencyService.listExchangeRates({
      baseCurrency: req.query.base || null,
      targetCurrency: req.query.target || null,
      limit: req.query.limit || 100
    });
    res.json({ success: true, total: rates.length, rates });
  } catch (err) {
    next(err);
  }
}

async function recordRate(req, res, next) {
  try {
    const data = await currencyService.recordExchangeRate(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function convert(req, res, next) {
  try {
    const conversion = await currencyService.convertCurrencyAmount(req.body);
    res.json({ success: true, conversion });
  } catch (err) {
    next(err);
  }
}

async function invoiceCurrencyAudit(req, res, next) {
  try {
    const audit = await currencyService.getInvoiceCurrencyAudit(req.params.invoiceId, {
      displayCurrency: req.query.displayCurrency || null
    });
    res.json({ success: true, audit });
  } catch (err) {
    next(err);
  }
}

async function listLanguages(req, res, next) {
  try {
    const languages = await multilingualService.listLanguagePacks({ approvedOnly: req.query.approvedOnly === 'true' });
    res.json({ success: true, total: languages.length, languages });
  } catch (err) {
    next(err);
  }
}

async function upsertLanguage(req, res, next) {
  try {
    const data = await multilingualService.upsertLanguagePack(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function upsertTranslation(req, res, next) {
  try {
    const data = await multilingualService.upsertTranslation(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function approveTranslation(req, res, next) {
  try {
    const data = await multilingualService.approveLegalTranslation(req.centralDev, req.params.translationId, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function resolveTranslations(req, res, next) {
  try {
    const keys = req.query.keys ? String(req.query.keys).split(',').map((s) => s.trim()).filter(Boolean) : null;
    const data = await multilingualService.resolveTranslations(req.params.languageCode, keys);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getTenantLocale(req, res, next) {
  try {
    const data = await multilingualService.getTenantLocalePreferences(req.params.tenantId);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function setTenantLocale(req, res, next) {
  try {
    const data = await multilingualService.setTenantLocalePreferences(req.centralDev, req.params.tenantId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function formatRegional(req, res, next) {
  try {
    const formatted = multilingualService.formatRegionalDisplay(req.body);
    res.json({ success: true, formatted });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  fxProviderStatus,
  listCurrencies,
  addCurrency,
  listRates,
  recordRate,
  convert,
  invoiceCurrencyAudit,
  listLanguages,
  upsertLanguage,
  upsertTranslation,
  approveTranslation,
  resolveTranslations,
  getTenantLocale,
  setTenantLocale,
  formatRegional
};
