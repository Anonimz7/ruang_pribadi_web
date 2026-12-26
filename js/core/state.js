/* core/state.js — Reactive store */
const listeners = new Map();

export const store = new Proxy({
  user: null,
  token: null,
  username: '',
  tier: 'guest',
  rank: 3,
  pendingRoute: null,
  sessionGeneration: 0,
  theme: localStorage.getItem('rp-theme') || 'system',
  drawerOpen: false,
  currentPage: '/',
  activePortal: null,
  isLoading: false,
  toast: null,
  modal: null,
}, {
  set(target, key, value) {
    const old = target[key];
    target[key] = value;
    if (old !== value && listeners.has(key)) {
      listeners.get(key).forEach(cb => cb(value, old));
    }
    return true;
  }
});

export function subscribe(key, cb) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(cb);
  return () => listeners.get(key).delete(cb);
}

/**
 * E1: generasi sesi naik setiap sesi diganti/dibersihkan
 * (login, logout, refresh, ganti password, kedaluwarsa).
 * Respons async lama membandingkan generasi saat mulai dengan
 * generasi sekarang; bila berubah, respons itu milik sesi lama
 * dan tidak boleh menimpa atau menghapus sesi baru.
 */
export function bumpSessionGeneration() {
  store.sessionGeneration += 1;
  return store.sessionGeneration;
}

export function currentSessionGeneration() {
  return store.sessionGeneration;
}
