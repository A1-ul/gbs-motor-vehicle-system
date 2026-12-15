'use strict';

const express = require('express');
const { getHealth, getStartupReport } = require('./health.controller');

const router = express.Router();

router.get('/', getHealth);
router.get('/startup', getStartupReport);

module.exports = router;
