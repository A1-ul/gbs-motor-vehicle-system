import { io } from 'socket.io-client';
import { getStoredToken } from './api';

export function connectNamespace(namespace, isDeveloper = false) {
  const token = getStoredToken(isDeveloper);
  return io(namespace, {
    transports: ['websocket', 'polling'],
    auth: token ? { token } : undefined
  });
}
