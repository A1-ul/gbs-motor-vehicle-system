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
    poolMax: Number.parseInt(process.env.PG_POOL_MAX || '20', 10)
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
      host: process.env.SMTP_HOST || '',
      port: Number.parseInt(process.env.SMTP_PORT || '587', 10),
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.SMTP_FROM || 'no-reply@gbs-uimdes.local'
    },
    sms: {
      configured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER),
      accountSid: process.env.TWILIO_ACCOUNT_SID || '',
      authToken: process.env.TWILIO_AUTH_TOKEN || '',
      fromNumber: process.env.TWILIO_FROM_NUMBER || ''
    },
    payments: {
      provider: process.env.PAYMENT_PROVIDER || 'stripe',
      configured: Boolean(process.env.STRIPE_SECRET_KEY || process.env.PAYSTACK_SECRET_KEY),
      stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
      stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
      paystackSecretKey: process.env.PAYSTACK_SECRET_KEY || ''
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
    warnings.push('Twilio SMS credentials not configured — SMS adapter will truthfully report UNCONFIGURED.');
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
      smtp: config.integrations.smtp.configured ? 'CONFIGURED' : 'UNCONFIGURED',
      sms: config.integrations.sms.configured ? 'CONFIGURED' : 'UNCONFIGURED',
      payments: config.integrations.payments.configured ? 'CONFIGURED' : 'UNCONFIGURED',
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
