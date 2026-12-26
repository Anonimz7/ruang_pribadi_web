/* core/api.js — Centralized API client (mirrors Flutter ApiClient) */
import { store, bumpSessionGeneration, currentSessionGeneration } from './state.js';
import { ApiConfig } from './api-config.js';

const TIMEOUT = 30_000;

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * Ubah `detail` error FastAPI menjadi pesan yang bisa dibaca.
 * Untuk 422, detail adalah array objek validasi — dilempar mentah
 * ia berubah menjadi "[object Object]" di toast. Format: gabungkan
 * tiap item menjadi "lokasi: pesan".
 */
function _formatDetail(detail) {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail.map((d) => {
      const loc = Array.isArray(d?.loc) ? d.loc.join('.') : '';
      const msg = d?.msg || JSON.stringify(d);
      return loc ? `${loc}: ${msg}` : msg;
    }).join('; ');
  }
  if (detail && typeof detail === 'object') return JSON.stringify(detail);
  return null;
}

// E1: handler refresh didaftarkan auth.js (menghindari impor
// sirkular api<->auth). Single-flight ada di auth.refreshToken;
// di sini cukup panggil sekali lalu retry request sekali.
let _tokenRefresher = null;
export function setTokenRefresher(fn) {
  _tokenRefresher = fn;
}

const _NO_REFRESH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh'];

function _triggerSessionExpired() {
  bumpSessionGeneration();
  store.token = null;
  store.user = null;
  store.rank = 3;
  localStorage.removeItem('jwt_token');
  localStorage.removeItem('user_data');
}

/**
 * Build request headers, including Authorization if a token is stored.
 */
async function _buildHeaders(extra = {}) {
  const h = new Headers({ 'Content-Type': 'application/json', ...extra });
  const token = store.token;
  if (token) h.set('Authorization', `Bearer ${token}`);
  return h;
}

/**
 * Core request handler — all HTTP methods funnel through here.
 */
async function _request(method, path, { params, body, isMultipart = false, file, fieldName = 'file' } = {}, _retried = false) {
  const url = new URL(ApiConfig.baseUrl + ApiConfig.prefix + path);
  if (params) url.search = new URLSearchParams(params).toString();

  let options = { method, headers: await _buildHeaders() };

  if (isMultipart && file) {
    const form = new FormData();
    form.append(fieldName, file);
    if (body) {
      for (const [k, v] of Object.entries(body)) form.append(k, v);
    }
    // Keep headers (Authorization) but drop Content-Type —
    // the browser sets the correct multipart/form-data boundary.
    options.headers.delete('Content-Type');
    options.body = form; // Browser sets correct multipart headers
  } else if (body) {
    options.body = JSON.stringify(body);
  }

  // E1: token + generasi saat request mulai. 401 dari request
  // sesi lama tidak boleh menghapus sesi baru sesudah
  // logout/login akun lain.
  const requestToken = store.token;
  const requestGeneration = currentSessionGeneration();

  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), TIMEOUT);

  let res;
  try {
    res = await fetch(url.toString(), { ...options, signal: controller.signal });
  } catch (e) {
    clearTimeout(id);
    if (e.name === 'AbortError') {
      throw new ApiError('Cannot connect to the server. Please try again.', 408);
    }
    throw new ApiError('Tidak dapat terhubung ke server. Cek koneksi internet.', 0);
  }
  clearTimeout(id);

  let data;
  try {
    const text = await res.text();
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }

  if (res.ok) return data;
  if (res.status === 401) {
    const sameSession = requestGeneration === currentSessionGeneration()
      && store.token === requestToken;
    if (!sameSession) {
      // 401 milik sesi lama; sesi sekarang bukan urusannya.
      return null;
    }
    if (!_retried && requestToken && _tokenRefresher
        && !_NO_REFRESH_PATHS.includes(path)) {
      const newToken = await _tokenRefresher();
      if (newToken && store.token === newToken) {
        return _request(method, path,
          { params, body, isMultipart, file, fieldName }, true);
      }
      if (currentSessionGeneration() !== requestGeneration
          && store.token) {
        // Sesi berganti selama refresh (login akun lain);
        // jangan hapus sesi baru itu.
        return null;
      }
    }
    _triggerSessionExpired(); // Auto-logout on expired/invalid token
    return null;
  }
  const msg = _formatDetail(data?.detail) || `Error ${res.status}`;
  throw new ApiError(msg, res.status);
}

const Api = {
  get: (path, params) => _request('GET', path, { params }),
  post: (path, body) => _request('POST', path, { body }),
  put: (path, body) => _request('PUT', path, { body }),
  patch: (path, body) => _request('PATCH', path, { body }),
  delete: (path) => _request('DELETE', path),

async fetchTicket(purpose, resource) {
    // Purpose 'stream' wajib resource path persis (kontrak final
    // E2b): tiketnya reusable hanya untuk resource itu selama
    // 60 detik demi Range/seek, hanya GET /api/video/stream/.
    const body = resource ? { purpose, resource } : { purpose };
    const r = await _request('POST', '/auth/ticket', { body });
    if (!r?.ticket) {
      // Gagal terbit tidak boleh jatuh ke URL/koneksi tanpa auth.
      throw new ApiError('Gagal menerbitkan tiket akses', 401);
    }
    return r.ticket;
  },

  // URL download/stream bertiket purpose 'download'. Async:
  // pemanggil meminta URL saat klik, bukan saat render, agar
  // tiket 60 detik sekali pakai tidak kedaluwarsa di href.
  async getDownloadUrl(path) {
    const base = `${ApiConfig.baseUrl}${ApiConfig.prefix}${path}`;
    const ticket = await Api.fetchTicket('download');
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}ticket=${encodeURIComponent(ticket)}`;
  },

  // Buka download/stream di tab baru tanpa kena popup blocker:
  // tab kosong dibuka sinkron dalam gestur klik, lalu diarahkan
  // sesudah tiket terbit. Kegagalan menutup tab dan melempar
  // error agar pemanggil bisa toast.
  async openTicketedUrl(urlPromise) {
    const win = window.open('', '_blank');
    try {
      const url = await urlPromise;
      if (!win) {
        // Popup terblokir: jangan navigasi tab sama meninggalkan
        // SPA; lempar agar pemanggil toast.
        throw new ApiError(
          'Popup terblokir browser; izinkan popup untuk download', 0);
      }
      win.location = url;
    } catch (e) {
      if (win) win.close();
      throw e;
    }
  },

  // Special: multipart form upload (admin backup/proxy upload)
  multipartPost: (path, file, opts = {}) =>
    _request('POST', path, {
      isMultipart: true,
      file,
      fieldName: opts.fieldName,
      body: opts.extraFields || {},
    }),
};

export { ApiError };
export default Api;
