'use strict';

const { Server } = require('socket.io');
const { config } = require('../config/env');
const { logger } = require('../monitoring/logger');

let ioInstance = null;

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

  telemetryNs.on('connection', (socket) => {
    logger.info('Socket connected to /telemetry', { socketId: socket.id });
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
    logger.info('Socket connection attempt on /developer', { socketId: socket.id });
    socket.on('disconnect', () => {
      logger.info('Socket disconnected from /developer', { socketId: socket.id });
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
