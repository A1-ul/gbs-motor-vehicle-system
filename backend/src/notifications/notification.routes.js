'use strict';

const express = require('express');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const {
  listUserNotifications,
  markNotificationRead,
  markAllRead
} = require('./notification.service');

const router = express.Router();

router.use(authenticate, enforceTenantIsolation);

router.get('/', async (req, res, next) => {
  try {
    const notifications = await listUserNotifications(req.tenantId, req.user.id, req.query.limit);
    res.status(200).json({
      success: true,
      count: notifications.length,
      unreadCount: notifications.filter((n) => !n.is_read).length,
      notifications
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/read', async (req, res, next) => {
  try {
    const updated = await markNotificationRead(req.tenantId, req.user.id, req.params.id);
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' }
      });
    }
    return res.status(200).json({ success: true, notification: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/read-all', async (req, res, next) => {
  try {
    const result = await markAllRead(req.tenantId, req.user.id);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
