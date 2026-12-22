'use strict';

const express = require('express');
const identityRoutes = require('./identity/cde-identity.routes');
const verificationRoutes = require('./verification/cde-verification.routes');

const router = express.Router();

// Layer A — GBS Central Developer Ecosystem (strictly hidden from public/tenant UI discovery)
router.use('/identity', identityRoutes);
router.use('/verification', verificationRoutes);

module.exports = router;
