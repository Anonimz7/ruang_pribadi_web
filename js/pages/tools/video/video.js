/* pages/video.js — Video Downloader (Anti-Slop, Dart-parity) v2 */
import { $, on, createEl, escapeHtml, safeUrlRaw } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api from '../../../core/api.js';
import { toast } from '../../../ui/toast.js';
import { store } from '../../../core/state.js';
import { ApiConfig } from '../../../core/api-config.js';

/* ─── Constants ─── */
const PERSIST_KEY = 'video_downloader_active';
const POLL_INTERVAL = 10_000;
// Backend Batch D (D4) menutup channel receive WebSocket yang idle 300 detik
// (4408) walau progress mengalir keluar, jadi klien wajib mengirim keepalive
// berkala; isi pesan diabaikan server, cukup 'ping'.
// TODO(ORCA): konfirmasi interval ping final (usulan 60 detik, jauh di bawah
// batas idle 300 detik backend); selesai bila ORCA menyetujui 60 detik atau
// menetapkan nilai lain, lalu penanda ini dihapus.
const WS_KEEPALIVE_INTERVAL = 60_000;

/* ─── Helpers (mirrors download_model.dart) ─── */
function formatDuration(sec) {
  if (sec == null) return '';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const pad = n => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '—';
  const k = 1024, sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function vcodecLabel(vcodec) {
  if (!vcodec || vcodec === 'none') return '';
  const lc = vcodec.toLowerCase();
  if (lc.includes('av01')) return 'AV1';
  if (lc.includes('avc') || lc.includes('h264')) return 'H264';
  if (lc.includes('vp09')) return 'VP9';
  if (lc.includes('vp9')) return 'VP9';
  if (lc.includes('hevc') || lc.includes('h265')) return 'HEVC';
  if (lc.includes('av1')) return 'AV1';
  return vcodec.toUpperCase();
}

function acodecLabel(acodec) {
  if (!acodec || acodec === 'none') return '';
  const lc = acodec.toLowerCase();
  if (lc.includes('mp4a') || lc.includes('aac')) return 'AAC';
  if (lc.includes('opus')) return 'OPUS';
  if (lc.includes('mp3') || lc.includes('mpga')) return 'MP3';
  if (lc.includes('vorbis')) return 'VORBIS';
  if (lc.includes('flac')) return 'FLAC';
  return acodec.toUpperCase();
}

function isVideoOnly(f) {
  return f.vcodec && f.vcodec !== 'none' && (!f.acodec || f.acodec === 'none');
}

function isAudioOnly(f) {
  return f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none');
}

function hasBothCodecs(f) {
  return !isVideoOnly(f) && !isAudioOnly(f) && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none';
}

function formatLabel(f) {
  const parts = [];
  if (f.resolution && f.resolution !== 'audio only') parts.push(f.resolution);
  if (f.ext) parts.push(f.ext.toUpperCase());
  if (f.fps && f.fps > 30) parts.push(`${f.fps}fps`);
  return parts.join(' · ') || (f.format_note || f.format_id || 'Unknown');
}

function groupByResolution(formats) {
  const groups = {};
  for (const f of formats) {
    if (isAudioOnly(f)) continue;
    const res = f.resolution || '';
    if (!res || res === 'audio only') continue;
    let key = null;
    const whMatch = /^\s*(\d{2,5})\s*x\s*(\d{2,5})\s*$/.exec(res);
    if (whMatch) key = `${whMatch[1]}p`;
    else {
      const noteMatch = /(\d{3,4})p/.exec(f.format_note || '');
      if (noteMatch) key = `${noteMatch[1]}p`;
    }
    key = key || 'Lainnya';
    if (!groups[key]) groups[key] = [];
    groups[key].push(f);
  }
  for (const key of Object.keys(groups)) {
    groups[key].sort((a, b) => {
      const aC = hasBothCodecs(a) ? 1 : 0, bC = hasBothCodecs(b) ? 1 : 0;
      return bC - aC;
    });
  }
  const sorted = Object.entries(groups).sort((a, b) => {
    const aN = parseInt(a[0].replace(/\D/g, ''), 10) || 0;
    const bN = parseInt(b[0].replace(/\D/g, ''), 10) || 0;
    return bN - aN;
  });
  return Object.fromEntries(sorted);
}

/* ─── State ─── */
const state = {
  url: '', extracting: false, videoInfo: null, selectedFormat: null,
  audioOnly: false, groupExpanded: {}, audioExpanded: true,
  downloading: false, progress: 0, downloadStatus: '', downloadId: null,
  downloadSpeed: null, downloadEta: null, error: null,
  activeDownloads: [], ws: null, wsRetries: 0, wsReconnectTimer: null,
  wsPingTimer: null, pollTimer: null, activePollTimer: null,
};

/* Generasi mount: cleanup()/render() menaikkan angka ini sehingga kelanjutan
   async, timer, dan handler socket dari mount lama bisa dikenali basi dan
   tidak membangkitkan polling/WS/render sesudah halaman ditinggalkan (T-09). */
let mountGeneration = 0;
function isCurrentMount(gen) { return gen === mountGeneration; }

/* ─── Persistence ─── */
function saveDownloadState(downloadId, url, formatId, audioOnly) {
  localStorage.setItem(PERSIST_KEY, JSON.stringify({
    download_id: downloadId, url, format_id: formatId, audio_only: audioOnly,
    progress: 0, status: 'downloading',
    started_at: new Date().toISOString(),
  }));
}

function savePersistedProgress(progress, status) {
  // Keep localStorage in sync so a refresh restores instantly (~0ms) with
  // the last known progress, then reconciles with the server in background.
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (typeof progress === 'number') data.progress = progress;
    if (status) data.status = status;
    localStorage.setItem(PERSIST_KEY, JSON.stringify(data));
  } catch (_) {}
}

function clearDownloadState() { localStorage.removeItem(PERSIST_KEY); }

async function restorePersistedDownload() {
  const gen = mountGeneration;
  const raw = localStorage.getItem(PERSIST_KEY);
  if (!raw) return;
  let data = null;
  try { data = JSON.parse(raw); } catch (_) { clearDownloadState(); return; }
  const downloadId = data.download_id;
  if (!downloadId) { clearDownloadState(); return; }

  // Optimistic restore: show the card IMMEDIATELY from local state — no
  // network round trip. The server reconciles the real progress below.
  state.downloading = true; state.downloadId = downloadId;
  state.progress = data.progress || 0;
  state.downloadStatus = data.status === 'interrupted' ? 'Reconnecting...' : 'Downloading...';
  state.error = null;
  startStatusPolling(downloadId); connectProgressWebSocket();
  renderAll();

  // Reconcile with server in background.
  try {
    const status = await Api.get('/video/status/' + downloadId);
    if (!isCurrentMount(gen)) return; // unmount saat request berjalan (T-09)
    const st = status?.status || 'not_found';
    if (st === 'downloading' || st === 'interrupted') {
      state.progress = status?.progress || state.progress;
      state.downloadStatus = st === 'interrupted' ? 'Reconnecting...' : 'Downloading...';
      savePersistedProgress(state.progress, st);
      renderProgress();
    } else if (st === 'completed') {
      stopPolling(); clearDownloadState(); state.downloading = false; state.progress = 100;
      state.downloadStatus = 'Done!';
      toast('Download selesai: ' + (status?.file_name || ''), 'success');
      renderAll();
    } else if (st === 'failed') {
      stopPolling(); clearDownloadState(); state.downloading = false;
      state.error = 'Download failed: ' + (status?.error || 'Unknown error');
      renderAll();
    } else {
      // 'not_found' — backend record disappeared (restart cleanup etc).
      stopPolling(); clearDownloadState(); state.downloading = false;
      state.downloadId = null; state.downloadStatus = ''; state.error = null;
      renderAll();
    }
  } catch (_) {}
}

/* ─── Active downloads ─── */
async function checkActiveDownloads() {
  const gen = mountGeneration;
  try {
    const res = await Api.get('/video/active');
    if (!isCurrentMount(gen)) return; // unmount saat request berjalan (T-09)
    const items = (res?.data || res || []).map(e => ({ ...e }));
    state.activeDownloads = items;
    if (items.length === 0 && state.activePollTimer) {
      clearInterval(state.activePollTimer); state.activePollTimer = null;
    }
    renderActiveDownloads();
  } catch (_) {}
}

function startActiveDownloadsPolling() {
  if (!rootEl) return; // sudah unmount; jangan bangkitkan polling (T-09)
  if (state.activePollTimer) clearInterval(state.activePollTimer);
  const gen = mountGeneration;
  state.activePollTimer = setInterval(() => {
    if (isCurrentMount(gen)) checkActiveDownloads();
  }, POLL_INTERVAL);
}

/* ─── WebSocket ─── */
function stopWsKeepalive() {
  if (state.wsPingTimer) { clearInterval(state.wsPingTimer); state.wsPingTimer = null; }
}

function closeProgressWebSocket() {
  stopWsKeepalive();
  if (state.ws) {
    // Tandai penutupan disengaja supaya onclose tidak menjadwalkan reconnect
    // sesudah cleanup/ganti socket (T-09).
    state.ws._intentionalClose = true;
    try { state.ws.close(); } catch (_) {}
    state.ws = null;
  }
}

function connectProgressWebSocket() {
  if (!rootEl) return; // sudah unmount; jangan bangkitkan WS (T-09)
  closeProgressWebSocket();
  if (state.wsReconnectTimer) { clearTimeout(state.wsReconnectTimer); state.wsReconnectTimer = null; }
  const userId = store.user?.user_id || store.username;
  if (!userId) return;
  state.wsRetries = 0;
  openProgressWebSocket();
}

async function openProgressWebSocket() {
  const gen = mountGeneration;
  const userId = store.user?.user_id || store.username;
  if (!userId) return;
  let wsUrl = ApiConfig.baseUrl.replace(/^http/, 'ws') + '/ws/video-progress/' + userId;
  // Tiket segar tiap koneksi/reconnect; URL bertiket lama tidak dipakai ulang.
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
    // Ping keepalive berkala (lihat WS_KEEPALIVE_INTERVAL); hanya untuk
    // socket yang masih aktif pada mount yang sama.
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
      const fn = msg.filename;
      // Strict filter (Bug 14): while tracking one download, ignore snapshot
      // messages and progress from any OTHER download. Snapshot entries sent
      // by the server on connect also carry filenames, so they are dropped
      // here instead of corrupting the current progress UI.
      if (state.downloadId && (!fn || fn !== state.downloadId)) return;
      if (msg.status === 'downloading') {
        state.progress = msg.progress || 0;
        state.downloadSpeed = msg.speed || null;
        state.downloadEta = msg.eta || null;
        state.downloadStatus = `Downloading... ${(Number(state.progress) || 0).toFixed(1)}%`;
        savePersistedProgress(state.progress, 'downloading');
        renderProgress();
      } else if (msg.status === 'completed') {
        clearDownloadState(); state.downloading = false; state.progress = 100;
        state.downloadStatus = 'Done!'; state.downloadId = null;
        state.downloadSpeed = null; state.downloadEta = null;
        stopPolling(); checkActiveDownloads(); toast('Download selesai!', 'success');
        renderAll();
      } else if (msg.status === 'error') {
        clearDownloadState(); state.downloading = false;
        state.error = 'Download failed: ' + (msg.message || 'Unknown');
        state.downloadId = null; state.downloadSpeed = null; state.downloadEta = null;
        stopPolling(); checkActiveDownloads(); renderAll();
      } else if (msg.status === 'cancelled') {
        clearDownloadState(); state.downloading = false; state.downloadStatus = 'Cancelled';
        state.downloadId = null; state.downloadSpeed = null; state.downloadEta = null;
        stopPolling(); checkActiveDownloads(); renderAll();
      }
    } catch (_) {}
  };
  socket.onerror = () => { try { socket.close(); } catch (_) {} };
  socket.onclose = (event) => {
    // Socket lama tidak boleh mengosongkan handle socket baru, menghentikan
    // keepalive socket baru, atau menjadwalkan reconnect (T-09).
    const isActiveSocket = state.ws === socket;
    if (isActiveSocket) {
      stopWsKeepalive();
      state.ws = null;
    }
    if (!isActiveSocket || socket._intentionalClose || !isCurrentMount(gen)) return;
    // Auto-reconnect with exponential backoff while a download is active (Bug 7).
    // Skip reconnecting when the server explicitly rejected us (4401 auth) —
    // retrying would loop forever on an invalid/expired token.
    if (state.downloading && state.downloadId && (!event || event.code !== 4401)) {
      const delay = Math.min(500 * Math.pow(2, state.wsRetries || 0), 10000);
      state.wsRetries = (state.wsRetries || 0) + 1;
      state.wsReconnectTimer = setTimeout(() => {
        if (isCurrentMount(gen)) openProgressWebSocket();
      }, delay);
    }
  };
}

/* ─── Polling fallback ─── */
function startStatusPolling(downloadId) {
  if (!rootEl) return; // sudah unmount; jangan bangkitkan polling (T-09)
  stopPolling();
  const gen = mountGeneration;
  state.pollTimer = setInterval(async () => {
    if (!isCurrentMount(gen)) return;
    if (!state.downloading || !state.downloadId) { stopPolling(); return; }
    try {
      const status = await Api.get('/video/status/' + state.downloadId);
      if (!isCurrentMount(gen)) return; // unmount saat request berjalan (T-09)
      const st = status?.status || 'not_found';
      const pct = status?.progress || 0, speed = status?.speed || null, eta = status?.eta || null;
      if (st === 'downloading' || st === 'interrupted') {
        state.progress = pct; state.downloadSpeed = speed; state.downloadEta = eta;
        state.downloadStatus = `Downloading... ${pct.toFixed(1)}%`;
        savePersistedProgress(pct, st);
        renderProgress();
      } else if (st === 'completed') {
        stopPolling(); clearDownloadState(); state.downloading = false; state.progress = 100;
        state.downloadStatus = 'Done!'; state.downloadId = null;
        state.downloadSpeed = null; state.downloadEta = null;
        toast('Download selesai: ' + (status?.file_name || ''), 'success'); renderAll();
      } else if (st === 'failed') {
        stopPolling(); clearDownloadState(); state.downloading = false;
        state.error = 'Download failed: ' + (status?.error || 'Unknown error');
        state.downloadId = null; state.downloadSpeed = null; state.downloadEta = null;
        renderAll();
      } else {
        // 'not_found' (or any other): the backend record disappeared — e.g.
        // server restart cleaned up an interrupted entry, or the download
        // was never tracked. Stop polling instead of looping forever.
        stopPolling(); clearDownloadState(); state.downloading = false;
        state.downloadId = null; state.downloadStatus = '';
        state.downloadSpeed = null; state.downloadEta = null; state.error = null;
        renderAll();
      }
    } catch (_) {}
  }, POLL_INTERVAL);
}

function stopPolling() {
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
}

/* ─── Cancel ─── */
async function cancelDownload(downloadId) {
  if (!confirm('Cancel Download?\nTemp/fragment files will be cleaned up.')) return;
  const gen = mountGeneration;
  try {
    await Api.post('/video/cancel/' + downloadId, {});
    if (!isCurrentMount(gen)) return; // unmount saat request berjalan (T-09)
    if (state.downloadId === downloadId) {
      clearDownloadState(); state.downloading = false; state.downloadId = null;
      state.downloadSpeed = null; state.downloadEta = null; state.downloadStatus = '';
      stopPolling();
    }
    await checkActiveDownloads();
    if (!isCurrentMount(gen)) return;
    toast('Download dibatalkan', 'warn'); renderAll();
  } catch (e) {
    if (isCurrentMount(gen)) toast('Failed to cancel: ' + (e.message || e), 'danger');
  }
}

/* ─── Extract ─── */
async function doExtract() {
  const gen = mountGeneration;
  const url = state.url.trim();
  if (!url) { state.error = 'Enter a video URL'; renderError(); return; }
  state.extracting = true; state.error = null; state.videoInfo = null;
  state.selectedFormat = null; state.groupExpanded = {};
  updateExtractButton(true);
  renderError(); renderVideoInfo(); renderFormatSelector(); renderDownloadButton();
  try {
    const res = await Api.post('/video/extract', { url });
    if (!isCurrentMount(gen)) return; // unmount saat request berjalan (T-09)
    const data = res?.data || res;
    if (!data) throw new Error('Empty response from server');
    state.videoInfo = data; state.extracting = false;
    const formats = data.formats || [];
    const resGroups = groupByResolution(formats);
    let best = null;
    if (resGroups['1280p']) best = resGroups['1280p'][0];
    if (!best) { const fk = Object.keys(resGroups)[0]; if (fk) best = resGroups[fk][0]; }
    state.selectedFormat = best;
    let expandKey = Object.keys(resGroups)[0];
    if (resGroups['1280p']) expandKey = '1280p';
    if (expandKey) state.groupExpanded[expandKey] = true;
    updateExtractButton(false);
    renderVideoInfo(); renderFormatSelector(); renderDownloadButton();
  } catch (e) {
    if (!isCurrentMount(gen)) return;
    state.extracting = false;
    state.error = 'Failed: ' + (e.message || e).replace(/^Exception: /, '');
    updateExtractButton(false);
    renderError();
  }
}

/* ─── Download ─── */
async function doDownload() {
  const gen = mountGeneration;
  if (!state.selectedFormat && !state.audioOnly) return;
  const url = state.url.trim();
  const audioOnly = state.audioOnly;
  const formatId = audioOnly ? 'bestaudio' : (state.selectedFormat?.format_id || 'best');
  state.downloading = true; state.progress = 0; state.downloadStatus = 'Memulai...';
  state.downloadSpeed = null; state.downloadEta = null; state.error = null;
  renderAll();
  connectProgressWebSocket();
  try {
    const res = await Api.post('/video/download', {
      url, format_id: formatId, audio_only: state.audioOnly, title: state.videoInfo?.title,
    });
    const data = res?.data || res;
    const downloadId = data?.download_id;
    if (!isCurrentMount(gen)) {
      // Download sudah terlanjur dimulai di server; simpan persist saja agar
      // kunjungan berikutnya me-restore, tanpa polling/WS/render (T-09).
      if (downloadId) saveDownloadState(downloadId, url, formatId, audioOnly);
      return;
    }
    if (downloadId) {
      state.downloadId = downloadId;
      saveDownloadState(downloadId, url, formatId, state.audioOnly);
      startStatusPolling(downloadId); startActiveDownloadsPolling();
    }
    renderAll();
  } catch (e) {
    if (!isCurrentMount(gen)) return;
    stopPolling();
    const errMsg = 'Download failed: ' + (e.message || e).replace(/^Exception: /, '');
    state.downloading = false; state.error = errMsg; state.downloadSpeed = null;
    state.downloadEta = null; state.downloadId = null;
    clearDownloadState(); toast(errMsg, 'danger'); renderAll();
  }
}

/* ─── Paste ─── */
async function pasteFromClipboard() {
  const gen = mountGeneration;
  try {
    const text = await navigator.clipboard.readText();
    if (!isCurrentMount(gen)) return;
    if (text) {
      state.url = text;
      const input = $('.video-page__url-input');
      if (input) { input.value = text; input.focus(); }
    }
  } catch (_) { if (isCurrentMount(gen)) toast('Cannot access clipboard', 'warn'); }
}

/* ─── DOM Refs ─── */
let rootEl = null;
let refs = {};

/* ─── Render: Toolbar (rendered ONCE, never re-rendered) ─── */
function renderToolbarOnce() {
  const toolbar = createEl('div', { class: 'video-page__toolbar' });

  const row = createEl('div', {
    style: { display: 'flex', gap: 'var(--s-3)', flexWrap: 'wrap', alignItems: 'stretch' }
  });

  // URL input
  const inputWrap = createEl('div', { style: { flex: '1 1 240px', display: 'flex', flexDirection: 'column', gap: 'var(--s-1)' } });
  const input = createEl('input', {
    type: 'url',
    class: 'field__input video-page__url-input',
    placeholder: 'Paste video URL here...',
    value: state.url,
    'aria-label': 'Video URL',
  });
  on(input, 'input', (e) => { state.url = e.target.value; });
  on(input, 'keydown', (e) => { if (e.key === 'Enter') doExtract(); });
  inputWrap.appendChild(input);
  row.appendChild(inputWrap);

  // Paste button
  const pasteBtn = createEl('button', {
    class: 'btn btn--secondary',
    'aria-label': 'Paste from clipboard',
    title: 'Paste from clipboard',
  });
  pasteBtn.innerHTML = `${icons.copy} <span>Paste</span>`;
  on(pasteBtn, 'click', pasteFromClipboard);
  row.appendChild(pasteBtn);

  // Extract button
  const extractBtn = createEl('button', {
    class: 'btn btn--primary video-page__extract-btn',
    'aria-label': 'Extract video',
  });
  extractBtn.disabled = state.extracting;
  extractBtn.innerHTML = `${icons.search} <span>Extract</span>`;
  on(extractBtn, 'click', doExtract);
  row.appendChild(extractBtn);

  toolbar.appendChild(row);

  // Nav links
  const navRow = createEl('div', {
    style: { display: 'flex', gap: 'var(--s-3)', marginTop: 'var(--s-3)', flexWrap: 'wrap' }
  });
  const historyLink = createEl('a', {
    href: '#/video-history',
    class: 'btn btn--ghost',
    style: { padding: 'var(--s-2) var(--s-3)', fontSize: 'var(--text-sm)' },
  });
  historyLink.innerHTML = `${icons['history']} <span>Download History</span>`;
  navRow.appendChild(historyLink);
  toolbar.appendChild(navRow);

  refs.toolbar = toolbar;
  refs.input = input;
  refs.extractBtn = extractBtn;
  refs.extractBtnLabel = extractBtn.querySelector('span');
  refs.extractBtnIcon = extractBtn.firstChild;
  rootEl.appendChild(toolbar);
}

function updateExtractButton(isExtracting) {
  if (!refs.extractBtn) return;
  refs.extractBtn.disabled = isExtracting;
  if (isExtracting) {
    refs.extractBtn.innerHTML = `<span class="spinner" style="width:18px;height:18px;border:2px solid rgba(255,255,255,0.3);border-top-color:#fff;border-radius:50%;animation:spin 1s linear infinite;display:inline-block;vertical-align:middle;margin-right:6px;"></span><span>Extract</span>`;
  } else {
    refs.extractBtn.innerHTML = `${icons.search} <span>Extract</span>`;
  }
}

/* ─── Render: Error ─── */
function renderError() {
  if (!rootEl) return; // sudah unmount (T-09)
  let el = refs.error;
  if (!state.error) {
    if (el) { el.remove(); refs.error = null; }
    return;
  }
  if (!el) {
    el = createEl('div', { class: 'video-page__error' });
    refs.error = el;
    rootEl.appendChild(el);
  }
  el.style.cssText = 'display:flex;align-items:flex-start;gap:var(--s-3);padding:var(--s-3);background:var(--c-danger-bg);border:1px solid var(--c-danger);border-radius:var(--radius);margin-top:var(--s-4);animation:fadeIn var(--dur-fast) var(--ease);';
  el.innerHTML = `<span style="color:var(--c-danger);flex-shrink:0;margin-top:1px;">${icons['alert-circle']}</span><span style="color:var(--c-danger);font-size:var(--text-sm);line-height:1.5;">${escapeHtml(state.error)}</span>`;
}

/* ─── Render: Active downloads ─── */
function renderActiveDownloads() {
  if (!rootEl) return; // sudah unmount (T-09)
  let el = refs.active;
  if (state.activeDownloads.length === 0) {
    if (el) { el.remove(); refs.active = null; }
    return;
  }
  if (!el) {
    el = createEl('div', { class: 'card', style: { marginTop: 'var(--s-4)', background: 'var(--c-primary-bg)' } });
    refs.active = el;
    rootEl.appendChild(el);
  }
  const itemsHtml = state.activeDownloads.map(dl => {
    const fn = dl.filename || '...', pct = Math.min(100, Math.max(0, Number(dl.progress) || 0)).toFixed(1);
    const speed = dl.speed || '', eta = dl.eta || '', status = dl.status || 'downloading';
    const isInterrupted = status === 'interrupted';
    const iconColor = isInterrupted ? 'var(--c-warn)' : 'var(--c-primary)';
    const iconSvg = isInterrupted ? icons['refresh'] : icons['download'];
    return `
      <div style="margin-top:var(--s-3);padding-top:var(--s-3);border-top:1px solid var(--c-border);">
        <div style="display:flex;align-items:center;gap:var(--s-2);margin-bottom:var(--s-2);">
          <span style="color:${iconColor};flex-shrink:0;">${iconSvg}</span>
          <span style="font-size:var(--text-sm);font-weight:500;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(fn)}</span>
          <span style="font-size:var(--text-sm);font-weight:600;">${pct}%</span>
          <button class="btn btn--ghost btn--sm video-page__cancel-btn" style="padding:var(--s-1);width:28px;height:28px;min-width:28px;min-height:28px;color:var(--c-danger);" aria-label="Cancel download" data-cancel="${escapeHtml(fn)}">${icons['x']}</button>
        </div>
        <div class="progress"><div class="progress__bar" style="width:${pct}%;"></div></div>
        ${(speed || eta) ? `<div style="display:flex;justify-content:space-between;margin-top:var(--s-1);font-size:var(--text-xs);color:var(--c-text-3);"><span>${escapeHtml(speed)}</span><span>Sisa ${escapeHtml(eta)}</span></div>` : ''}
      </div>`;
  }).join('');

  el.innerHTML = `
    <div class="card__head" style="margin-bottom:var(--s-3);">
      <div style="display:flex;align-items:center;gap:var(--s-2);font-size:var(--text-sm);font-weight:600;">
        <span class="spinner" style="width:16px;height:16px;border:2px solid var(--c-border);border-top-color:var(--c-primary);border-radius:50%;animation:spin 1s linear infinite;display:inline-block;"></span>
        ${state.activeDownloads.length} download sedang berjalan
      </div>
      <a href="#/video-history" class="btn btn--ghost btn--sm" style="font-size:var(--text-xs);">View History</a>
    </div>
    ${itemsHtml}`;

  el.querySelectorAll('.video-page__cancel-btn').forEach(btn => {
    on(btn, 'click', () => cancelDownload(btn.dataset.cancel));
  });
}

/* ─── Render: Extracting ─── */
function renderExtracting() {
  if (!rootEl) return; // sudah unmount (T-09)
  let el = refs.extracting;
  if (!state.extracting) {
    if (el) { el.remove(); refs.extracting = null; }
    return;
  }
  if (!el) {
    el = createEl('div', { class: 'card', style: { marginTop: 'var(--s-4)', textAlign: 'center', padding: 'var(--s-6)' } });
    refs.extracting = el;
    rootEl.appendChild(el);
  }
  el.innerHTML = `<div class="spinner" style="width:32px;height:32px;border:3px solid var(--c-border);border-top-color:var(--c-primary);border-radius:50%;animation:spin 1s linear infinite;margin:0 auto var(--s-3);"></div><div style="font-size:var(--text-sm);color:var(--c-text-2);">Menganalisis video...</div>`;
}

/* ─── Render: Video Info ─── */
function renderVideoInfo() {
  if (!rootEl) return; // sudah unmount (T-09)
  let el = refs.info;
  if (!state.videoInfo || state.extracting) {
    if (el) { el.remove(); refs.info = null; }
    return;
  }
  if (!el) {
    el = createEl('div', { class: 'card', style: { marginTop: 'var(--s-4)', overflow: 'hidden' } });
    refs.info = el;
    rootEl.appendChild(el);
  }
  const info = state.videoInfo, thumb = info.thumbnail, duration = formatDuration(info.duration);
  const uploader = info.uploader || '', formatCount = (info.formats || []).length;
  el.innerHTML = '';

  const thumbWrap = createEl('div', { style: { position: 'relative', width: '100%', height: '200px', background: 'var(--c-surface-2)', borderRadius: 'var(--radius)', overflow: 'hidden', marginBottom: 'var(--s-3)' } });
  if (thumb) {
    const img = createEl('img', { src: safeUrlRaw(thumb), alt: 'Thumbnail', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' }, loading: 'lazy' });
    on(img, 'error', () => {
      thumbWrap.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--c-text-3);"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>`;
    });
    thumbWrap.appendChild(img);
  } else {
    thumbWrap.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--c-text-3);"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>`;
  }
  if (duration) {
    const badge = createEl('div', { style: { position: 'absolute', bottom: '8px', right: '8px', background: 'rgba(0,0,0,0.85)', color: '#fff', padding: '2px 8px', borderRadius: '4px', fontSize: 'var(--text-xs)', fontWeight: 500 } });
    badge.textContent = duration;
    thumbWrap.appendChild(badge);
  }
  el.appendChild(thumbWrap);

  const body = createEl('div', { style: { padding: '0 var(--s-1)' } });
  body.innerHTML = `
    <div style="font-weight:600;font-size:var(--text-md);line-height:1.3;margin-bottom:var(--s-2);word-break:break-word;">${escapeHtml(info.title || 'Unknown')}</div>
    <div style="display:flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;">
      ${uploader ? `<span style="font-size:var(--text-sm);color:var(--c-text-2);display:flex;align-items:center;gap:var(--s-1);"><span style="color:var(--c-text-3);">${icons.user}</span>${escapeHtml(uploader)}</span>` : ''}
      <span class="badge badge--neutral">${formatCount} format</span>
    </div>`;
  el.appendChild(body);
}

/* ─── Render: Format Selector ─── */
function renderFormatSelector() {
  if (!rootEl) return; // sudah unmount (T-09)
  let el = refs.formats;
  if (!state.videoInfo || state.extracting || state.downloading) {
    if (el) { el.remove(); refs.formats = null; }
    return;
  }
  if (!el) {
    el = createEl('div', { class: 'card', style: { marginTop: 'var(--s-4)' } });
    refs.formats = el;
    rootEl.appendChild(el);
  }
  const formats = state.videoInfo.formats || [];
  const audioFormats = formats.filter(isAudioOnly);
  const resGroups = groupByResolution(formats);

  let htmlStr = `
    <div class="card__head" style="margin-bottom:var(--s-4);"><div class="card__title">Choose Format</div></div>
    <label style="display:flex;align-items:center;gap:var(--s-3);cursor:pointer;padding:var(--s-2) 0;margin-bottom:var(--s-4);border-bottom:1px solid var(--c-border);" class="video-page__audio-toggle">
      <div class="toggle ${state.audioOnly ? 'toggle--on' : ''}" role="switch" aria-checked="${state.audioOnly}" tabindex="0"></div>
      <div><div style="font-size:var(--text-sm);font-weight:500;">Audio Only</div><div style="font-size:var(--text-xs);color:var(--c-text-3);">Download audio only</div></div>
    </label>`;

  if (state.audioOnly && audioFormats.length > 0) {
    htmlStr += buildCollapsibleGroup('Audio Formats', audioFormats.length, state.audioExpanded, 'audio', audioFormats.map(f => buildFormatTile(f)).join(''));
  }
  if (!state.audioOnly) {
    if (Object.keys(resGroups).length === 0) {
      htmlStr += `<p style="color:var(--c-text-3);font-size:var(--text-sm);padding:var(--s-4) 0;text-align:center;">No video formats available</p>`;
    } else {
      for (const [key, list] of Object.entries(resGroups)) {
        htmlStr += buildCollapsibleGroup(key, list.length, !!state.groupExpanded[key], key, buildFormatTilesWithSeparator(list));
      }
    }
  }
  el.innerHTML = htmlStr;

  // Toggle interaction
  const toggleEl = el.querySelector('.toggle');
  if (toggleEl) {
    const toggleHandler = () => { state.audioOnly = !state.audioOnly; state.selectedFormat = null; renderFormatSelector(); };
    on(toggleEl, 'click', toggleHandler);
    on(toggleEl, 'keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleHandler(); } });
  }

  // Collapsible
  el.querySelectorAll('[data-group-key]').forEach(header => {
    on(header, 'click', () => {
      const key = header.dataset.groupKey;
      if (key === 'audio') state.audioExpanded = !state.audioExpanded;
      else state.groupExpanded[key] = !state.groupExpanded[key];
      renderFormatSelector();
    });
  });

  // Radio
  el.querySelectorAll('input[type="radio"][name="format"]').forEach(radio => {
    on(radio, 'change', () => {
      try { state.selectedFormat = JSON.parse(decodeURIComponent(radio.dataset.format)); } catch (_) {}
      renderFormatSelector();
    });
  });
}

function buildCollapsibleGroup(title, count, expanded, key, childrenHtml) {
  const chevron = expanded ? icons['chevron-down'] : icons['chevron-right'];
  return `<div style="margin-bottom:var(--s-3);">
    <button data-group-key="${escapeHtml(key)}" class="video-page__group-header" style="display:flex;align-items:center;gap:var(--s-2);width:100%;padding:var(--s-2) var(--s-1);background:none;border:none;color:var(--c-text-2);font-size:var(--text-sm);font-weight:600;cursor:pointer;text-align:left;border-radius:var(--radius);transition:background var(--dur-fast);" onmouseover="this.style.background='var(--c-surface-2)'" onmouseout="this.style.background='none'">
      <span style="display:inline-flex;transition:transform var(--dur-fast);transform:rotate(${expanded ? '0deg' : '-90deg'});">${chevron}</span>
      <span>${escapeHtml(title)}</span><span class="badge badge--primary" style="margin-left:var(--s-1);">${Number(count) || 0}</span>
      <span style="margin-left:auto;color:var(--c-text-3);font-size:var(--text-xs);font-weight:400;">${expanded ? 'Sembunyikan' : 'Tampilkan'}</span>
    </button>
    <div style="overflow:hidden;transition:all var(--dur-fast);${expanded ? '' : 'max-height:0;opacity:0;padding:0;'}" aria-hidden="${!expanded}">
      <div style="padding-top:var(--s-2);">${childrenHtml}</div>
    </div>
  </div>`;
}

function buildFormatTilesWithSeparator(formats) {
  let lastWasCombined = null, parts = [];
  for (const f of formats) {
    const combined = hasBothCodecs(f);
    if (lastWasCombined === true && !combined) {
      parts.push(`<div style="display:flex;align-items:center;gap:var(--s-2);padding:var(--s-2) 0;"><div style="flex:1;height:1px;background:var(--c-border);"></div><span style="font-size:var(--text-xs);color:var(--c-text-3);white-space:nowrap;">Video Only (auto-merge)</span><div style="flex:1;height:1px;background:var(--c-border);"></div></div>`);
    }
    parts.push(buildFormatTile(f)); lastWasCombined = combined;
  }
  return parts.join('');
}

function buildFormatTile(f) {
  const isSelected = state.selectedFormat && state.selectedFormat.format_id === f.format_id;
  const vLabel = vcodecLabel(f.vcodec), aLabel = acodecLabel(f.acodec);
  const size = formatBytes(f.filesize), note = f.format_note || '';
  const abr = f.abr && f.abr > 0 ? `${Math.round(f.abr)} kbps` : '';
  const fmtJson = encodeURIComponent(JSON.stringify(f));
  return `<label class="video-page__format-tile ${isSelected ? 'video-page__format-tile--selected' : ''}" style="display:flex;align-items:flex-start;gap:var(--s-3);padding:var(--s-2) var(--s-1);cursor:pointer;border-radius:var(--radius);transition:background var(--dur-fast);" onmouseover="this.style.background='${isSelected ? 'var(--c-primary-bg)' : 'var(--c-surface-2)'}'" onmouseout="this.style.background='${isSelected ? 'var(--c-primary-bg)' : 'transparent'}'">
    <input type="radio" name="format" data-format="${escapeHtml(fmtJson)}" ${isSelected ? 'checked' : ''} style="margin-top:3px;flex-shrink:0;accent-color:var(--c-primary);">
    <div style="flex:1;min-width:0;">
      <div style="display:flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;margin-bottom:2px;">
        <span style="font-size:var(--text-sm);font-weight:500;">${escapeHtml(formatLabel(f))}</span>
        ${vLabel ? `<span class="badge" style="background:rgba(37,99,235,0.1);color:var(--c-primary);border:1px solid rgba(37,99,235,0.2);">${escapeHtml(vLabel)}</span>` : ''}
        ${aLabel ? `<span class="badge" style="background:rgba(5,150,105,0.1);color:var(--c-accent);border:1px solid rgba(5,150,105,0.2);">${escapeHtml(aLabel)}</span>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;font-size:var(--text-xs);color:var(--c-text-3);">
        <span>${escapeHtml(size)}</span>${note ? `<span>${escapeHtml(note)}</span>` : ''}${abr ? `<span>${escapeHtml(abr)}</span>` : ''}
      </div>
    </div>
  </label>`;
}

/* ─── Render: Progress ─── */
function renderProgress() {
  if (!rootEl) return; // sudah unmount (T-09)
  let el = refs.progress;
  if (!state.downloading) {
    if (el) { el.remove(); refs.progress = null; }
    return;
  }
  if (!el) {
    el = createEl('div', { class: 'card', style: { marginTop: 'var(--s-4)' } });
    refs.progress = el;
    rootEl.appendChild(el);
  }
  const progress = Math.min(100, Math.max(0, Number(state.progress) || 0));
  const isComplete = progress >= 100;
  const icon = isComplete ? icons.check : icons.download;
  const iconColor = isComplete ? 'var(--c-accent)' : 'var(--c-primary)';
  el.innerHTML = `
    <div class="card__head" style="margin-bottom:var(--s-3);">
      <div style="display:flex;align-items:center;gap:var(--s-2);font-weight:600;"><span style="color:${iconColor};">${icon}</span>${isComplete ? 'Done!' : 'Downloading...'}</div>
      <span style="font-weight:600;font-size:var(--text-sm);">${progress.toFixed(1)}%</span>
    </div>
    <div class="progress" style="margin-bottom:var(--s-3);"><div class="progress__bar ${isComplete ? 'progress--success' : ''}" style="width:${progress}%;"></div></div>
    <div style="display:flex;justify-content:space-between;align-items:center;font-size:var(--text-xs);color:var(--c-text-3);">
      <span>${escapeHtml(state.downloadStatus)}</span>
      <div style="display:flex;gap:var(--s-2);">
        ${state.downloadSpeed ? `<span style="font-weight:600;color:var(--c-primary);">${escapeHtml(state.downloadSpeed)}</span>` : ''}
        ${state.downloadSpeed && state.downloadEta ? '<span>·</span>' : ''}
        ${state.downloadEta ? `<span>Sisa ${escapeHtml(state.downloadEta)}</span>` : ''}
      </div>
    </div>`;
}

/* ─── Render: Download Button ─── */
function renderDownloadButton() {
  if (!rootEl) return; // sudah unmount (T-09)
  let el = refs.actions;
  if (!state.videoInfo || state.extracting || state.downloading) {
    if (el) { el.remove(); refs.actions = null; }
    return;
  }
  if (!el) {
    el = createEl('div', { style: { marginTop: 'var(--s-4)' } });
    refs.actions = el;
    rootEl.appendChild(el);
  }
  const isVidOnly = state.selectedFormat && isVideoOnly(state.selectedFormat);
  const label = state.audioOnly ? 'Download Audio' : isVidOnly ? 'Download Video + Audio (Merge)' : 'Download Video';
  el.innerHTML = '';
  const btn = createEl('button', { class: 'btn btn--primary btn--lg', style: { width: '100%' }, 'aria-label': label });
  btn.innerHTML = `${icons.download} <span>${label}</span>`;
  on(btn, 'click', doDownload);
  el.appendChild(btn);
}

/* ─── Orchestrator: render sections that change ─── */
function renderAll() {
  if (!rootEl) return;
  renderError();
  renderActiveDownloads();
  renderExtracting();
  renderVideoInfo();
  renderFormatSelector();
  renderProgress();
  renderDownloadButton();
}

/* ─── Cleanup ─── */
function cleanup() {
  // Naikkan generasi lebih dulu: kelanjutan async/handler socket mount ini
  // menjadi basi dan tidak membangkitkan polling/WS/render (T-09).
  mountGeneration++;
  stopPolling();
  if (state.activePollTimer) { clearInterval(state.activePollTimer); state.activePollTimer = null; }
  if (state.wsReconnectTimer) { clearTimeout(state.wsReconnectTimer); state.wsReconnectTimer = null; }
  closeProgressWebSocket(); // termasuk menghentikan timer keepalive ping
  rootEl = null; refs = {};
}

/* ─── Export render ─── */
export function render() {
  // Bila mount sebelumnya belum dibersihkan router, bersihkan dulu agar
  // handle timer/WS lama tidak hilang tertimpa reset state di bawah.
  cleanup();
  const gen = mountGeneration;
  // Reset state
  Object.assign(state, {
    url: '', extracting: false, videoInfo: null, selectedFormat: null,
    audioOnly: false, groupExpanded: {}, audioExpanded: true,
    downloading: false, progress: 0, downloadStatus: '', downloadId: null,
    downloadSpeed: null, downloadEta: null, error: null,
    activeDownloads: [], ws: null, wsRetries: 0, wsReconnectTimer: null,
    wsPingTimer: null, pollTimer: null, activePollTimer: null,
  });

  rootEl = createEl('div', { class: 'video-page', style: { maxWidth: '720px', margin: '0 auto', padding: 'var(--s-4)' } });
  refs = {};

  // Keyframe
  if (!document.getElementById('video-page-keyframes')) {
    const style = createEl('style', { id: 'video-page-keyframes' });
    style.textContent = `@keyframes spin { to { transform: rotate(360deg); } } @keyframes fadeIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }`;
    document.head.appendChild(style);
  }

  // Header
  const header = createEl('div', { style: { marginBottom: 'var(--s-5)' } });
  header.innerHTML = `<h1 style="font-size:var(--text-lg);font-weight:700;margin-bottom:var(--s-1);">Video Downloader</h1><p style="color:var(--c-text-2);font-size:var(--text-sm);">Paste a video URL to extract and download.</p>`;
  rootEl.appendChild(header);

  // Toolbar (rendered ONCE, never destroyed)
  renderToolbarOnce();

  // Dynamic sections
  renderAll();

  // Init async; bila user sudah pindah halaman sebelum restore selesai,
  // jangan mulai polling daftar aktif di halaman lain (T-09).
  restorePersistedDownload().then(() => {
    if (!isCurrentMount(gen)) return;
    checkActiveDownloads();
    startActiveDownloadsPolling();
  });

  rootEl._cleanup = cleanup;
  return rootEl;
}
