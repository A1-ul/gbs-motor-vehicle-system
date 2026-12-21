'use strict';

const express = require('express');
const { getHealth, getStartupReport, getCentralEngineHealth } = require('./health.controller');

const router = express.Router();

router.get('/', getHealth);
router.get('/startup', getStartupReport);
router.get('/central-engine', getCentralEngineHealth);

module.exports = router;
