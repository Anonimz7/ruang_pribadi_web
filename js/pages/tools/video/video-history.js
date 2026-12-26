/* pages/video-history.js — Download History (Anti-Slop, Dart-parity) */
import { $, on, createEl, escapeHtml } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api from '../../../core/api.js';
import { toast } from '../../../ui/toast.js';
import { store } from '../../../core/state.js';
import { ApiConfig } from '../../../core/api-config.js';

/* ─── Helpers ─── */
function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '—';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatDate(dtVal) {
  if (!dtVal) return '';
  // Backend sends createdAt as epoch SECONDS (int(stat.st_mtime)).
  // JS Date treats bare numbers as epoch MILLISECONDS, so convert first.
  if (typeof dtVal === 'number' || (typeof dtVal === 'string' && /^\d+$/.test(dtVal.trim()))) {
    const epoch = Number(dtVal);
    const d2 = new Date(epoch * 1000);
    if (!isNaN(d2.getTime())) return formatDateObj(d2);
    return '';
  }
  const dt = new Date(dtVal);
  if (isNaN(dt.getTime())) return '';
  return formatDateObj(dt);
}

function formatDateObj(dt) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}/${dt.getFullYear()} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function getExt(filename) {
  if (!filename) return '';
  const parts = filename.split('.');
  return parts.length > 1 ? parts.pop().toUpperCase() : '';
}

/* ─── State ─── */
const state = {
  records: [],
  loading: true,
  error: null,
  ws: null,
  wsPingTimer: null,
};

/* Interval ping keepalive sama dengan video.js: backend Batch D (D4) menutup
   channel receive yang idle 300 detik (4408), jadi tanpa ping halaman ini
   berhenti menerima event selesai sesudah 5 menit diam. Nilai finalnya
   PENTING: 60 detik final keputusan user 2026-12-26, sama dengan video.js. */
const WS_KEEPALIVE_INTERVAL = 60_000;

/* Generasi mount: cleanup()/render() menaikkan angka ini sehingga kelanjutan
   async mount lama tidak me-render ke root yang sudah dilepas (pola T-09). */
let mountGeneration = 0;
function isCurrentMount(gen) { return gen === mountGeneration; }

/* ─── API ─── */
async function loadHistory() {
  const gen = mountGeneration;
  state.loading = true;
  renderList();
  try {
    const res = await Api.get('/video/history');
    if (!isCurrentMount(gen)) return; // unmount saat request berjalan
    const data = res?.data ?? res;
    // Bentuk tak terduga adalah kegagalan muat, bukan riwayat kosong.
    if (!Array.isArray(data)) throw new Error('Format respons riwayat tidak valid');
    state.records = data
      .filter(e => e && typeof e === 'object')
      .map(e => ({
        id: e.id ?? null,
        fileName: e.file_name,
        filePath: e.file_path,
        fileSize: e.file_size,
        createdAt: e.created_at,
      }));
    state.error = null;
    state.loading = false;
    renderList();
  } catch (e) {
    if (!isCurrentMount(gen)) return;
    state.loading = false;
    // Error disimpan sebagai state agar tampil persisten + bisa
    // dicoba lagi; records lama (bila ada) tidak dikosongkan.
    state.error = 'Failed to load history: ' + (e.message || e);
    toast(state.error, 'danger');
    renderList();
  }
}

async function deleteRecord(record) {
  if (!record.fileName) return;
  if (!confirm(`Delete "${record.fileName}" from device?`)) return;
  const gen = mountGeneration;
  try {
    await Api.delete('/video/' + encodeURIComponent(record.fileName));
    if (!isCurrentMount(gen)) return; // unmount saat request berjalan
    state.records = state.records.filter(r => r.fileName !== record.fileName);
    renderList();
    toast(`${record.fileName} dihapus`, 'success');
  } catch (e) {
    if (isCurrentMount(gen)) toast('Failed to delete: ' + (e.message || e), 'danger');
  }
}

function playVideo(record) {
  if (!record.fileName) return;
  // User object from /api/auth uses `id`, not `user_id`; accept both.
  const userId = store.user?.user_id || store.user?.id || store.username;
  if (!userId) return;
  // Backend route: /api/video/stream/{user_id}/{file_name} — streams inline
  // (no attachment header), so the browser actually plays the video.
  const url = ApiConfig.baseUrl + ApiConfig.prefix + '/video/stream/' + userId + '/' + encodeURIComponent(record.fileName);
  const resource = '/api/video/stream/' + userId + '/' + record.fileName;
  Api.openTicketedUrl(
    Api.fetchTicket('stream', resource)
      .then((ticket) => `${url}?ticket=${encodeURIComponent(ticket)}`))
    .catch((e) => toast('Stream gagal: ' + (e.message || e), 'danger'));
}

function downloadVideo(record) {
  if (!record.fileName) return;
  const userId = store.user?.user_id || store.user?.id || store.username;
  if (!userId) return;
  // Backend route: /api/video/download-file/{user_id}/{file_name} — sends
  // Content-Disposition: attachment, so the browser downloads the file.
  const url = ApiConfig.baseUrl + ApiConfig.prefix + '/video/download-file/' + userId + '/' + encodeURIComponent(record.fileName);
  Api.openTicketedUrl(
    Api.fetchTicket('download')
      .then((ticket) => `${url}?ticket=${encodeURIComponent(ticket)}`))
    .catch((e) => toast('Download gagal: ' + (e.message || e), 'danger'));
}

/* ─── WebSocket ─── */
function stopWsKeepalive() {
  if (state.wsPingTimer) { clearInterval(state.wsPingTimer); state.wsPingTimer = null; }
}

async function connectWebSocket() {
  if (!rootEl) return; // sudah unmount; jangan bangkitkan WS
  const gen = mountGeneration;
  const userId = store.user?.user_id || store.username;
  if (!userId) return;
  let wsUrl = ApiConfig.baseUrl.replace(/^http/, 'ws') + '/ws/video-progress/' + userId;
  let ticket;
  try {
    ticket = await Api.fetchTicket('video');
  } catch (_) { return; }
  if (!isCurrentMount(gen)) return;
  wsUrl += '?ticket=' + encodeURIComponent(ticket);
  let socket;
  try {
    socket = new WebSocket(wsUrl);
  } catch (_) { return; }
  state.ws = socket;
  socket.onopen = () => {
    if (!isCurrentMount(gen) || state.ws !== socket) return;
    stopWsKeepalive();
    state.wsPingTimer = setInterval(() => {
      if (state.ws === socket && socket.readyState === WebSocket.OPEN) {
        try { socket.send('ping'); } catch (_) {}
      }
    }, WS_KEEPALIVE_INTERVAL);
  };
  socket.onmessage = (event) => {
    if (!isCurrentMount(gen) || state.ws !== socket) return;
    try {
      const msg = JSON.parse(event.data);
      if (msg.status === 'completed' || msg.status === 'finished') {
        loadHistory();
      }
    } catch (_) {}
  };
  socket.onerror = () => {};
  socket.onclose = () => {
    // Socket lama tidak boleh menghentikan keepalive socket baru.
    if (state.ws === socket) {
      stopWsKeepalive();
      state.ws = null;
    }
  };
}

/* ─── DOM ─── */
let rootEl = null;
let listEl = null;

function renderHeader() {
  if (!rootEl) return; // sudah unmount
  const header = createEl('div', { style: { marginBottom: 'var(--s-5)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--s-3)' } });
  header.innerHTML = `
    <div>
      <h1 style="font-size:var(--text-lg);font-weight:700;margin-bottom:var(--s-1);">Download History</h1>
      <p style="color:var(--c-text-2);font-size:var(--text-sm);">List of videos already downloaded.</p>
    </div>
    <div style="display:flex;gap:var(--s-2);">
      <button class="btn btn--secondary" id="vh-refresh" aria-label="Refresh">
        ${icons.refresh} <span>Refresh</span>
      </button>
      <a href="#/video" class="btn btn--ghost" style="font-size:var(--text-sm);">
        ${icons.download} <span>Downloader</span>
      </a>
    </div>
  `;
  on(header.querySelector('#vh-refresh'), 'click', loadHistory);
  rootEl.appendChild(header);
}

function renderList() {
  if (!rootEl) return; // sudah unmount
  if (!listEl) {
    listEl = createEl('div', { class: 'video-history__list' });
    rootEl.appendChild(listEl);
  }

  if (state.loading) {
    listEl.innerHTML = `
      <div class="card" style="padding:var(--s-6);text-align:center;">
        <div class="spinner" style="width:32px;height:32px;border:3px solid var(--c-border);border-top-color:var(--c-primary);border-radius:50%;animation:spin 1s linear infinite;margin:0 auto var(--s-3);"></div>
        <div style="font-size:var(--text-sm);color:var(--c-text-2);">Loading history...</div>
      </div>
    `;
    return;
  }

  if (state.error && state.records.length === 0) {
    listEl.innerHTML = `
      <div class="empty" role="alert">
        <div class="empty__icon">${icons.download}</div>
        <div class="empty__title">Gagal memuat riwayat</div>
        <div class="empty__desc">${escapeHtml(state.error)}</div>
        <button class="btn btn--primary" id="vh-retry" type="button">Coba Lagi</button>
      </div>
    `;
    on(listEl.querySelector('#vh-retry'), 'click', loadHistory);
    return;
  }

  if (state.records.length === 0) {
    listEl.innerHTML = `
      <div class="empty">
        <div class="empty__icon">${icons.download}</div>
        <div class="empty__title">No downloads yet</div>
        <div class="empty__desc">Successfully downloaded videos will appear here.</div>
        <a href="#/video" class="btn btn--primary">Start Download</a>
      </div>
    `;
    return;
  }

  listEl.innerHTML = '';
  if (state.error) {
    const banner = createEl('div', {
      role: 'alert',
      style: { display: 'flex', gap: 'var(--s-3)', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--s-3)', color: 'var(--c-danger)' },
    });
    banner.appendChild(createEl('span', {}, [`${state.error} Menampilkan data terakhir yang berhasil dimuat.`]));
    const retryBtn = createEl('button', { class: 'btn btn--secondary btn--sm', type: 'button' }, ['Coba Lagi']);
    on(retryBtn, 'click', loadHistory);
    banner.appendChild(retryBtn);
    listEl.appendChild(banner);
  }
  state.records.forEach(record => {
    const ext = getExt(record.fileName);
    const size = formatBytes(record.fileSize);
    const date = formatDate(record.createdAt);

    const card = createEl('div', {
      class: 'card',
      style: {
        marginBottom: 'var(--s-3)',
        padding: 'var(--s-3) var(--s-4)',
        cursor: 'pointer',
        transition: 'border-color var(--dur-fast), box-shadow var(--dur-fast)',
      },
      tabindex: '0',
      role: 'button',
      'aria-label': `Putar video ${record.fileName || 'video'}`,
    });

    card.innerHTML = `
      <div style="display:flex;align-items:center;gap:var(--s-3);">
        <div style="width:48px;height:48px;background:var(--c-success-bg);border-radius:var(--radius);display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--c-success);">
          ${icons.play}
        </div>
        <div style="flex:1;min-width:0;">
          <div style="font-weight:600;font-size:var(--text-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:var(--s-1);">${escapeHtml(record.fileName || 'Video')}</div>
          <div style="display:flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;">
            ${ext ? `<span class="badge badge--primary">${escapeHtml(ext)}</span>` : ''}
            <span style="font-size:var(--text-xs);color:var(--c-text-3);">${escapeHtml(size)}</span>
            <span style="font-size:var(--text-xs);color:var(--c-text-3);">${escapeHtml(date)}</span>
          </div>
        </div>
        <div style="display:flex;gap:var(--s-1);flex-shrink:0;">
          <button class="btn btn--ghost btn--sm" style="padding:var(--s-2);width:36px;height:36px;min-width:36px;min-height:36px;color:var(--c-success);" aria-label="Putar video" data-play="${escapeHtml(record.fileName || '')}">
            ${icons.play}
          </button>
          <button class="btn btn--ghost btn--sm" style="padding:var(--s-2);width:36px;height:36px;min-width:36px;min-height:36px;color:var(--c-primary);" aria-label="Download video" data-download="${escapeHtml(record.fileName || '')}">
            ${icons.download}
          </button>
          <button class="btn btn--ghost btn--sm" style="padding:var(--s-2);width:36px;height:36px;min-width:36px;min-height:36px;color:var(--c-danger);" aria-label="Delete video" data-delete="${escapeHtml(record.fileName || '')}">
            ${icons.trash}
          </button>
        </div>
      </div>
    `;

    // Click card to play
    on(card, 'click', (e) => {
      if (e.target.closest('button')) return;
      playVideo(record);
    });
    on(card, 'keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        playVideo(record);
      }
    });

    // Button handlers
    const playBtn = card.querySelector('[data-play]');
    if (playBtn) on(playBtn, 'click', (e) => { e.stopPropagation(); playVideo(record); });

    const dlBtn = card.querySelector('[data-download]');
    if (dlBtn) on(dlBtn, 'click', (e) => { e.stopPropagation(); downloadVideo(record); });

    const delBtn = card.querySelector('[data-delete]');
    if (delBtn) on(delBtn, 'click', (e) => { e.stopPropagation(); deleteRecord(record); });

    listEl.appendChild(card);
  });
}

/* ─── Cleanup ─── */
function cleanup() {
  mountGeneration++; // kelanjutan async mount ini menjadi basi
  stopWsKeepalive();
  if (state.ws) { try { state.ws.close(); } catch (_) {} state.ws = null; }
  rootEl = null;
  listEl = null;
}

/* ─── Export ─── */
export function render() {
  cleanup(); // bersihkan mount lama bila router belum memanggilnya
  state.records = [];
  state.loading = true;
  state.error = null;
  state.ws = null;
  state.wsPingTimer = null;

  rootEl = createEl('div', { class: 'video-history-page', style: { maxWidth: '720px', margin: '0 auto', padding: 'var(--s-4)' } });

  // Add spinner keyframe if missing
  if (!document.getElementById('video-page-keyframes')) {
    const style = createEl('style', { id: 'video-page-keyframes' });
    style.textContent = `@keyframes spin { to { transform: rotate(360deg); } }`;
    document.head.appendChild(style);
  }

  renderHeader();
  renderList();

  loadHistory();
  connectWebSocket();

  rootEl._cleanup = cleanup;
  return rootEl;
}
