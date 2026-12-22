import { useCallback, useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

const SCROLL_STORAGE_PREFIX = 'gbs_scroll:';
const CONTEXT_STORAGE_PREFIX = 'gbs_ctx_v2:';

/**
 * Syncs list/dashboard UI state (search, filters, selected dropdowns) with URL query params
 * AND preserves route context cleanly across Back/Forward history navigation.
 * Note: For user dashboards, GlobalScrollRestorationManager handles full vertical + horizontal +
 * nested [data-scroll-container] async restoration; useListState retains lightweight fallback scroll
 * sync only when mounted on routes outside GlobalScrollRestorationManager.
 */
export function useListState(defaults = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const scrollKey = `${SCROLL_STORAGE_PREFIX}${location.pathname}${location.search}`;

  // Lightweight fallback scroll sync ONLY on routes excluded from GlobalScrollRestorationManager
  useEffect(() => {
    if (typeof window !== 'undefined' && window.__gbsGlobalScrollActive) {
      return undefined;
    }

    try {
      const saved = sessionStorage.getItem(scrollKey);
      if (saved) {
        const y = Number.parseInt(saved, 10);
        if (Number.isFinite(y) && y > 0) {
          requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'instant' }));
        }
      }
    } catch (_) {
      // ignore storage restrictions
    }

    const saveScroll = () => {
      try {
        sessionStorage.setItem(scrollKey, String(window.scrollY || 0));
      } catch (_) {
        // ignore
      }
    };
    window.addEventListener('scroll', saveScroll, { passive: true });
    return () => {
      saveScroll();
      window.removeEventListener('scroll', saveScroll);
    };
  }, [scrollKey]);

  const getParam = useCallback(
    (key) => {
      const v = searchParams.get(key);
      return v !== null ? v : (defaults[key] ?? '');
    },
    [searchParams, defaults]
  );

  const setParam = useCallback(
    (key, value) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value === null || value === undefined || value === '' || value === defaults[key]) {
            next.delete(key);
          } else {
            next.set(key, String(value));
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams, defaults]
  );

  const currentUrl = `${location.pathname}${location.search}`;

  return { getParam, setParam, currentUrl };
}

/**
 * Persists selected dashboard context (e.g. selectedMachineId, active filter, search term)
 * per user role workspace across dedicated module page navigation & Browser Back/Forward (CP-071).
 */
export function useDashboardContextState(storageKey, initialValue = '') {
  const fullKey = `${CONTEXT_STORAGE_PREFIX}${storageKey}`;

  const [value, setValue] = useState(() => {
    try {
      const saved = sessionStorage.getItem(fullKey);
      if (saved !== null) {
        return JSON.parse(saved);
      }
    } catch (_) {
      // ignore parse/storage errors
    }
    return initialValue;
  });

  const setPersistedValue = useCallback(
    (nextOrUpdater) => {
      setValue((prev) => {
        const nextVal = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
        try {
          if (nextVal === undefined) {
            sessionStorage.removeItem(fullKey);
          } else {
            sessionStorage.setItem(fullKey, JSON.stringify(nextVal));
          }
        } catch (_) {
          // ignore storage quota errors
        }
        return nextVal;
      });
    },
    [fullKey]
  );

  return [value, setPersistedValue];
}
