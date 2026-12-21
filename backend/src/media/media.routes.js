'use strict';

const express = require('express');
const multer = require('multer');
const controller = require('./media.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});

router.use(authenticate, enforceTenantIsolation);

router.post('/upload', upload.single('file'), controller.uploadMedia);
router.get('/', controller.listMedia);
router.get('/:mediaId/download', controller.downloadMedia);

module.exports = router;
