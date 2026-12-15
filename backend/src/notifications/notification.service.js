'use strict';

const { query } = require('../config/database');
const { getSocketServer } = require('../realtime/socket.server');
const { sendEmail } = require('./email.adapter');
const { sendSms } = require('./sms.adapter');

async function createNotification({
  tenantId = null,
  recipientUserId = null,
  recipientDeveloperId = null,
  category,
  severity = 'INFO',
  title,
  message,
  actionUrl = null,
  dispatchEmailTo = null,
  dispatchSmsTo = null
}) {
  const res = await query(
    `INSERT INTO notifications
      (tenant_id, recipient_user_id, recipient_developer_id, category, severity, title, message, action_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [tenantId, recipientUserId, recipientDeveloperId, category, severity, title, message, actionUrl]
  );

  const notification = res.rows[0];
  const deliveries = [];

  await query(
    `INSERT INTO notification_deliveries (notification_id, channel, delivery_status, provider_response)
     VALUES ($1, 'IN_APP', 'DELIVERED', 'Persisted to PostgreSQL and queued for Socket.IO emit')`,
    [notification.id]
  );
  deliveries.push({ channel: 'IN_APP', status: 'DELIVERED' });

  const io = getSocketServer();
  if (io && tenantId) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('notification:new', notification);
  }

  if (dispatchEmailTo) {
    const emailRes = await sendEmail({ to: dispatchEmailTo, subject: `[GBS UIMDES] ${title}`, text: message });
    await query(
      `INSERT INTO notification_deliveries (notification_id, channel, delivery_status, provider_response)
       VALUES ($1, 'EMAIL', $2, $3)`,
      [notification.id, emailRes.status, emailRes.providerResponse]
    );
    deliveries.push(emailRes);
  }

  if (dispatchSmsTo) {
    const smsRes = await sendSms({ to: dispatchSmsTo, body: `[GBS UIMDES] ${title}: ${message}` });
    await query(
      `INSERT INTO notification_deliveries (notification_id, channel, delivery_status, provider_response)
       VALUES ($1, 'SMS', $2, $3)`,
      [notification.id, smsRes.status, smsRes.providerResponse]
    );
    deliveries.push(smsRes);
  }

  return { notification, deliveries };
}

async function notifyTenantAdmins(tenantId, payload) {
  const admins = await query(
    `SELECT id, email, phone FROM users
     WHERE tenant_id = $1 AND role_code = 'TENANT_ADMIN' AND account_status = 'ACTIVE'`,
    [tenantId]
  );

  const results = [];
  for (const admin of admins.rows) {
    const created = await createNotification({
      tenantId,
      recipientUserId: admin.id,
      category: payload.category || 'USER_REGISTRATION',
      severity: payload.severity || 'INFO',
      title: payload.title,
      message: payload.message,
      actionUrl: payload.actionUrl || null,
      dispatchEmailTo: payload.sendEmail ? admin.email : null,
      dispatchSmsTo: payload.sendSms && admin.phone ? admin.phone : null
    });
    results.push(created);
  }
  return results;
}

async function listUserNotifications(tenantId, userId, limit = 50) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const res = await query(
    `SELECT n.*,
            COALESCE(json_agg(json_build_object(
              'channel', d.channel,
              'status', d.delivery_status,
              'providerResponse', d.provider_response,
              'attemptedAt', d.attempted_at
            )) FILTER (WHERE d.id IS NOT NULL), '[]'::json) AS deliveries
     FROM notifications n
     LEFT JOIN notification_deliveries d ON d.notification_id = n.id
     WHERE n.tenant_id = $1 AND n.recipient_user_id = $2
     GROUP BY n.id
     ORDER BY n.created_at DESC
     LIMIT $3`,
    [tenantId, userId, safeLimit]
  );
  return res.rows;
}

async function markNotificationRead(tenantId, userId, notificationId) {
  const res = await query(
    `UPDATE notifications
     SET is_read = TRUE, read_at = NOW()
     WHERE id = $1 AND tenant_id = $2 AND recipient_user_id = $3
     RETURNING *`,
    [notificationId, tenantId, userId]
  );
  return res.rows[0] || null;
}

async function markAllRead(tenantId, userId) {
  const res = await query(
    `UPDATE notifications
     SET is_read = TRUE, read_at = NOW()
     WHERE tenant_id = $1 AND recipient_user_id = $2 AND is_read = FALSE`,
    [tenantId, userId]
  );
  return { updatedCount: res.rowCount };
}

module.exports = {
  createNotification,
  notifyTenantAdmins,
  listUserNotifications,
  markNotificationRead,
  markAllRead
};
