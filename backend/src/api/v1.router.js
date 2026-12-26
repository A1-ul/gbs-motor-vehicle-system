'use strict';

const express = require('express');
const monitoringRoutes = require('../monitoring/monitoring.routes');
const authRoutes = require('../authentication/auth.routes');
const usersRoutes = require('../users/users.routes');
const notificationRoutes = require('../notifications/notification.routes');
const auditRoutes = require('../audit/audit.routes');
const tenantRoutes = require('../tenants/tenant.routes');
const developerRoutes = require('../developer/developer.routes');
const devicesRoutes = require('../devices/devices.routes');
const machinesRoutes = require('../machines/machines.routes');
const anatomyRoutes = require('../anatomy/anatomy.routes');
const diagnosticsRoutes = require('../diagnostics/diagnostics.routes');
const heavyDutyRoutes = require('../heavy_duty/heavy-duty.routes');
const repairRoutes = require('../repair/repair.routes');
const partsRoutes = require('../parts/parts.routes');
const firmwareRoutes = require('../firmware/firmware.routes');
const reportsRoutes = require('../reports/reports.routes');
const maintenanceRoutes = require('../maintenance/maintenance.routes');
const consultationRoutes = require('../consultation/consultation.routes');
const migrationRoutes = require('../migration/migration.routes');
const guidesRoutes = require('../guides/guides.routes');
const demoRoutes = require('../demo/demo.routes');
const engineeringRoutes = require('../engineering/engineering.routes');
const mediaRoutes = require('../media/media.routes');
const aiDiagnosticsRoutes = require('../ai_diagnostics/ai-diagnostics.routes');
const aiVoiceRoutes = require('../ai_voice/ai-voice.routes');
const onboardingRoutes = require('../onboarding/onboarding.routes');
const centralControlRoutes = require('../central_control/central-control.routes');
const integrationAdapterRoutes = require('../integration_adapter/layer-b-adapter.routes');
const rcceRoutes = require('../rcce/rcce.routes');
const translatorRoutes = require('../localization/translator.routes');
const cctvRoutes = require('../cctv/cctv.routes');
const paymentRoutes = require('../payments/payment.routes');
const loginBackgroundRoutes = require('../login_background/login-background.routes');
const { MODULE_REGISTRY } = require('../config/constants');
const { config } = require('../config/env');

const router = express.Router();

router.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    system: config.appName,
    company: config.companyName,
    apiVersion: 'v1',
    moduleSystem: 'CommonJS',
    activeModules: MODULE_REGISTRY.filter((m) => m.status === 'ACTIVE'),
    totalRegisteredModules: MODULE_REGISTRY.length,
    healthEndpoint: `${config.apiPrefix}/health`
  });
});

router.use('/health', monitoringRoutes);
router.use('/auth', authRoutes);
router.use('/users', usersRoutes);
router.use('/notifications', notificationRoutes);
router.use('/audit', auditRoutes);
router.use('/tenants', tenantRoutes);
router.use('/devices', devicesRoutes);
router.use('/machines', machinesRoutes);
router.use('/anatomy', anatomyRoutes);
router.use('/diagnostics', diagnosticsRoutes);
router.use('/heavy-duty', heavyDutyRoutes);
router.use('/repair', repairRoutes);
router.use('/parts', partsRoutes);
router.use('/firmware', firmwareRoutes);
router.use('/reports', reportsRoutes);
router.use('/maintenance', maintenanceRoutes);
router.use('/consultations', consultationRoutes);
router.use('/migrations', migrationRoutes);
router.use('/guides', guidesRoutes);
router.use('/demo', demoRoutes);
router.use('/engineering', engineeringRoutes);
router.use('/media', mediaRoutes);
router.use('/ai-diagnostics', aiDiagnosticsRoutes);
router.use('/ai-voice', aiVoiceRoutes);
router.use('/onboarding', onboardingRoutes);
router.use('/rcce', rcceRoutes);
router.use('/translator', translatorRoutes);
router.use('/cctv', cctvRoutes);
router.use('/payments', paymentRoutes);
router.use('/login-background', loginBackgroundRoutes);
// Hidden Developer Control Center & Layer A Central Control Plane (excluded from tenant/public discovery payloads)
router.use('/dev-control', developerRoutes);
router.use('/central-control', centralControlRoutes);
// Layer B Signed Integration Adapter (independent zero-trust product adapter)
router.use('/integration-adapter', integrationAdapterRoutes);

module.exports = router;
