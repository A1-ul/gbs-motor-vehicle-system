import { useCallback, useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

const SCROLL_STORAGE_PREFIX = 'gbs_scroll:';

/**
 * Syncs list/dashboard UI state (active tab, search, filters) with URL query params
 * AND preserves/restores vertical scroll position across detail page navigation + Back clicks (REQ-066).
 */
export function useListState(defaults = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const scrollKey = `${SCROLL_STORAGE_PREFIX}${location.pathname}${location.search}`;

  // Restore saved scroll position when returning via Back button
  useEffect(() => {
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
