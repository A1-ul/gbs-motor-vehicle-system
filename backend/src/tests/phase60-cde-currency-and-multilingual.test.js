'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 60 — CDE Phase 12: Global Currency Management & Multilingual Services', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  let ownerToken;
  let tenantId;
  let invoiceId;
  let createdRateIds = [];
  let frLegalTranslationId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;

    // Create a tenant + GHS invoice to prove exchange rate updates NEVER mutate historical invoices
    const apply = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-nsms',
        organizationName: 'Accra International Academy P60',
        organizationCategory: 'SCHOOL_SHS',
        country: 'Ghana',
        city: 'Accra',
        registeredAddress: 'Airport Residential Area, Accra',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Kofi Annan-Demo',
        adminEmail: `kofi.p60.${crypto.randomBytes(3).toString('hex')}@academy.gh`
      });
    expect(apply.status).toBe(201);
    tenantId = apply.body.tenant.id;

    const plans = await request(app)
      .get('/api/v1/central-control/billing/plans?systemId=gbs-nsms')
      .set('Authorization', `Bearer ${ownerToken}`);
    const shsPlan = plans.body.plans.find((p) => p.plan_code === 'NSMS_SHS_PER_STUDENT' && p.status === 'APPROVED');
    expect(shsPlan).toBeTruthy();

    const agr = await request(app)
      .post('/api/v1/central-control/billing/agreements')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ tenantId, planId: shsPlan.id, contractedQuantity: 100 });
    expect(agr.status).toBe(201);

    const inv = await request(app)
      .post('/api/v1/central-control/billing/invoices')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ agreementId: agr.body.agreement.id, dueDays: 14 });
    expect(inv.status).toBe(201);
    invoiceId = inv.body.invoice.id;
  });

  afterAll(async () => {
    if (createdRateIds.length > 0) {
      await query('DELETE FROM cde_exchange_rates WHERE id = ANY($1::uuid[])', [createdRateIds]).catch(() => {});
    }
    if (frLegalTranslationId) {
      await query('DELETE FROM cde_translations WHERE id = $1', [frLegalTranslationId]).catch(() => {});
    }
    if (tenantId) {
      await query('DELETE FROM cde_tenant_locale_preferences WHERE global_tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM cde_global_invoices WHERE global_tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM cde_tenant_pricing_agreements WHERE global_tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM cde_global_tenants WHERE id = $1', [tenantId]).catch(() => {});
    }
    await query("DELETE FROM cde_currencies WHERE currency_code = 'JPY'").catch(() => {});
    await closePool();
  });

  test('Supports GHS/NGN/USD/GBP/EUR/CAD + custom currencies, maintains historical exchange rates, separates conversion from settlement & preserves historical invoice immutability', async () => {
    // 1. Seeded international currencies verified
    const curRes = await request(app).get('/api/v1/central-control/localization/currencies');
    expect(curRes.status).toBe(200);
    const codes = curRes.body.currencies.map((c) => c.currency_code);
    for (const reqCode of ['GHS', 'NGN', 'USD', 'GBP', 'EUR', 'CAD']) {
      expect(codes).toContain(reqCode);
    }

    // Add additional international currency (JPY)
    const addJpy = await request(app)
      .post('/api/v1/central-control/localization/currencies')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ currencyCode: 'JPY', currencyName: 'Japanese Yen', symbol: '¥', minorUnitDecimals: 0, defaultLocale: 'ja-JP' });
    expect(addJpy.status).toBe(201);

    // Truthful FX provider status
    const fxStatus = await request(app)
      .get('/api/v1/central-control/localization/fx/provider-status')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(fxStatus.status).toBe(200);
    expect(fxStatus.body.fxProvider.status).toBe('UNCONFIGURED');

    // 2. Record two historical USD -> GHS rates (t1=14.50, t2=16.00)
    const t1 = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    const t2 = new Date(Date.now() - 1 * 3600 * 1000).toISOString();

    const r1 = await request(app)
      .post('/api/v1/central-control/localization/fx/rates')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ baseCurrency: 'USD', targetCurrency: 'GHS', rate: 14.5, rateSource: 'BANK_OF_GHANA', retrievedAt: t1, validHours: 72 });
    expect(r1.status).toBe(201);
    expect(r1.body.historicalInvoicesPreserved).toBe(true);
    createdRateIds.push(r1.body.exchangeRate.id);

    const r2 = await request(app)
      .post('/api/v1/central-control/localization/fx/rates')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ baseCurrency: 'USD', targetCurrency: 'GHS', rate: 16.0, rateSource: 'BANK_OF_GHANA', retrievedAt: t2, validHours: 72 });
    expect(r2.status).toBe(201);
    createdRateIds.push(r2.body.exchangeRate.id);

    // Historical as-of lookup uses 14.50; latest lookup uses 16.00
    const histConv = await request(app)
      .post('/api/v1/central-control/localization/fx/convert')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ amount: 100, fromCurrency: 'USD', toCurrency: 'GHS', asOfTimestamp: new Date(Date.now() - 24 * 3600 * 1000).toISOString() });
    expect(histConv.status).toBe(200);
    expect(histConv.body.conversion.convertedAmount).toBe(1450);
    expect(histConv.body.conversion.conversionPurpose).toBe('INDICATIVE_CONVERSION_SEPARATE_FROM_SETTLEMENT');

    const latestConv = await request(app)
      .post('/api/v1/central-control/localization/fx/convert')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ amount: 100, fromCurrency: 'USD', toCurrency: 'GHS' });
    expect(latestConv.status).toBe(200);
    expect(latestConv.body.conversion.convertedAmount).toBe(1600);

    // 3. Historical GHS invoice (1000.00 GHS) stays 100% immutable even after FX changes, with separate indicative USD display
    const auditRes = await request(app)
      .get(`/api/v1/central-control/localization/fx/invoice-audit/${invoiceId}?displayCurrency=USD`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.audit.originalContractualCurrency).toBe('GHS');
    expect(auditRes.body.audit.originalTotalAmount).toBe(1000);
    expect(auditRes.body.audit.contractualObligationPreserved).toBe(true);
    expect(auditRes.body.audit.indicativeDisplayConversion.targetCurrency).toBe('USD');
    expect(auditRes.body.audit.indicativeDisplayConversion.convertedAmount).toBe(62.5);
  });

  test('Protects legal/financial wording from unverified automatic translation, enforces verified en-GH fallback, and supports tenant locale preferences & regional formatting', async () => {
    // 1. Language packs verified (incl. RTL ar-SA)
    const langRes = await request(app).get('/api/v1/central-control/localization/languages?approvedOnly=true');
    expect(langRes.status).toBe(200);
    const ar = langRes.body.languages.find((l) => l.language_code === 'ar-SA');
    expect(ar.direction).toBe('rtl');

    // 2. Attempting to auto-approve an auto-translated FINANCIAL clause MUST fail (409)
    const badAuto = await request(app)
      .post('/api/v1/central-control/localization/translations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        languageCode: 'fr-FR',
        translationKey: 'legal.invoice_binding_clause',
        translatedText: 'Traduction automatique non vérifiée de la clause fiscale.',
        domainCategory: 'FINANCIAL',
        isLegalOrFinancial: true,
        translatedByAuto: true,
        autoApprove: true
      });
    expect(badAuto.status).toBe(409);
    expect(badAuto.body.error.code).toBe('LEGAL_FINANCIAL_AUTO_TRANSLATION_FORBIDDEN');

    // 3. Submitting auto-translated legal wording without autoApprove puts it in PENDING_HUMAN_LEGAL_REVIEW
    const pendingRes = await request(app)
      .post('/api/v1/central-control/localization/translations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        languageCode: 'fr-FR',
        translationKey: 'legal.invoice_binding_clause',
        translatedText: 'Cette facture est juridiquement contraignante dans la devise contractuelle originale.',
        domainCategory: 'FINANCIAL',
        isLegalOrFinancial: true,
        translatedByAuto: true,
        autoApprove: false
      });
    expect(pendingRes.status).toBe(201);
    expect(pendingRes.body.requiresHumanLegalReview).toBe(true);
    frLegalTranslationId = pendingRes.body.translation.id;

    // 4. Resolving fr-FR serves approved French UI text, but FALLS BACK to verified en-GH for unreviewed legal wording!
    const resolveBefore = await request(app)
      .get('/api/v1/central-control/localization/translations/fr-FR?keys=nav.dashboard,legal.invoice_binding_clause');
    expect(resolveBefore.status).toBe(200);
    expect(resolveBefore.body.translations['nav.dashboard'].text).toBe('Tableau de bord');
    expect(resolveBefore.body.translations['nav.dashboard'].fallbackApplied).toBe(false);
    expect(resolveBefore.body.translations['legal.invoice_binding_clause'].languageUsed).toBe('en-GH');
    expect(resolveBefore.body.translations['legal.invoice_binding_clause'].fallbackApplied).toBe(true);
    expect(resolveBefore.body.translations['legal.invoice_binding_clause'].fallbackReason).toBe('PROTECTED_LEGAL_FINANCIAL_WORDING_AWAITING_HUMAN_REVIEW');

    // 5. After human legal approval, fr-FR serves the verified French financial clause
    const approveRes = await request(app)
      .post(`/api/v1/central-control/localization/translations/${frLegalTranslationId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(approveRes.status).toBe(200);

    const resolveAfter = await request(app)
      .get('/api/v1/central-control/localization/translations/fr-FR?keys=legal.invoice_binding_clause');
    expect(resolveAfter.body.translations['legal.invoice_binding_clause'].languageUsed).toBe('fr-FR');
    expect(resolveAfter.body.translations['legal.invoice_binding_clause'].fallbackApplied).toBe(false);

    // 6. Tenant locale preference + regional date/number/currency formatting
    const setPref = await request(app)
      .put(`/api/v1/central-control/localization/tenants/${tenantId}/locale`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ languageCode: 'fr-FR', billingCurrency: 'GHS', displayCurrency: 'EUR', timezone: 'Africa/Accra' });
    expect(setPref.status).toBe(200);
    expect(setPref.body.preferences.language_code).toBe('fr-FR');

    const fmt = await request(app)
      .post('/api/v1/central-control/localization/format-regional')
      .send({ locale: 'en-GH', currency: 'GHS', amount: 12500.5, isoDate: '2026-12-22T12:00:00.000Z' });
    expect(fmt.status).toBe(200);
    expect(fmt.body.formatted.formattedNumber).toContain('12,500.5');
    expect(fmt.body.formatted.formattedDate).toContain('2026');
  });
});
