/* core/auth.js — Authentication layer (mirrors Flutter AuthApi) */
import Api, { ApiError, setTokenRefresher } from './api.js';
import { store, bumpSessionGeneration, currentSessionGeneration } from './state.js';
import { tierRank, isAdminRank } from './tiers.js';

/**
 * Decode JWT token payload (base64url) without external libraries.
 */
function decodeJWT(token) {
  try {
    const payload = token.split('.')[1];
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Check if token is expired (with 30s buffer).
 */
function isTokenExpired(token) {
  const payload = decodeJWT(token);
  if (!payload || !payload.exp) return true;
  return Date.now() >= (payload.exp * 1000 - 30_000);
}

/**
 * Derive effective rank from user payload (backend-provided rank wins).
 */
function userRank(user) {
  // E3: hanya rank numerik sungguhan yang dipercaya. Number(null),
  // Number(''), dan Number(false) semuanya 0 = rank admin, jadi
  // rank null/kosong dari backend tidak boleh menjadi admin;
  // jatuh ke rank tier (tier tak dikenal = guest).
  const rank = user?.rank;
  return typeof rank === 'number' && Number.isFinite(rank) && rank >= 0
    ? rank
    : tierRank(user?.tier);
}

/**
 * Persist user data + token to localStorage + Proxy store.
 */
function saveSession(token, user) {
  bumpSessionGeneration();
  localStorage.setItem('jwt_token', token);
  localStorage.setItem('user_data', JSON.stringify(user));
  store.token = token;
  store.user = user;
  store.username = user.username ?? '';
  store.tier = user.tier ?? 'guest';
  store.rank = userRank(user);
}

/**
 * Load session from localStorage into Proxy store.
 */
export async function loadSession() {
  const token = localStorage.getItem('jwt_token');
  const raw = localStorage.getItem('user_data');
  if (token && raw) {
    try {
      const user = JSON.parse(raw);
      store.token = token;
      store.user = user;
      store.username = user.username ?? '';
      store.tier = user.tier ?? 'guest';
      store.rank = userRank(user);
      return true;
    } catch {
      clearSession();
      return false;
    }
  }
  return false;
}

export function clearSession() {
  bumpSessionGeneration();
  store.token = null;
  store.user = null;
  store.username = '';
  store.tier = 'guest';
  store.rank = 3;
  localStorage.removeItem('jwt_token');
  localStorage.removeItem('user_data');
}

export const Auth = {
  /**
   * Login with username/password.
   * Returns the user object on success.
   */
  async login(username, password) {
    const generation = currentSessionGeneration();
    const r = await Api.post('/auth/login', { username, password });
    if (!r?.access_token) {
      throw new ApiError(r?.detail || 'Login failed', 401);
    }
    if (generation !== currentSessionGeneration()) {
      // Sesi lain sudah terpasang selama login ini berjalan;
      // respons yang lebih tua tidak menimpanya.
      return store.user;
    }
    saveSession(r.access_token, r.user ?? {});
    return store.user;
  },

  /**
   * Register a new account.
   */
  async register(username, password) {
    await Api.post('/auth/register', { username, password });
  },

  /**
   * Fetch /auth/me and refresh stored session data.
   * Handles auto-refresh if needed.
   */
  async me() {
    const generation = currentSessionGeneration();
    let token = store.token;
    if (token && isTokenExpired(token)) {
      // Attempt token refresh before calling /me
      token = await refreshToken();
      if (!token) throw new Error('Your session has expired. Please log in again.');
    }
    const r = await Api.get('/auth/me');
    if (!r) throw new Error('You must log in to access this feature.');
    if (generation !== currentSessionGeneration()
        && store.token !== token) {
      // Logout/login akun lain selama /me berjalan: data user
      // lama tidak boleh menimpa sesi baru. (Refresh token sesi
      // yang sama menaikkan generasi tetapi token hasil refresh
      // yang dipakai di bawah.)
      if (!store.token) {
        throw new Error('Your session has expired. Please log in again.');
      }
      return store.user;
    }
    saveSession(store.token || token || '', r);
    return store.user;
  },

  async logout() {
    await clearSession();
  },

  async changePassword(oldPassword, newPassword) {
    const generation = currentSessionGeneration();
    const r = await Api.put('/auth/change-password', {
      old_password: oldPassword,
      new_password: newPassword,
    });
    // Ganti password mencabut token lama (pwdv tidak cocok lagi);
    // backend mengembalikan token segar dan sesi harus diganti
    // sekarang, kalau tidak request berikutnya 401 auto-logout.
    if (r?.access_token
        && generation === currentSessionGeneration()) {
      saveSession(r.access_token, r.user ?? store.user ?? {});
    }
    return r;
  },

  /**
   * Rank-based access check (rank 0 = tertinggi, murni tier):
   *   rank <= minTier  ->  dapat akses.
   * minTier default = tier dasar -> semua user login (rank <= max) lolos.
   */
  canAccess(appKey, minTier) {
    // E3 default-deny: minTier tidak dikenal/tidak valid berarti
    // tidak ada yang boleh, bukan tier dasar untuk semua orang.
    if (typeof minTier !== 'number' || !Number.isFinite(minTier)) {
      return false;
    }
    return store.rank <= minTier;
  },

  // Bacaan cepat: apakah user berguna admin (rank tertinggi).
  isAdmin() {
    return isAdminRank(store.rank);
  },

  isLoggedIn() {
    return !!store.token;
  },
};

let refreshPromise = null;

/**
 * Refresh JWT token — returns new token or null.
 * Mirrors the implicit token rotation pattern used in Flutter's ApiClient.
 */
async function refreshToken() {
  if (refreshPromise) return refreshPromise; // Deduplicate concurrent refresh calls
  const promise = _doRefresh();
  refreshPromise = promise;
  try {
    return await promise;
  } finally {
    if (refreshPromise === promise) refreshPromise = null;
  }
}

async function _doRefresh() {
  const token = store.token;
  const generation = currentSessionGeneration();
  if (!token) return null;
  try {
    // Backend uses /auth/refresh to issue a new token
    const r = await Api.post('/auth/refresh', { token });
    if (generation !== currentSessionGeneration()
        || store.token !== token) {
      // Sesi berganti selama refresh: token hasil refresh sesi
      // lama dibuang, sesi sekarang yang berlaku.
      return store.token || null;
    }
    if (r?.access_token && !isTokenExpired(r.access_token)) {
      saveSession(r.access_token, store.user || {});
      return r.access_token;
    }
    return null;
  } catch {
    return null;
  }
}

// E1: api.js memakai refresh ini untuk retry sekali sesudah 401.
setTokenRefresher(refreshToken);

// Menu config loading is handled separately by drawer.js
// to avoid circular dependencies (menu-config imports ui/icons)