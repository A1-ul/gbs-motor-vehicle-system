'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-communications.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const publishPolicySchema = z.object({
  category: z.enum([
    'SUBSCRIPTION_POLICY', 'PAYMENT_REMINDER', 'OVERDUE_PAYMENT_NOTICE', 'SUSPENSION_NOTICE',
    'LICENSE_EXPIRATION', 'MAINTENANCE_NOTICE', 'SECURITY_ANNOUNCEMENT', 'NEW_FEATURES', 'REGULATORY_NOTICE'
  ]),
  title: z.string().min(3).max(220),
  bodyText: z.string().min(10).max(15000),
  versionNumber: z.number().int().min(1).optional().default(1),
  targetScope: z.enum(['ONE_TENANT', 'SELECTED_TENANTS', 'ONE_SYSTEM', 'MULTIPLE_SYSTEMS', 'ALL_AUTHORIZED_TENANTS']),
  targetSystemIds: z.array(z.string()).optional(),
  targetTenantIds: z.array(z.string().uuid()).optional(),
  requiresAcknowledgement: z.boolean().optional().default(true),
  effectiveDate: z.string().optional().nullable(),
  reviewDate: z.string().optional().nullable()
});

const ackPolicySchema = z.object({
  acknowledgedByEmail: z.string().email(),
  note: z.string().max(400).optional()
});

const gmailConnectSchema = z.object({
  googleEmail: z.string().email().optional(),
  oauthRefreshToken: z.string().min(12).max(2048).optional(),
  scopes: z.array(z.string()).optional(),
  allowTenantSharedLogin: z.boolean().optional()
}).passthrough();

const notificationSchema = z.object({
  category: z.enum([
    'SECURITY_ALERT', 'LOGIN_NOTIFICATION', 'TENANT_REGISTRATION', 'APPROVAL_NOTIFICATION',
    'PAYMENT_NOTIFICATION', 'SUBSCRIPTION_REMINDER', 'LICENSE_EXPIRATION', 'INCIDENT_REPORT',
    'DEVELOPER_COMMUNICATION', 'SYSTEM_HEALTH'
  ]),
  severity: z.enum(['INFO', 'WARNING', 'HIGH', 'CRITICAL']).optional().default('INFO'),
  systemId: z.string().max(80).optional().nullable(),
  tenantId: z.string().uuid().optional().nullable(),
  recipientEmail: z.string().email(),
  subject: z.string().min(3).max(240),
  messageBody: z.string().min(3).max(10000),
  deliveryChannel: z.enum(['IN_APP_PORTAL', 'GMAIL_OAUTH_RELAY', 'BOTH']).optional().default('IN_APP_PORTAL'),
  metadata: z.record(z.string(), z.any()).optional()
});

// Tenant-facing policy inbox & acknowledgement
router.get('/policies/tenant/:tenantCode', controller.tenantPolicies);
router.post('/policies/:policyId/acknowledge/:tenantCode', validateRequest(ackPolicySchema), controller.acknowledgePolicy);

// Protected Central Developer Policy, Notification & Gmail OAuth Management
router.use(authenticateCentralDeveloper);

router.get('/policies', controller.listPolicies);
router.get('/policies/:policyId', controller.getPolicy);
router.post('/policies', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'BILLING_ADMIN', 'SECURITY_ADMIN']), validateRequest(publishPolicySchema), controller.publishPolicy);

router.get('/notifications', controller.listNotifications);
router.post('/notifications', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'BILLING_ADMIN', 'SECURITY_ADMIN']), validateRequest(notificationSchema), controller.sendNotification);

router.get('/gmail-oauth/status', controller.gmailStatus);
router.post('/gmail-oauth/connect', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), validateRequest(gmailConnectSchema), controller.gmailConnect);
router.post('/gmail-oauth/revoke', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), controller.gmailRevoke);

module.exports = router;
