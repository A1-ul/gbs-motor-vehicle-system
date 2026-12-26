'use strict';

const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const isTest = NODE_ENV === 'test';

function parseOrigins(raw) {
  if (!raw || typeof raw !== 'string') {
    return ['http://localhost:5173', 'http://localhost:5000'];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

const config = {
  nodeEnv: NODE_ENV,
  isProduction: NODE_ENV === 'production',
  isTest,
  appName: process.env.APP_NAME || 'GBS UIMDES — Universal Intelligent Machine Diagnostic & Engineering System',
  companyName: process.env.COMPANY_NAME || 'GBS COMPANY OF MANAGEMENT SYSTEMS',
  port: Number.parseInt(process.env.PORT || '5000', 10),
  host: process.env.HOST || '0.0.0.0',
  apiPrefix: process.env.API_PREFIX || '/api/v1',
  corsOrigins: parseOrigins(process.env.CORS_ORIGINS),

  database: {
    url: isTest
      ? (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '')
      : (process.env.DATABASE_URL || ''),
    ssl: String(process.env.PG_SSL || 'false').toLowerCase() === 'true' ||
      /render\.com|neon\.tech|supabase\.co|supabase\.com|sslmode=require/i.test(isTest ? '' : (process.env.DATABASE_URL || '')),
    demoUrl: isTest
      ? (process.env.TEST_DEMO_DATABASE_URL || '')
      : (process.env.DEMO_DATABASE_URL || ''),
    demoSsl: String(process.env.PG_SSL || 'false').toLowerCase() === 'true' ||
      /render\.com|neon\.tech|supabase\.co|supabase\.com|sslmode=require/i.test(
        isTest ? (process.env.TEST_DEMO_DATABASE_URL || '') : (process.env.DEMO_DATABASE_URL || '')
      ),
    poolMax: Math.max(2, Math.min(100, Number.parseInt(process.env.PG_POOL_MAX || '15', 10) || 15)),
    poolMin: Math.max(0, Math.min(10, Number.parseInt(process.env.PG_POOL_MIN || (isTest ? '0' : '1'), 10) || 0)),
    demoPoolMax: Math.max(1, Math.min(30, Number.parseInt(process.env.PG_POOL_DEMO_MAX || '6', 10) || 6)),
    idleTimeoutMillis: Math.max(5000, Number.parseInt(process.env.PG_IDLE_TIMEOUT_MS || '30000', 10) || 30000),
    connectionTimeoutMillis: Math.max(2000, Number.parseInt(process.env.PG_CONN_TIMEOUT_MS || '10000', 10) || 10000),
    statementTimeoutMs: Math.max(5000, Number.parseInt(process.env.PG_STATEMENT_TIMEOUT_MS || '30000', 10) || 30000),
    maxUses: Math.max(100, Number.parseInt(process.env.PG_MAX_USES || '7500', 10) || 7500),
    slowQueryMs: Math.max(50, Number.parseInt(process.env.PG_SLOW_QUERY_MS || '500', 10) || 500),
    leakThresholdMs: Math.max(1000, Number.parseInt(process.env.PG_LEAK_THRESHOLD_MS || '15000', 10) || 15000),
    poolWarnPercent: Math.max(50, Math.min(94, Number.parseInt(process.env.PG_POOL_WARN_PCT || '80', 10) || 80)),
    poolCritPercent: Math.max(81, Math.min(100, Number.parseInt(process.env.PG_POOL_CRIT_PCT || '95', 10) || 95)),
    appInstanceCount: Math.max(1, Number.parseInt(process.env.APP_INSTANCE_COUNT || '1', 10) || 1),
    storageQuotaMB: Math.max(50, Number.parseInt(process.env.DB_STORAGE_QUOTA_MB || '512', 10) || 512)
  },

  redis: {
    url: process.env.REDIS_URL || ''
  },

  security: {
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET || '',
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || '',
    jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    developerJwtSecret: process.env.DEVELOPER_JWT_SECRET || '',
    encryptionKey: process.env.ENCRYPTION_KEY || '',
    bcryptRounds: Number.parseInt(process.env.BCRYPT_ROUNDS || '12', 10)
  },

  developer: {
    email: process.env.DEVELOPER_EMAIL || 'gabosei48@gmail.com',
    initialPassword: process.env.DEVELOPER_INITIAL_PASSWORD || '',
    totpIssuer: process.env.DEVELOPER_TOTP_ISSUER || 'GBS-UIMDES-DEV-CONTROL'
  },

  integrations: {
    smtp: {
      configured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
      provider: /gmail\.com/i.test(process.env.SMTP_HOST || '') ? 'gmail_smtp' : 'smtp',
      host: process.env.SMTP_HOST || '',
      port: Number.parseInt(process.env.SMTP_PORT || '587', 10),
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@gbs-uimdes.local'
    },
    sms: {
      provider: process.env.SMS_PROVIDER || (process.env.ARKESEL_API_KEY ? 'arkesel' : (process.env.TWILIO_ACCOUNT_SID ? 'twilio' : 'arkesel')),
      configured: Boolean(
        process.env.ARKESEL_API_KEY ||
        (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER)
      ),
      arkeselConfigured: Boolean(process.env.ARKESEL_API_KEY),
      arkeselApiKey: process.env.ARKESEL_API_KEY || '',
      arkeselSenderId: process.env.ARKESEL_SENDER_ID || 'GBS-UIMDES',
      twilioConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER),
      accountSid: process.env.TWILIO_ACCOUNT_SID || '',
      authToken: process.env.TWILIO_AUTH_TOKEN || '',
      fromNumber: process.env.TWILIO_FROM_NUMBER || ''
    },
    payments: {
      provider: process.env.PAYMENT_PROVIDER || (process.env.PAYSTACK_SECRET_KEY ? 'paystack' : (process.env.HUBTEL_CLIENT_ID ? 'hubtel' : (process.env.STRIPE_SECRET_KEY ? 'stripe' : 'paystack'))),
      configured: Boolean(
        process.env.PAYSTACK_SECRET_KEY ||
        process.env.STRIPE_SECRET_KEY ||
        (process.env.HUBTEL_CLIENT_ID && process.env.HUBTEL_CLIENT_SECRET) ||
        (process.env.MTN_MOMO_SUBSCRIPTION_KEY && process.env.MTN_MOMO_API_USER)
      ),
      paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY),
      paystackSecretKey: process.env.PAYSTACK_SECRET_KEY || '',
      paystackPublicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
      paystackCurrency: (process.env.PAYSTACK_CURRENCY || 'GHS').toUpperCase(),
      paystackUsdToGhsRate: Number.parseFloat(process.env.PAYSTACK_USD_TO_GHS_RATE || '15.0'),
      paystackCallbackUrl: process.env.PAYSTACK_CALLBACK_URL || '',
      hubtelConfigured: Boolean(process.env.HUBTEL_CLIENT_ID && process.env.HUBTEL_CLIENT_SECRET && process.env.HUBTEL_MERCHANT_ACCOUNT),
      hubtelClientId: process.env.HUBTEL_CLIENT_ID || '',
      hubtelClientSecret: process.env.HUBTEL_CLIENT_SECRET || '',
      hubtelMerchantAccount: process.env.HUBTEL_MERCHANT_ACCOUNT || '',
      mtnMomoConfigured: Boolean(process.env.MTN_MOMO_SUBSCRIPTION_KEY && process.env.MTN_MOMO_API_USER),
      mtnMomoEnvironment: process.env.MTN_MOMO_TARGET_ENVIRONMENT || 'sandbox',
      agentMomoNumber: process.env.GBS_AGENT_MOMO_NUMBER || '0554594193',
      agentMomoName: process.env.GBS_AGENT_MOMO_NAME || 'Gabriel Kubi Osei-Appiah',
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
      stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
      stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
      webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET || process.env.STRIPE_WEBHOOK_SECRET || ''
    },
    maps: {
      provider: process.env.GOOGLE_MAPS_API_KEY ? 'google_maps' : 'openstreetmap_leaflet',
      googleMapsConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY)
    },
    hardware: {
      defaultMode: process.env.HARDWARE_DEFAULT_MODE || 'READ_ONLY',
      bridgePort: process.env.HARDWARE_BRIDGE_PORT || '',
      physicalAdapterConfigured: Boolean(process.env.HARDWARE_BRIDGE_PORT)
    },
    ai: {
      provider: 'gemini',
      configured: Boolean(process.env.GEMINI_API_KEY),
      apiKey: process.env.GEMINI_API_KEY || '',
      model: process.env.GEMINI_MODEL || 'gemini-2.5-flash'
    },
    mediaStorage: {
      backend: process.env.S3_BUCKET ? 'S3_COMPATIBLE_OBJECT_STORE' : 'POSTGRESQL_PERSISTENT_BLOB',
      persistentAcrossRedeploys: true
    }
  }
};

function validateEnvironment() {
  const errors = [];
  const warnings = [];

  if (!config.database.url) {
    errors.push('DATABASE_URL is required (PostgreSQL is the authoritative database).');
  }
  if (!config.security.jwtAccessSecret || config.security.jwtAccessSecret.length < 32) {
    errors.push('JWT_ACCESS_SECRET must be configured with at least 32 characters.');
  }
  if (!config.security.jwtRefreshSecret || config.security.jwtRefreshSecret.length < 32) {
    errors.push('JWT_REFRESH_SECRET must be configured with at least 32 characters.');
  }
  if (!config.security.developerJwtSecret || config.security.developerJwtSecret.length < 32) {
    errors.push('DEVELOPER_JWT_SECRET must be configured with at least 32 characters.');
  }
  if (!config.security.encryptionKey || config.security.encryptionKey.length < 32) {
    errors.push('ENCRYPTION_KEY must be configured with at least 32 characters.');
  }
  if (config.integrations.hardware.defaultMode !== 'READ_ONLY') {
    errors.push('HARDWARE_DEFAULT_MODE must be READ_ONLY per GBS safety policy.');
  }

  if (!config.redis.url) {
    warnings.push('REDIS_URL not configured — BullMQ Redis queues will report UNCONFIGURED.');
  }
  if (!config.integrations.smtp.configured) {
    warnings.push('SMTP credentials not configured — email adapter will truthfully report UNCONFIGURED.');
  }
  if (!config.integrations.sms.configured) {
    warnings.push('SMS provider credentials (Arkesel or Twilio) not configured — SMS adapter will truthfully report UNCONFIGURED.');
  }
  if (!config.integrations.payments.configured) {
    warnings.push('Payment gateway keys not configured — billing checkout will truthfully report UNCONFIGURED.');
  }
  if (!config.integrations.hardware.physicalAdapterConfigured) {
    warnings.push('No physical VCI hardware bridge port configured — hardware interface will truthfully report AWAITING_HARDWARE_INTERFACE.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

function getSafeConfigSummary() {
  return {
    appName: config.appName,
    companyName: config.companyName,
    nodeEnv: config.nodeEnv,
    port: config.port,
    apiPrefix: config.apiPrefix,
    moduleSystem: 'CommonJS',
    corsOriginsCount: config.corsOrigins.length,
    databaseConfigured: Boolean(config.database.url),
    databaseSsl: config.database.ssl,
    databasePoolMax: config.database.poolMax,
    demoPoolMax: config.database.demoPoolMax,
    appInstanceCount: config.database.appInstanceCount,
    demoDatabaseConfigured: Boolean(config.database.demoUrl && config.database.demoUrl !== config.database.url),
    redisConfigured: Boolean(config.redis.url),
    jwtSecretsConfigured: Boolean(
      config.security.jwtAccessSecret.length >= 32 &&
      config.security.jwtRefreshSecret.length >= 32 &&
      config.security.developerJwtSecret.length >= 32
    ),
    encryptionKeyConfigured: config.security.encryptionKey.length >= 32,
    hardwareDefaultMode: config.integrations.hardware.defaultMode,
    externalIntegrations: {
      smtp: config.integrations.smtp.configured ? `CONFIGURED(${config.integrations.smtp.provider})` : 'UNCONFIGURED',
      sms: config.integrations.sms.configured ? `CONFIGURED(${config.integrations.sms.provider})` : 'UNCONFIGURED',
      payments: config.integrations.payments.configured ? `CONFIGURED(${config.integrations.payments.provider})` : 'UNCONFIGURED',
      maps: config.integrations.maps.provider,
      aiVisualAudio: config.integrations.ai.configured ? `GEMINI_CONFIGURED(${config.integrations.ai.model})` : 'PRELIMINARY_AWAITING_GEMINI_KEY',
      mediaStorage: config.integrations.mediaStorage.backend,
      physicalHardwareBridge: config.integrations.hardware.physicalAdapterConfigured
        ? 'CONFIGURED'
        : 'AWAITING_HARDWARE_INTERFACE'
    }
  };
}

module.exports = {
  config,
  validateEnvironment,
  getSafeConfigSummary
};
