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
  const mountedRef = useRef(true);
  const debounceTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const refetch = useCallback(async () => {
    if (!enabled) return null;
    if (mountedRef.current) {
      setLoading(true);
      setError('');
    }
    try {
      const result = await fetcherRef.current();
      if (mountedRef.current) {
        setData(result);
        setLastUpdated(new Date().toISOString());
      }
      return result;
    } catch (err) {
      if (mountedRef.current) {
        setError(err.message || 'Failed to load live records.');
      }
      return null;
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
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
    // Coalesce rapid Socket.IO bursts (250ms debounce) to prevent redundant API polling loops
    const handler = () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        refetch();
      }, 250);
    };
    socketEvents.forEach((evt) => sock.on(evt, handler));
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      socketEvents.forEach((evt) => sock.off(evt, handler));
      sock.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, socketNamespace, isDeveloperSocket, refetch, JSON.stringify(socketEvents)]);

  return { data, loading, error, lastUpdated, refetch, setData };
}
