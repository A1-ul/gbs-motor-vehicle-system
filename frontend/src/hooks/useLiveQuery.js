import { useCallback, useEffect, useRef, useState } from 'react';
import { connectNamespace } from '../services/socket';

/**
 * Reusable live-data query hook backed strictly by real backend APIs + optional Socket.IO auto-refresh (REQ-058).
 */
export function useLiveQuery(fetcher, {
  deps = [],
  enabled = true,
  socketNamespace = null,
  socketEvents = [],
  isDeveloperSocket = false,
  initialData = null
} = {}) {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(Boolean(enabled));
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const refetch = useCallback(async () => {
    if (!enabled) return null;
    setLoading(true);
    setError('');
    try {
      const result = await fetcherRef.current();
      setData(result);
      setLastUpdated(new Date().toISOString());
      return result;
    } catch (err) {
      setError(err.message || 'Failed to load live records.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    if (enabled) {
      refetch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, refetch, ...deps]);

  useEffect(() => {
    if (!enabled || !socketNamespace || !Array.isArray(socketEvents) || socketEvents.length === 0) {
      return undefined;
    }
    const sock = connectNamespace(socketNamespace, isDeveloperSocket);
    const handler = () => {
      refetch();
    };
    socketEvents.forEach((evt) => sock.on(evt, handler));
    return () => {
      socketEvents.forEach((evt) => sock.off(evt, handler));
      sock.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, socketNamespace, isDeveloperSocket, refetch, JSON.stringify(socketEvents)]);

  return { data, loading, error, lastUpdated, refetch, setData };
}
