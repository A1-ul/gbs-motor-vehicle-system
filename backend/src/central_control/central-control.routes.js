'use strict';

const express = require('express');
const identityRoutes = require('./identity/cde-identity.routes');
const verificationRoutes = require('./verification/cde-verification.routes');
const governanceRoutes = require('./governance/cde-governance.routes');
const registryRoutes = require('./registry/cde-registry.routes');
const globalTenantsRoutes = require('./tenants/cde-global-tenants.routes');
const commandsRoutes = require('./commands/cde-commands.routes');
const socRoutes = require('./soc/cde-soc.routes');
const billingRoutes = require('./billing/cde-billing.routes');
const licensingRoutes = require('./licensing/cde-licensing.routes');
const localizationRoutes = require('./localization/cde-localization.routes');
const mappingRoutes = require('./mapping/cde-mapping.routes');
const conferencingRoutes = require('./conferencing/cde-conferencing.routes');
const communicationsRoutes = require('./communications/cde-communications.routes');
const observabilityRoutes = require('./observability/cde-observability.routes');
const drRoutes = require('./dr/cde-dr.routes');

const router = express.Router();

// Layer A — GBS Central Developer Ecosystem (strictly hidden from public/tenant UI discovery)
router.use('/identity', identityRoutes);
router.use('/verification', verificationRoutes);
router.use('/governance', governanceRoutes);
router.use('/registry', registryRoutes);
router.use('/tenants', globalTenantsRoutes);
router.use('/commands', commandsRoutes);
router.use('/soc', socRoutes);
router.use('/billing', billingRoutes);
router.use('/licensing', licensingRoutes);
router.use('/localization', localizationRoutes);
router.use('/mapping', mappingRoutes);
router.use('/conferencing', conferencingRoutes);
router.use('/communications', communicationsRoutes);
router.use('/observability', observabilityRoutes);
router.use('/dr', drRoutes);

module.exports = router;
