'use strict';

const express = require('express');
const identityRoutes = require('./identity/cde-identity.routes');

const router = express.Router();

// Layer A — GBS Central Developer Ecosystem (strictly hidden from public/tenant UI discovery)
router.use('/identity', identityRoutes);

module.exports = router;
