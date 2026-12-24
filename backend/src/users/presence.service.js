'use strict';

const { query, getPrimaryPool } = require('../config/database');

const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const userSockets = new Map();
const developerSockets = new Set();

function isTimestampRecent(ts) {
  if (!ts) return false;
  return Date.now() - new Date(ts).getTime() <= ONLINE_WINDOW_MS;
}

function registerUserSocket(userId, socketId) {
  if (!userId || !socketId) return;
  let set = userSockets.get(userId);
  if (!set) {
    set = new Set();
    userSockets.set(userId, set);
  }
  set.add(socketId);
}

function unregisterUserSocket(userId, socketId) {
  if (!userId || !socketId) return;
  const set = userSockets.get(userId);
  if (!set) return;
  set.delete(socketId);
  if (set.size === 0) {
    userSockets.delete(userId);
  }
}

function registerDeveloperSocket(socketId) {
  if (socketId) developerSockets.add(socketId);
}

function unregisterDeveloperSocket(socketId) {
  if (socketId) developerSockets.delete(socketId);
}

async function touchUserPresence(userId, { status = 'ONLINE', socketId = null, action = 'HEARTBEAT' } = {}) {
  if (!userId) return;
  if (action === 'CONNECT' && socketId) registerUserSocket(userId, socketId);
  if (action === 'DISCONNECT' && socketId) unregisterUserSocket(userId, socketId);

  const normalized = status === 'OFFLINE' ? 'OFFLINE' : 'ONLINE';
  try {
    await query(
      `UPDATE users
       SET last_seen_at = CASE WHEN $2 = 'ONLINE' THEN NOW() ELSE last_seen_at END,
           online_status = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [userId, normalized]
    );
  } catch (_) {
    // Non-fatal if column does not exist yet during early boot
  }
}

async function touchDeveloperPresence(developerId, { socketId = null, action = 'HEARTBEAT', offline = false } = {}) {
  if (action === 'CONNECT' && socketId) registerDeveloperSocket(socketId);
  if (action === 'DISCONNECT' && socketId) unregisterDeveloperSocket(socketId);
  if (!developerId) return;

  try {
    const pool = getPrimaryPool();
    await pool.query(
      `UPDATE developer_accounts
       SET last_seen_at = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [developerId, offline ? null : new Date()]
    );
  } catch (_) {
    // Non-fatal during early boot
  }
}

async function getSanitizedDeveloperPresence() {
  try {
    const pool = getPrimaryPool();
    const devRes = await pool.query(
      `SELECT id, full_name, last_seen_at, last_login_at
       FROM developer_accounts
       WHERE account_status = 'ACTIVE'
       ORDER BY last_seen_at DESC NULLS LAST
       LIMIT 1`
    );
    const row = devRes.rows[0] || {};
    const recent = isTimestampRecent(row.last_seen_at);
    const online = developerSockets.size > 0 || recent;
    return {
      id: 'platform-support-authority',
      fullName: 'GBS Platform Support (Developer Authority)',
      roleCode: 'PLATFORM_SUPPORT',
      roleDisplayName: 'Platform Support & Lead Architect',
      isDeveloperAuthority: true,
      isOnline: online,
      onlineStatus: online ? 'ONLINE' : 'OFFLINE',
      lastSeenAt: row.last_seen_at || row.last_login_at || null,
      departmentName: 'GBS Central Engineering',
      summary: 'Platform support authority for system governance, escalations, and diagnostics supervision.'
    };
  } catch (_) {
    return {
      id: 'platform-support-authority',
      fullName: 'GBS Platform Support (Developer Authority)',
      roleCode: 'PLATFORM_SUPPORT',
      roleDisplayName: 'Platform Support & Lead Architect',
      isDeveloperAuthority: true,
      isOnline: developerSockets.size > 0,
      onlineStatus: developerSockets.size > 0 ? 'ONLINE' : 'OFFLINE',
      lastSeenAt: null,
      departmentName: 'GBS Central Engineering',
      summary: 'Platform support authority for system governance, escalations, and diagnostics supervision.'
    };
  }
}

async function getOnlineDirectoryForTenant(tenantId) {
  const [usersRes, developerAuthority] = await Promise.all([
    query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.role_code,
              COALESCE(r.display_name, u.role_code) AS role_display_name,
              d.name AS department_name,
              u.online_status, u.last_seen_at, u.last_login_at
       FROM users u
       LEFT JOIN roles r ON r.code = u.role_code
       LEFT JOIN departments d ON d.id = u.department_id
       WHERE u.tenant_id = $1
         AND u.account_status = 'ACTIVE'
         AND u.approval_status = 'APPROVED'
       ORDER BY u.last_seen_at DESC NULLS LAST, u.full_name ASC`,
      [tenantId]
    ),
    getSanitizedDeveloperPresence()
  ]);

  const members = usersRes.rows.map((u) => {
    const hasSocket = userSockets.has(u.id);
    const isOnline = hasSocket || (u.online_status === 'ONLINE' && isTimestampRecent(u.last_seen_at));
    return {
      id: u.id,
      fullName: u.full_name,
      email: u.email,
      phone: u.phone || null,
      roleCode: u.role_code,
      roleDisplayName: u.role_display_name,
      departmentName: u.department_name || 'Operations',
      isDeveloperAuthority: false,
      isOnline,
      onlineStatus: isOnline ? 'ONLINE' : 'OFFLINE',
      lastSeenAt: u.last_seen_at || u.last_login_at || null
    };
  });

  return {
    developerAuthority,
    onlineCount: members.filter((m) => m.isOnline).length,
    totalMembers: members.length,
    members
  };
}

async function getOnlineUserProfile(tenantId, targetId) {
  if (targetId === 'platform-support-authority') {
    return getSanitizedDeveloperPresence();
  }

  const res = await query(
    `SELECT u.id, u.full_name, u.email, u.phone, u.role_code,
            COALESCE(r.display_name, u.role_code) AS role_display_name,
            d.name AS department_name,
            u.online_status, u.last_seen_at, u.last_login_at, u.created_at,
            u.profile_metadata, t.name AS tenant_name, t.tenant_code
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     LEFT JOIN roles r ON r.code = u.role_code
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.id = $1 AND u.tenant_id = $2
       AND u.account_status = 'ACTIVE'
       AND u.approval_status = 'APPROVED'`,
    [targetId, tenantId]
  );

  if (res.rows.length === 0) {
    const err = new Error('User profile not found in your organization.');
    err.status = 404;
    err.code = 'USER_NOT_FOUND';
    throw err;
  }

  const u = res.rows[0];
  const hasSocket = userSockets.has(u.id);
  const isOnline = hasSocket || (u.online_status === 'ONLINE' && isTimestampRecent(u.last_seen_at));

  return {
    id: u.id,
    fullName: u.full_name,
    email: u.email,
    phone: u.phone || null,
    roleCode: u.role_code,
    roleDisplayName: u.role_display_name,
    departmentName: u.department_name || 'Operations',
    tenantName: u.tenant_name,
    tenantCode: u.tenant_code,
    isDeveloperAuthority: false,
    isOnline,
    onlineStatus: isOnline ? 'ONLINE' : 'OFFLINE',
    lastSeenAt: u.last_seen_at || u.last_login_at || null,
    joinedAt: u.created_at
  };
}

async function getDeveloperGlobalOnlineDirectory() {
  const pool = getPrimaryPool();
  const res = await pool.query(
    `SELECT u.id, u.full_name, u.email, u.role_code, u.online_status, u.last_seen_at,
            t.id AS tenant_id, t.name AS tenant_name, t.tenant_code, t.is_demo_sandbox
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     WHERE u.account_status = 'ACTIVE'
       AND u.approval_status = 'APPROVED'
       AND (u.online_status = 'ONLINE' OR u.last_seen_at >= NOW() - INTERVAL '5 minutes')
     ORDER BY u.last_seen_at DESC NULLS LAST
     LIMIT 250`
  );

  const onlineUsers = res.rows
    .map((u) => {
      const hasSocket = userSockets.has(u.id);
      const isOnline = hasSocket || (u.online_status === 'ONLINE' && isTimestampRecent(u.last_seen_at));
      return {
        id: u.id,
        fullName: u.full_name,
        email: u.email,
        roleCode: u.role_code,
        tenantId: u.tenant_id,
        tenantName: u.tenant_name,
        tenantCode: u.tenant_code,
        isDemoSandbox: Boolean(u.is_demo_sandbox),
        isOnline,
        onlineStatus: isOnline ? 'ONLINE' : 'OFFLINE',
        lastSeenAt: u.last_seen_at
      };
    })
    .filter((u) => u.isOnline);

  return {
    developerOnline: true,
    onlineUsersCount: onlineUsers.length,
    onlineUsers
  };
}

module.exports = {
  touchUserPresence,
  touchDeveloperPresence,
  getSanitizedDeveloperPresence,
  getOnlineDirectoryForTenant,
  getOnlineUserProfile,
  getDeveloperGlobalOnlineDirectory
};
