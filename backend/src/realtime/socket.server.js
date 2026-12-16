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
      origin: config.corsOrigins,
      credentials: true,
      methods: ['GET', 'POST']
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
    socket.on('disconnect', () => {
      logger.info('Socket disconnected from /telemetry', { socketId: socket.id });
    });
  });

  consultationNs.on('connection', (socket) => {
    logger.info('Socket connected to /consultation', { socketId: socket.id });
    socket.on('disconnect', () => {
      logger.info('Socket disconnected from /consultation', { socketId: socket.id });
    });
  });

  developerNs.on('connection', (socket) => {
    logger.info('Verified developer connected to /developer', { socketId: socket.id, developerId: socket.developer.sub });
    socket.on('disconnect', () => {
      logger.info('Developer disconnected from /developer', { socketId: socket.id });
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
