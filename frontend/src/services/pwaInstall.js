/**
 * GBS UIMDES — Universal Cross-Device PWA Install & Automatic Live Upgrade Manager
 * Captures `beforeinstallprompt` at boot so the Main Login Page "Install App" button
 * works reliably on Android, Windows, macOS, Linux & provides exact guidance on iOS Safari.
 * Automatically detects new Render cloud deployments via Service Worker updates and applies
 * seamless live upgrades without losing user data.
 */

const listeners = new Set();

const state = {
  deferredPrompt: null,
  isInstalled: false,
  updateAvailable: false,
  waitingWorker: null,
  platform: 'OTHER',
  initialized: false
};

function detectPlatform() {
  if (typeof navigator === 'undefined') return 'OTHER';
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return 'IOS';
  if (/Android/i.test(ua)) return 'ANDROID';
  if (/Win/i.test(ua)) return 'WINDOWS';
  if (/Mac/i.test(ua)) return 'MACOS';
  return 'DESKTOP';
}

function detectStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    Boolean(window.navigator && window.navigator.standalone === true)
  );
}

function notify() {
  const snapshot = getPwaInstallState();
  listeners.forEach((cb) => {
    try { cb(snapshot); } catch (_) {}
  });
}

export function getPwaInstallState() {
  return {
    canNativeInstall: Boolean(state.deferredPrompt),
    isInstalled: state.isInstalled,
    updateAvailable: state.updateAvailable,
    platform: state.platform
  };
}

export function subscribePwaInstallState(callback) {
  listeners.add(callback);
  callback(getPwaInstallState());
  return () => listeners.delete(callback);
}

export async function triggerPwaInstall() {
  if (state.isInstalled) {
    return { outcome: 'already_installed' };
  }
  if (!state.deferredPrompt) {
    return { outcome: 'manual_guide_required', platform: state.platform };
  }
  try {
    state.deferredPrompt.prompt();
    const choice = await state.deferredPrompt.userChoice;
    if (choice?.outcome === 'accepted') {
      state.deferredPrompt = null;
      state.isInstalled = true;
      notify();
      return { outcome: 'accepted' };
    }
    return { outcome: choice?.outcome || 'dismissed' };
  } catch (err) {
    return { outcome: 'error', message: err.message };
  }
}

export function applyPwaLiveUpgrade() {
  if (state.waitingWorker) {
    state.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    state.waitingWorker = null;
    state.updateAvailable = false;
    notify();
    setTimeout(() => window.location.reload(), 250);
    return true;
  }
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
  return false;
}

export function initPwaInstallAndAutoUpgrade() {
  if (typeof window === 'undefined' || state.initialized) return;
  state.initialized = true;
  state.platform = detectPlatform();
  state.isInstalled = detectStandalone();

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.deferredPrompt = event;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    state.deferredPrompt = null;
    state.isInstalled = true;
    notify();
  });

  if (window.matchMedia) {
    const mq = window.matchMedia('(display-mode: standalone)');
    const onChange = (e) => {
      state.isInstalled = Boolean(e.matches) || detectStandalone();
      notify();
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
  }

  if ('serviceWorker' in navigator) {
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    });

    const registerSw = () => {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
        if (reg.waiting) {
          state.waitingWorker = reg.waiting;
          state.updateAvailable = true;
          notify();
        }

        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              state.waitingWorker = nw;
              state.updateAvailable = true;
              notify();
            }
          });
        });

        // Automatically check for new cloud deployments on focus, reconnect, and every 15 minutes
        const checkUpdate = () => reg.update().catch(() => {});
        window.addEventListener('focus', checkUpdate);
        window.addEventListener('online', checkUpdate);
        setInterval(checkUpdate, 15 * 60 * 1000);
        checkUpdate();
      }).catch(() => {});
    };

    if (document.readyState === 'complete') {
      registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }
  }
}
