import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const STORAGE_KEY_PREFIX = 'gbs_nav_scroll_v2:';
const ROUTE_KEY_PREFIX = 'gbs_nav_route_scroll_v2:';

function getStorageKey(location) {
  return `${STORAGE_KEY_PREFIX}${location.key || `${location.pathname}${location.search}`}`;
}

function getRouteKey(location) {
  return `${ROUTE_KEY_PREFIX}${location.pathname}${location.search}`;
}

function captureScrollSnapshot() {
  const containers = {};
  try {
    const nodes = document.querySelectorAll('[data-scroll-container]');
    nodes.forEach((node) => {
      const id = node.getAttribute('data-scroll-container');
      if (id) {
        containers[id] = {
          scrollTop: node.scrollTop || 0,
          scrollLeft: node.scrollLeft || 0
        };
      }
    });
  } catch (_) {
    // ignore DOM query errors
  }
  return {
    windowX: window.scrollX || window.pageXOffset || 0,
    windowY: window.scrollY || window.pageYOffset || 0,
    containers,
    savedAt: Date.now()
  };
}

function isExcludedPath(pathname, excludedPrefixes = []) {
  return excludedPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`) || pathname.startsWith(prefix));
}

function saveSnapshotForLocation(location, snapshot, excludedPrefixes = []) {
  if (!location || isExcludedPath(location.pathname, excludedPrefixes)) return;
  try {
    const raw = JSON.stringify(snapshot);
    sessionStorage.setItem(getStorageKey(location), raw);
    sessionStorage.setItem(getRouteKey(location), raw);
  } catch (_) {
    // ignore storage quota / private mode errors
  }
}

function loadSnapshotForLocation(location, excludedPrefixes = []) {
  if (!location || isExcludedPath(location.pathname, excludedPrefixes)) return null;
  try {
    const byKey = sessionStorage.getItem(getStorageKey(location));
    if (byKey) return JSON.parse(byKey);
    const byRoute = sessionStorage.getItem(getRouteKey(location));
    if (byRoute) return JSON.parse(byRoute);
  } catch (_) {
    // ignore parse/storage errors
  }
  return null;
}

function applySnapshot(snapshot) {
  if (!snapshot) return true;
  let allApplied = true;

  if (typeof snapshot.windowY === 'number' || typeof snapshot.windowX === 'number') {
    const targetY = Math.max(0, snapshot.windowY || 0);
    const targetX = Math.max(0, snapshot.windowX || 0);
    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: targetY, left: targetX, behavior: 'instant' });
    if (targetY > 0 && maxScrollY < targetY - 24) {
      allApplied = false; // Async content still loading
    }
  }

  if (snapshot.containers && typeof snapshot.containers === 'object') {
    for (const [id, pos] of Object.entries(snapshot.containers)) {
      const el = document.querySelector(`[data-scroll-container="${CSS.escape ? CSS.escape(id) : id}"]`);
      if (el) {
        el.scrollTop = Math.max(0, pos.scrollTop || 0);
        el.scrollLeft = Math.max(0, pos.scrollLeft || 0);
        if ((pos.scrollTop || 0) > 0 && el.scrollHeight - el.clientHeight < (pos.scrollTop || 0) - 24) {
          allApplied = false;
        }
      } else {
        allApplied = false;
      }
    }
  }

  return allApplied;
}

/**
 * GBS Global Exact Scroll Position Restoration Engine (CP-069):
 * - Disables native browser scroll racing (history.scrollRestoration = 'manual').
 * - Saves vertical, horizontal, and all independently scrollable [data-scroll-container] offsets
 *   for every user route (excluding protected developer routes passed via excludedPrefixes).
 * - On POP (Browser Back/Forward or App Back), waits for asynchronous API content rendering
 *   via MutationObserver/ResizeObserver until the exact previous scroll coordinates are restored.
 * - On PUSH (opening a new page/module), resets cleanly to top (0, 0) for clear reading.
 */
export default function GlobalScrollRestorationManager({ excludedPrefixes = [] }) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const activeLocationRef = useRef(location);

  // Set manual browser scroll restoration once
  useEffect(() => {
    if (typeof window !== 'undefined' && 'history' in window && 'scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
  }, []);

  // Continuously save scroll position for current user route
  useEffect(() => {
    activeLocationRef.current = location;
    if (isExcludedPath(location.pathname, excludedPrefixes)) {
      window.__gbsGlobalScrollActive = false;
      return undefined;
    }
    window.__gbsGlobalScrollActive = true;

    let rafPending = false;
    const persistCurrent = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        saveSnapshotForLocation(activeLocationRef.current, captureScrollSnapshot(), excludedPrefixes);
      });
    };

    const handleContainerScroll = (e) => {
      if (e.target && e.target instanceof Element && e.target.hasAttribute('data-scroll-container')) {
        persistCurrent();
      }
    };

    window.addEventListener('scroll', persistCurrent, { passive: true });
    document.addEventListener('scroll', handleContainerScroll, { passive: true, capture: true });

    return () => {
      // Save exact outgoing scroll snapshot right before route transition unmounts
      saveSnapshotForLocation(location, captureScrollSnapshot(), excludedPrefixes);
      window.removeEventListener('scroll', persistCurrent);
      document.removeEventListener('scroll', handleContainerScroll, { capture: true });
    };
  }, [location, excludedPrefixes]);

  // Restore exact scroll on POP, or open cleanly at top on PUSH
  useEffect(() => {
    if (isExcludedPath(location.pathname, excludedPrefixes)) {
      return undefined;
    }

    if (navigationType !== 'POP') {
      requestAnimationFrame(() => {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      });
      return undefined;
    }

    const saved = loadSnapshotForLocation(location, excludedPrefixes);
    if (!saved) {
      return undefined;
    }

    let cancelled = false;
    let userInteracted = false;
    const stopRestoration = () => {
      userInteracted = true;
    };

    window.addEventListener('wheel', stopRestoration, { passive: true, once: true });
    window.addEventListener('touchstart', stopRestoration, { passive: true, once: true });
    window.addEventListener('keydown', stopRestoration, { passive: true, once: true });

    const attemptRestore = () => {
      if (cancelled || userInteracted) return true;
      return applySnapshot(saved);
    };

    // Immediate attempt + async content hydration observer (handles delayed API list loads cleanly)
    const rafId = requestAnimationFrame(() => attemptRestore());
    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
        if (attemptRestore()) {
          observer.disconnect();
        }
      })
      : null;

    if (observer && document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }

    // Short periodic fallback checks for slow image/table layout paint, capping at 2.2s
    const timers = [120, 320, 700, 1300, 2100].map((ms) =>
      setTimeout(() => {
        if (attemptRestore() && observer) observer.disconnect();
      }, ms)
    );

    const stopAllTimer = setTimeout(() => {
      if (observer) observer.disconnect();
    }, 2200);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (observer) observer.disconnect();
      timers.forEach((t) => clearTimeout(t));
      clearTimeout(stopAllTimer);
      window.removeEventListener('wheel', stopRestoration);
      window.removeEventListener('touchstart', stopRestoration);
      window.removeEventListener('keydown', stopRestoration);
    };
  }, [location, navigationType]);

  return null;
}

export { captureScrollSnapshot, saveSnapshotForLocation, loadSnapshotForLocation };
