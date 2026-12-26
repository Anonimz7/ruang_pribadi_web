/* pages/reports.js — Reports Generation with API integration */
import { createEl, escapeHtml, safeUrl } from '../../utils/dom.js';
import { icons } from '../../ui/icons.js';
import Api from '../../core/api.js';
import { Auth } from '../../core/auth.js';
import { toast } from '../../ui/toast.js';
import { formatBytes } from '../../utils/format.js';

const PERIOD_OPTIONS = [6, 12, 24, 48, 72];
const CARD_STATE_KEY = 'reports:collapsed';

function hourOptionsHtml(selected) {
  return Array.from({ length: 24 }, (_, h) => {
    const label = String(h).padStart(2, '0') + ':00';
    const sel = h === selected ? ' selected' : '';
    return `<option value="${h}"${sel}>${label}</option>`;
  }).join('');
}


function formatDate(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d)) return '-';
  return d.toLocaleDateString('en-US') + ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function formatSize(f) {
  return f.size_kb != null && Number.isFinite(Number(f.size_kb)) && Number(f.size_kb) >= 0
    ? formatBytes(Number(f.size_kb) * 1024) : '-';
}

function fileTypeIcon(f) {
  const isCsv = f.format === 'csv' || /\.csv$/i.test(f.filename || '');
  return isCsv ? icons['database'] : icons['file-text'];
}

async function downloadUrl(path) {
  // Path berisi folder tanggal (mis. "2026-07-13/Original_....csv") —
  // encode per segmen biar garis miring tidak berubah jadi %2F.
  const enc = String(path).split('/').map(encodeURIComponent).join('/');
  return Api.getDownloadUrl('/reports/download/' + enc);
}

function fileRowHtml(f) {
  const name = escapeHtml(f.filename || '-');
  return `
    <div class="reports-page__file">
      <span class="reports-page__file-icon">${fileTypeIcon(f)}</span>
      <div class="reports-page__file-info">
        <div title="${name}">${name}</div>
        <div>${escapeHtml(formatSize(f))}</div>
      </div>
      <button type="button" data-download="${escapeHtml(f.path)}" class="btn btn--secondary btn--sm" title="Download" aria-label="Download ${name}">${icons['download']}</button>
      ${Auth.isAdmin() ? `<button type="button" class="btn btn--ghost btn--sm" data-delete="${escapeHtml(f.path)}" title="Delete" aria-label="Delete ${name}" style="color:var(--c-danger);">${icons['trash']}</button>` : ''}
    </div>
  `;
}

function attachDeleteHandlers(root, onDelete) {
  root.querySelectorAll('[data-delete]').forEach(btn => {
    btn.addEventListener('click', () => onDelete(btn.dataset.delete));
  });
  root.querySelectorAll('[data-download]').forEach(btn => {
    btn.addEventListener('click', () => {
      Api.openTicketedUrl(downloadUrl(btn.dataset.download))
        .catch((e) => toast(
          'Download gagal: ' + (e.message || e), { type: 'error' }));
    });
  });
}

// destroy() modul (kontrak router lama) meneruskan ke cleanup mount aktif.
let activeCleanup = null;

export function render() {
  const state = {
    lastReport: null,
    reportGroups: [],
    autoGroups: [],
    generated: null,
    autoSend: false,
    sendHour: null,
    prefsLoaded: false,
    prefsError: '',
    savingPrefs: false,
    generating: false,
    sinceHours: 24,
    collapsed: loadCollapsed(),
    epoch: 0,
    lastEpoch: 0,
    filesEpoch: 0,
    // Epoch terpisah per preferensi: ganti jam tidak membatalkan
    // rollback toggle yang gagal (dan sebaliknya).
    toggleEpoch: 0,
    hourEpoch: 0,
    // PUT preferensi yang sedang jalan: GET /reports/last yang mulai
    // selama pending bisa membawa snapshot pra-PUT, jadi field itu
    // tidak boleh diterapkan walau epoch saat GET mulai masih sama.
    togglePending: 0,
    hourPending: 0,
    // Nilai terkonfirmasi terakhir per field + rantai PUT pending.
    // Rollback tidak boleh ke nilai optimistis sebelumnya (jam 7→9→11
    // dengan kedua PUT gagal harus kembali 7, bukan 9): UI dihitung
    // ulang dari pending tersisa, atau nilai terkonfirmasi bila habis.
    // PUT preferensi juga diserialisasi lewat prefQueue agar urutan
    // sampai di server sama dengan urutan klik.
    confirmedAutoSend: false,
    confirmedSendHour: null,
    pendingPrefs: [],
    prefSeq: 0,
    prefQueue: Promise.resolve(),
  };

  function loadCollapsed() {
    try {
      return JSON.parse(localStorage.getItem(CARD_STATE_KEY)) || {};
    } catch (e) {
      return {};
    }
  }

  function saveCollapsed() {
    localStorage.setItem(CARD_STATE_KEY, JSON.stringify(state.collapsed));
  }

  const container = createEl('div', { class: 'reports-page', style: { maxWidth: '760px', margin: '0 auto', padding: 'var(--s-4)' } });

  container.appendChild(createEl('h1', {}, ['Reports']));
  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['Generate and download news reports.']));

  // Laporan terakhir
  const lastCard = createEl('div', { class: 'card', style: { marginBottom: 'var(--s-4)' } });
  container.appendChild(lastCard);

  // Generate
  const genCard = createEl('div', { class: 'card', style: { marginBottom: 'var(--s-4)' } });
  container.appendChild(genCard);

  // Hasil generate (baru tampil setelah generate)
  const resultCard = createEl('div', { class: 'card', style: { marginBottom: 'var(--s-4)', display: 'none' } });
  container.appendChild(resultCard);

  // Riwayat
  const historyCard = createEl('div', { class: 'card', style: { marginBottom: 'var(--s-4)' } });
  container.appendChild(historyCard);

  // Riwayat auto-send
  const autoCard = createEl('div', { class: 'card' });
  container.appendChild(autoCard);

  // ── Card head dengan toggle collapse ──
  function renderCardHead(card, title, body, cardId, titleIcon) {
    card.innerHTML = '';
    const head = createEl('div', {
      class: 'card__head',
      style: { cursor: 'pointer', userSelect: 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
    });
    const isCollapsed = !!state.collapsed[cardId];
    head.innerHTML = `
      <div class="card__title" style="display:flex;align-items:center;gap:var(--s-2);">
        <span style="color:var(--c-accent);display:inline-flex;">${titleIcon || icons['file-text']}</span>
        <span>${escapeHtml(title)}</span>
      </div>
      <span class="reports-page__toggle-icon" role="button" tabindex="0"
            aria-expanded="${!isCollapsed}" aria-label="${isCollapsed ? 'Show' : 'Hide'} ${escapeHtml(title)}"
            style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:1px solid var(--c-border);border-radius:var(--radius);background:var(--c-surface-2);color:var(--c-text-2);">
        ${isCollapsed ? icons['chevron-right'] : icons['chevron-down']}
      </span>
    `;
    card.appendChild(head);
    body.style.display = isCollapsed ? 'none' : '';
    card.appendChild(body);

    function toggleLipatKartu() {
      state.collapsed[cardId] = !state.collapsed[cardId];
      saveCollapsed();
      const hidden = !!state.collapsed[cardId];
      body.style.display = hidden ? 'none' : '';
      const btn = head.querySelector('.reports-page__toggle-icon');
      btn.innerHTML = hidden ? icons['chevron-right'] : icons['chevron-down'];
      btn.setAttribute('aria-expanded', String(!hidden));
      btn.setAttribute('aria-label', (hidden ? 'Show' : 'Hide') + ' ' + title);
    }
    const toggleBtn = head.querySelector('.reports-page__toggle-icon');
    head.addEventListener('click', toggleLipatKartu);
    toggleBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleLipatKartu();
      }
    });
  }

  // ── Laporan Terakhir + Auto-Send ──
  function renderLastCard() {
    lastCard.innerHTML = '';
    lastCard.appendChild(createEl('div', { class: 'card__head' }, [], []));
    lastCard.querySelector('.card__head').innerHTML = '<div class="card__title">Latest Report</div>';

    const hasLast = !!(state.lastReport && state.lastReport.last_report_at);
    const hasAuto = !!(state.lastReport && state.lastReport.last_auto_send_at);
    const body = createEl('div', {}, []);
    const hourSel = state.autoSend ? `
      <div class="reports-page__autosend-hour" style="display:flex;align-items:center;gap:var(--s-3);margin-top:var(--s-3);">
        <span style="font-size:var(--text-sm);color:var(--c-text-2);">Send hour</span>
        <select id="auto-send-hour" style="flex:1;max-width:140px;padding:var(--s-2) var(--s-3);border:1px solid var(--c-border);border-radius:var(--radius);background:var(--c-surface-2);color:var(--c-text-1);font-size:var(--text-sm);">
          ${hourOptionsHtml(state.sendHour)}
        </select>
      </div>
    ` : '';
    body.innerHTML = `
      ${state.prefsError ? `<p style="color:var(--c-danger);font-size:var(--text-sm);">Failed to load report preferences: ${escapeHtml(state.prefsError)}. Auto-send controls are disabled until they load.</p>` : ''}
      ${!state.prefsLoaded && !state.prefsError ? '<p style="color:var(--c-text-3);font-size:var(--text-sm);">Loading preferences…</p>' : ''}
      <div class="reports-page__last-status">
        <span class="reports-page__last-icon">${icons['file-text']}</span>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <div style="font-weight:600;font-size:var(--text-sm);color:${hasLast ? 'var(--c-accent)' : 'var(--c-text-3)'};">${hasLast ? 'Last generated' : 'No reports yet'}</div>
          ${hasLast ? `<div style="font-size:var(--text-xs);color:var(--c-text-3);">${escapeHtml(formatDate(state.lastReport.last_report_at))}</div>` : ''}
          <div style="font-weight:600;font-size:var(--text-sm);color:${hasAuto ? 'var(--c-accent)' : 'var(--c-text-3)'};">${hasAuto ? 'Last auto-send' : 'No auto-send yet'}</div>
          ${hasAuto ? `<div style="font-size:var(--text-xs);color:var(--c-text-3);">${escapeHtml(formatDate(state.lastReport.last_auto_send_at))}</div>` : ''}
        </div>
      </div>
      <label class="reports-page__autosend">
        <span>
          <span class="reports-page__autosend-title">Auto-send reports</span>
          <span class="reports-page__autosend-sub">Send reports automatically every 24 hours</span>
        </span>
        <span class="toggle ${state.autoSend ? 'toggle--on' : ''}" id="auto-send-toggle" role="switch" aria-checked="${!!state.autoSend}" aria-label="Auto-send" ${state.prefsLoaded ? '' : 'aria-disabled="true" style="opacity:0.5;pointer-events:none;"'}></span>
      </label>
      ${hourSel}
    `;
    lastCard.appendChild(body);
    body.querySelector('#auto-send-toggle').addEventListener('click', toggleAutoSend);
    const hourEl = body.querySelector('#auto-send-hour');
    if (hourEl) hourEl.addEventListener('change', () => saveSendHour(hourEl));
  }

  // ── Periode + Tombol Generate ──
  function renderGenerateCard() {
    genCard.innerHTML = '';
    genCard.appendChild(createEl('div', { class: 'card__head' }, [], []));
    genCard.querySelector('.card__head').innerHTML = '<div class="card__title">Generate Report</div>';

    const body = createEl('div', {}, []);
    body.innerHTML = `
      <div style="font-size:var(--text-sm);font-weight:600;margin-bottom:var(--s-2);">Report period</div>
      <div class="reports-page__periods">
        ${PERIOD_OPTIONS.map(h => `<button type="button" class="reports-page__chip${state.sinceHours === h ? ' reports-page__chip--active' : ''}" data-hours="${h}">${h}h</button>`).join('')}
      </div>
      <button class="btn btn--primary" id="generate-btn" ${state.generating ? 'disabled' : ''} style="width:100%;margin-top:var(--s-4);">
        ${state.generating ? `<span style="width:18px;height:18px;border:2px solid rgba(255,255,255,0.5);border-top-color:white;border-radius:50%;animation:spin 0.8s linear infinite;"></span> Generating...` : 'Generate Report'}
      </button>
    `;
    genCard.appendChild(body);

    body.querySelectorAll('.reports-page__chip').forEach(chip => {
      chip.addEventListener('click', () => {
        state.sinceHours = parseInt(chip.dataset.hours, 10);
        renderGenerateCard();
      });
    });
    body.querySelector('#generate-btn').addEventListener('click', generateReport);
  }

  // ── Hasil Generate (4 kategori, file + download) ──
  function renderResult() {
    resultCard.style.display = state.generated ? '' : 'none';
    resultCard.innerHTML = '';
    if (!state.generated) return;

    resultCard.appendChild(createEl('div', { class: 'card__head' }, [], []));
    resultCard.querySelector('.card__head').innerHTML = '<div class="card__title">Results</div>';

    const body = createEl('div', {}, []);
    const cats = state.generated.reports || [];
    const total = state.generated.total ?? 0;

    if (!cats.length) {
      body.innerHTML = `<p style="color:var(--c-text-3);font-size:var(--text-sm);">${total ? escapeHtml(total) + ' articles collected, no reports.' : 'No new articles in this period.'}</p>`;
    } else {
      body.innerHTML = `
        <div class="reports-page__result-head">
          <span style="color:var(--c-accent);">${icons['newspaper']}</span>
          <span>${escapeHtml(total)} articles collected</span>
        </div>
      `;
      cats.forEach(cat => {
        body.innerHTML += `
          <div class="reports-page__category">
            <div style="font-weight:700;font-size:var(--text-sm);">${escapeHtml(cat.label || '')}</div>
            ${cat.description ? `<div style="font-size:var(--text-xs);color:var(--c-text-3);margin:var(--s-1) 0 var(--s-2);">${escapeHtml(cat.description)}</div>` : ''}
            ${(cat.files || []).map(fileRowHtml).join('')}
          </div>
        `;
      });
    }
    resultCard.appendChild(body);
    attachDeleteHandlers(body, deleteReportFile);
  }

  // ── Riwayat manual (dikelompokkan per tanggal) ──
  function renderHistory() {
    const body = createEl('div', {}, []);
    if (!state.reportGroups.length) {
      body.innerHTML = '<p style="color:var(--c-text-3);font-size:var(--text-sm);">No manual reports yet.</p>';
    } else {
      state.reportGroups.forEach(g => {
        const files = g.files || [];
        body.innerHTML += `
          <div class="reports-page__group">
            <div class="reports-page__group-head">
              <span style="color:var(--c-accent);">${icons['file-text']}</span>
              <span>${escapeHtml(g.date)}</span>
              <span class="reports-page__group-count">${files.length} file${files.length === 1 ? '' : 's'}</span>
            </div>
            ${files.map(fileRowHtml).join('')}
          </div>
        `;
      });
    }
    renderCardHead(historyCard, 'Previous Reports (Manual)', body, 'history', icons['file-text']);
    attachDeleteHandlers(body, deleteReportFile);
  }

  // ── Riwayat auto-send ──
  function renderAutoHistory() {
    const body = createEl('div', {}, []);
    if (!state.autoGroups.length) {
      body.innerHTML = '<p style="color:var(--c-text-3);font-size:var(--text-sm);">No auto-send yet.</p>';
    } else {
      state.autoGroups.forEach(g => {
        const files = g.files || [];
        body.innerHTML += `
          <div class="reports-page__group">
            <div class="reports-page__group-head">
              <span style="color:var(--c-accent);">${icons['file-text']}</span>
              <span>${escapeHtml(g.date)}</span>
              <span class="reports-page__group-count">${files.length} file${files.length === 1 ? '' : 's'}</span>
            </div>
            ${files.map(fileRowHtml).join('')}
          </div>
        `;
      });
    }
    renderCardHead(autoCard, 'Auto-send reports', body, 'auto', icons['refresh']);
    attachDeleteHandlers(body, deleteReportFile);
  }

  // ── Actions ──
  // UI preferensi = nilai pending terakhir per field, atau nilai
  // terkonfirmasi terakhir bila tidak ada pending untuk field itu.
  function recomputePrefUi() {
    let autoSend = state.confirmedAutoSend;
    let sendHour = state.confirmedSendHour;
    for (const op of state.pendingPrefs) {
      if ('autoSend' in op) autoSend = op.autoSend;
      if ('sendHour' in op) sendHour = op.sendHour;
    }
    state.autoSend = autoSend;
    state.sendHour = sendHour;
    state.savingPrefs = state.pendingPrefs.length > 0;
  }

  // Antrekan satu PUT preferensi (snapshot field yang dikirim op ini).
  // Sukses mengonfirmasi field op; gagal membuang op dari rantai lalu
  // UI dihitung ulang, jadi rollback selalu ke nilai terkonfirmasi /
  // pending tersisa, bukan nilai optimistis yang belum terkonfirmasi.
  function enqueuePref(op, pageEpoch, successMsg) {
    op.id = ++state.prefSeq;
    state.pendingPrefs.push(op);
    state.togglePending += 'autoSend' in op ? 1 : 0;
    state.hourPending += 'sendHour' in op ? 1 : 0;
    recomputePrefUi();
    renderLastCard();
    const jalankan = async () => {
      try {
        // Backend membaca preferensi sebagai query param (bukan body)
        const params = [];
        if ('autoSend' in op) params.push('auto_send=' + op.autoSend);
        if ('sendHour' in op && op.sendHour != null) params.push('report_send_hour=' + op.sendHour);
        const res = await Api.put('/reports/preferences?' + params.join('&'));
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        if ('autoSend' in op) state.confirmedAutoSend = op.autoSend;
        if ('sendHour' in op) state.confirmedSendHour = op.sendHour;
        state.pendingPrefs = state.pendingPrefs.filter(o => o !== op);
        recomputePrefUi();
        if (pageEpoch === state.epoch) {
          renderLastCard();
          // Toast hanya dari op terakhir; op lama yang disalip klik
          // berikutnya tidak perlu mengumumkan hasil antaranya.
          if (!state.pendingPrefs.some(o => o.id > op.id)) {
            toast(successMsg, { type: 'success' });
          }
        }
      } catch (e) {
        state.pendingPrefs = state.pendingPrefs.filter(o => o !== op);
        recomputePrefUi();
        if (pageEpoch === state.epoch) {
          renderLastCard();
          if (!state.pendingPrefs.some(o => o.id > op.id)) {
            toast('Failed to save preferences: ' + (e.message || e), { type: 'error' });
          }
        }
      } finally {
        state.togglePending -= 'autoSend' in op ? 1 : 0;
        state.hourPending -= 'sendHour' in op ? 1 : 0;
      }
    };
    // Serial: PUT berikutnya baru dikirim setelah yang ini selesai,
    // jadi server tidak bisa menerima urutan terbalik dari klik user.
    state.prefQueue = state.prefQueue.then(jalankan, jalankan);
  }

  function toggleAutoSend() {
    // Belum termuat: jangan toggle dari nilai default. Klik beruntun
    // saat saving tidak diblokir savingPrefs — antrean pending di atas
    // yang menjamin urutan & rollback-nya.
    if (!state.prefsLoaded) return;
    state.toggleEpoch++;
    const val = !state.autoSend;
    const op = { autoSend: val };
    if (val) {
      // PUT menyalakan ikut mengirim jam (default 7 bila belum ada),
      // jadi hourEpoch selalu naik: GET /reports/last yang mulai
      // sebelum toggle-on membawa snapshot jam lama dan tidak boleh
      // menimpa jam yang baru saja dikonfirmasi PUT ini.
      const hour = state.sendHour != null ? state.sendHour : 7;
      state.hourEpoch++;
      op.sendHour = hour;
    }
    enqueuePref(op, state.epoch, val ? 'Auto-send enabled' : 'Auto-send disabled');
  }

  function saveSendHour(hourEl) {
    if (!state.prefsLoaded) return;
    const val = parseInt(hourEl.value, 10);
    if (!Number.isInteger(val) || val < 0 || val > 23) {
      toast('Send hour must be between 00:00 and 23:00', { type: 'error' });
      renderLastCard();
      return;
    }
    state.hourEpoch++;
    enqueuePref({ sendHour: val }, state.epoch,
      'Send hour: ' + String(val).padStart(2, '0') + ':00');
  }

  async function generateReport() {
    if (state.generating) return;
    if (!PERIOD_OPTIONS.includes(state.sinceHours)) {
      toast('Choose a valid report period', { type: 'error' });
      return;
    }
    const pageEpoch = state.epoch;
    state.generating = true;
    renderGenerateCard();

    try {
      // since_hours juga query param di backend; body dikirim untuk parity Flutter
      const res = await Api.post('/reports/generate?since_hours=' + state.sinceHours, { since_hours: state.sinceHours });
      if (pageEpoch !== state.epoch) return;
      if (res?.success) {
        const cats = res.reports || [];
        const fileCount = cats.reduce((n, c) => n + ((c.files || []).length), 0);
        state.generated = res;
        renderResult();
        toast(`Report generated successfully: ${res.total ?? '—'} articles, ${fileCount} file${fileCount === 1 ? '' : 's'}`, { type: 'success' });
        loadReportFiles();
        loadLastReport();
      } else {
        toast('Failed to generate report', { type: 'error' });
      }
    } catch (err) {
      if (pageEpoch !== state.epoch) return;
      toast('Error: ' + (err.message || err), { type: 'error' });
    } finally {
      if (pageEpoch === state.epoch) {
        state.generating = false;
        renderGenerateCard();
      }
    }
  }

  const deletingPaths = new Set();
  async function deleteReportFile(path) {
    if (!path || deletingPaths.has(path)) return;
    if (!confirm('Delete this report file?')) return;
    const pageEpoch = state.epoch;
    deletingPaths.add(path);
    try {
      const enc = String(path).split('/').map(encodeURIComponent).join('/');
      const res = await Api.delete('/reports/files/' + enc);
      if (pageEpoch !== state.epoch) return;
      if (res?.success) {
        toast('Report file deleted', { type: 'success' });
        loadReportFiles();
      } else {
        toast('Failed to delete file', { type: 'error' });
      }
    } catch (e) {
      if (pageEpoch !== state.epoch) return;
      toast('Failed to delete: ' + (e.message || e), { type: 'error' });
    } finally {
      deletingPaths.delete(path);
    }
  }

  // ── Data loading ──
  async function loadLastReport() {
    const epoch = ++state.lastEpoch;
    const pageEpoch = state.epoch;
    // Snapshot epoch preferensi: GET yang mulai sebelum toggle/jam baru
    // tidak boleh menimpa nilai baru itu saat kembali; status laporan
    // terakhir tetap diperbarui.
    const toggleEpoch = state.toggleEpoch;
    const hourEpoch = state.hourEpoch;
    const togglePending = state.togglePending;
    const hourPending = state.hourPending;
    const stale = () => epoch !== state.lastEpoch || pageEpoch !== state.epoch;
    try {
      const res = await Api.get('/reports/last');
      if (stale()) return;
      if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
      state.lastReport = res;
      if (toggleEpoch === state.toggleEpoch && !togglePending) {
        state.confirmedAutoSend = res?.auto_send || false;
      }
      if (hourEpoch === state.hourEpoch && !hourPending) {
        state.confirmedSendHour = res?.report_send_hour != null ? res.report_send_hour : null;
      }
      recomputePrefUi();
      state.prefsLoaded = true;
      state.prefsError = '';
    } catch (e) {
      if (stale()) return;
      console.error('[Reports] Failed to load last report:', e);
      state.prefsLoaded = false;
      state.prefsError = e.message || String(e);
    }
    if (stale()) return;
    renderLastCard();
  }

  async function loadReportFiles() {
    const epoch = ++state.filesEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.filesEpoch || pageEpoch !== state.epoch;
    historyCard.innerHTML = '<div class="skeleton" style="height:80px;width:100%;border-radius:6px;"></div>';
    autoCard.innerHTML = '<div class="skeleton" style="height:80px;width:100%;border-radius:6px;"></div>';

    try {
      const res = await Api.get('/reports/files');
      if (stale()) return;
      if (!res || !Array.isArray(res.files)) throw new Error('unexpected response (session may have expired)');
      const groups = res.files;
      // Pisahkan per sumber; file lama tanpa penanda tetap "manual".
      const kelompokkanRiwayat = (source) => groups
        .map(g => ({ date: g.date, files: (g.files || []).filter(f => (f.source || 'manual') === source) }))
        .filter(g => g.files.length);
      state.reportGroups = kelompokkanRiwayat('manual');
      state.autoGroups = kelompokkanRiwayat('auto');
      renderHistory();
      renderAutoHistory();
    } catch (e) {
      if (stale()) return;
      historyCard.innerHTML = '<div class="empty" style="padding:var(--s-4);color:var(--c-danger);"><p>Failed to load history: ' + escapeHtml(e.message || e) + '</p></div>';
      autoCard.innerHTML = '<div class="empty" style="padding:var(--s-4);color:var(--c-danger);"><p>Failed to load auto-send history.</p></div>';
    }
  }

  let cleaned = false;
  container._cleanup = () => {
    if (cleaned) return; // router memanggil destroy() lalu _cleanup
    cleaned = true;
    state.epoch++;
    state.lastEpoch++;
    state.filesEpoch++;
    state.toggleEpoch++;
    state.hourEpoch++;
    state.generating = false;
    if (activeCleanup === container._cleanup) activeCleanup = null;
  };
  activeCleanup = container._cleanup;

  // Init
  renderGenerateCard();
  loadLastReport();
  loadReportFiles();

  return container;
}

export function destroy() {
  if (activeCleanup) activeCleanup();
}