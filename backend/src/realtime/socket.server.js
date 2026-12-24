'use strict';

const { Server } = require('socket.io');
const { config } = require('../config/env');
const { logger } = require('../monitoring/logger');
const { verifyDeveloperToken, verifyAccessToken } = require('../security/token.service');
const { query } = require('../config/database');

let ioInstance = null;

function extractSocketToken(socket) {
  const authToken = socket.handshake.auth && socket.handshake.auth.token;
  if (authToken) return String(authToken).replace(/^Bearer\s+/i, '').trim();
  const header = socket.handshake.headers && socket.handshake.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

function initSocketServer(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (config.corsOrigins.includes(origin)) return callback(null, true);
        if (process.env.RENDER_EXTERNAL_URL && origin === process.env.RENDER_EXTERNAL_URL) return callback(null, true);
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) && !config.isProduction) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST']
    },
    allowRequest(req, callback) {
      const origin = req.headers.origin;
      if (!origin) return callback(null, true);
      try {
        const parsed = new URL(origin);
        const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
        if (host && parsed.host.toLowerCase() === host) {
          return callback(null, true);
        }
      } catch (_) {
        // fall through to configured origin check
      }
      if (config.corsOrigins.includes(origin)) return callback(null, true);
      if (process.env.RENDER_EXTERNAL_URL && origin === process.env.RENDER_EXTERNAL_URL) return callback(null, true);
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) && !config.isProduction) {
        return callback(null, true);
      }
      return callback('Origin not allowed by GBS Socket.IO CORS policy', false);
    },
    transports: ['websocket', 'polling']
  });

  const telemetryNs = ioInstance.of('/telemetry');
  const consultationNs = ioInstance.of('/consultation');
  const developerNs = ioInstance.of('/developer');

  const attachTenantSocketAuth = (namespaceName) => {
    return (socket, next) => {
      const token = extractSocketToken(socket);
      if (!token) return next();
      try {
        socket.user = verifyAccessToken(token);
        return next();
      } catch (err) {
        logger.warn(`Rejected invalid token on ${namespaceName}`, { socketId: socket.id });
        return next(new Error('INVALID_SOCKET_TOKEN'));
      }
    };
  };

  telemetryNs.use(attachTenantSocketAuth('/telemetry'));
  consultationNs.use(attachTenantSocketAuth('/consultation'));

  // Hidden /developer namespace strictly enforces Developer MFA + verified device + active session
  developerNs.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) {
        return next(new Error('DEVELOPER_SOCKET_UNAUTHORIZED'));
      }
      const decoded = verifyDeveloperToken(token);
      if (!decoded.mfaVerified) {
        return next(new Error('DEVELOPER_MFA_REQUIRED'));
      }
      const res = await query(
        `SELECT ds.id
         FROM developer_sessions ds
         JOIN developer_accounts da ON da.id = ds.developer_id
         JOIN developer_devices dd ON dd.id = ds.device_id
         WHERE ds.id = $1 AND ds.developer_id = $2 AND ds.revoked_at IS NULL
           AND ds.expires_at > NOW() AND da.account_status = 'ACTIVE' AND dd.is_verified = TRUE`,
        [decoded.sessionId, decoded.sub]
      );
      if (res.rows.length === 0) {
        return next(new Error('DEVELOPER_SESSION_INVALID'));
      }
      socket.developer = decoded;
      return next();
    } catch (_) {
      return next(new Error('DEVELOPER_SOCKET_FORBIDDEN'));
    }
  });

  telemetryNs.on('connection', (socket) => {
    logger.info('Socket connected to /telemetry', { socketId: socket.id });
    if (socket.user && socket.user.tenantId) {
      socket.join(`tenant:${socket.user.tenantId}`);
    }
    if (socket.user && socket.user.sub) {
      const presenceService = require('../users/presence.service');
      presenceService.touchUserPresence(socket.user.sub, { status: 'ONLINE', socketId: socket.id, action: 'CONNECT' }).catch(() => {});
    }
    socket.on('disconnect', () => {
      logger.info('Socket disconnected from /telemetry', { socketId: socket.id });
      if (socket.user && socket.user.sub) {
        const presenceService = require('../users/presence.service');
        presenceService.touchUserPresence(socket.user.sub, { status: 'OFFLINE', socketId: socket.id, action: 'DISCONNECT' }).catch(() => {});
      }
    });
  });

  consultationNs.on('connection', (socket) => {
    logger.info('Socket connected to /consultation', { socketId: socket.id });

    socket.on('consultation:join-room', async ({ roomCode } = {}, ack) => {
      try {
        if (!socket.user || !socket.user.tenantId || !roomCode) {
          if (typeof ack === 'function') ack({ ok: false, error: 'AUTH_AND_ROOM_REQUIRED' });
          return;
        }
        const roomRes = await query(
          `SELECT id, room_code, status FROM consultations WHERE room_code = $1 AND tenant_id = $2`,
          [roomCode, socket.user.tenantId]
        );
        if (roomRes.rows.length === 0) {
          if (typeof ack === 'function') ack({ ok: false, error: 'CONSULTATION_ROOM_NOT_FOUND' });
          return;
        }
        const roomKey = `consultation:${roomCode}`;
        await socket.join(roomKey);
        socket.to(roomKey).emit('consultation:peer-joined', {
          socketId: socket.id,
          userId: socket.user.sub,
          roleCode: socket.user.roleCode,
          roomCode
        });
        if (typeof ack === 'function') ack({ ok: true, roomCode, consultationId: roomRes.rows[0].id });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    const relayMeshSignal = (eventName) => {
      socket.on(eventName, (payload = {}) => {
        const roomCode = payload.roomCode;
        const roomKey = roomCode ? `consultation:${roomCode}` : null;
        if (!roomKey || !socket.rooms.has(roomKey)) return;
        const outbound = {
          ...payload,
          fromSocketId: socket.id,
          fromUserId: socket.user ? socket.user.sub : null
        };
        if (payload.toSocketId) {
          consultationNs.to(payload.toSocketId).emit(eventName, outbound);
        } else {
          socket.to(roomKey).emit(eventName, outbound);
        }
      });
    };

    relayMeshSignal('consultation:webrtc-offer');
    relayMeshSignal('consultation:webrtc-answer');
    relayMeshSignal('consultation:ice-candidate');
    relayMeshSignal('consultation:guidance-note');

    socket.on('consultation:leave-room', ({ roomCode } = {}) => {
      if (!roomCode) return;
      const roomKey = `consultation:${roomCode}`;
      socket.leave(roomKey);
      socket.to(roomKey).emit('consultation:peer-left', {
        socketId: socket.id,
        userId: socket.user ? socket.user.sub : null,
        roomCode
      });
    });

    socket.on('disconnect', () => {
      logger.info('Socket disconnected from /consultation', { socketId: socket.id });
    });
  });

  developerNs.on('connection', (socket) => {
    logger.info('Verified developer connected to /developer', { socketId: socket.id, developerId: socket.developer.sub });
    const presenceService = require('../users/presence.service');
    presenceService.touchDeveloperPresence(socket.developer.sub, { socketId: socket.id, action: 'CONNECT' }).catch(() => {});
    socket.on('disconnect', () => {
      logger.info('Developer disconnected from /developer', { socketId: socket.id });
      presenceService.touchDeveloperPresence(socket.developer.sub, { socketId: socket.id, action: 'DISCONNECT', offline: false }).catch(() => {});
    });
  });

  return {
    io: ioInstance,
    namespaces: ['/telemetry', '/consultation', '/developer'],
    status: 'READY'
  };
}

function getSocketServer() {
  return ioInstance;
}

async function closeSocketServer() {
  if (ioInstance) {
    await new Promise((resolve) => ioInstance.close(() => resolve()));
    ioInstance = null;
  }
}

module.exports = {
  initSocketServer,
  getSocketServer,
  closeSocketServer
};
