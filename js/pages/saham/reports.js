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

function downloadUrl(path) {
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
      <a href="${safeUrl(downloadUrl(f.path))}" class="btn btn--secondary btn--sm" title="Download" aria-label="Download ${name}">${icons['download']}</a>
      ${Auth.isAdmin() ? `<button type="button" class="btn btn--ghost btn--sm" data-delete="${escapeHtml(f.path)}" title="Delete" aria-label="Delete ${name}" style="color:var(--c-danger);">${icons['trash']}</button>` : ''}
    </div>
  `;
}

function attachDeleteHandlers(root) {
  root.querySelectorAll('[data-delete]').forEach(btn => {
    btn.addEventListener('click', () => deleteReportFile(btn.dataset.delete));
  });
}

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
        <span class="toggle ${state.autoSend ? 'toggle--on' : ''}" id="auto-send-toggle" role="switch" aria-checked="${!!state.autoSend}" aria-label="Auto-send" ${state.prefsLoaded && !state.savingPrefs ? '' : 'aria-disabled="true" style="opacity:0.5;pointer-events:none;"'}></span>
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
    attachDeleteHandlers(body);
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
    attachDeleteHandlers(body);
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
    attachDeleteHandlers(body);
  }

  // ── Actions ──
  async function toggleAutoSend() {
    if (!state.prefsLoaded || state.savingPrefs) return;
    const val = !state.autoSend;
    const prevHour = state.sendHour;
    state.autoSend = val;
    if (val && state.sendHour == null) state.sendHour = 7;
    state.savingPrefs = true;
    renderLastCard();
    try {
      // Backend membaca auto_send sebagai query param (bukan body)
      let url = '/reports/preferences?auto_send=' + val;
      if (val && state.sendHour != null) url += '&report_send_hour=' + state.sendHour;
      const res = await Api.put(url);
      if (res?.success === false) throw new Error(res.message || 'request rejected');
      toast(val ? 'Auto-send enabled' : 'Auto-send disabled', { type: 'success' });
    } catch (e) {
      state.autoSend = !val;
      state.sendHour = prevHour;
      toast('Failed to save preferences: ' + (e.message || e), { type: 'error' });
    } finally {
      state.savingPrefs = false;
      renderLastCard();
    }
  }

  async function saveSendHour(hourEl) {
    if (!state.prefsLoaded || state.savingPrefs) return;
    const val = parseInt(hourEl.value, 10);
    if (!Number.isInteger(val) || val < 0 || val > 23) {
      toast('Send hour must be between 00:00 and 23:00', { type: 'error' });
      renderLastCard();
      return;
    }
    const prev = state.sendHour;
    state.sendHour = val;
    state.savingPrefs = true;
    try {
      const res = await Api.put('/reports/preferences?report_send_hour=' + val);
      if (res?.success === false) throw new Error(res.message || 'request rejected');
      toast('Send hour: ' + String(val).padStart(2, '0') + ':00', { type: 'success' });
    } catch (e) {
      state.sendHour = prev;
      toast('Failed to save hour: ' + (e.message || e), { type: 'error' });
    } finally {
      state.savingPrefs = false;
      renderLastCard();
    }
  }

  async function generateReport() {
    if (state.generating) return;
    if (!PERIOD_OPTIONS.includes(state.sinceHours)) {
      toast('Choose a valid report period', { type: 'error' });
      return;
    }
    state.generating = true;
    renderGenerateCard();

    try {
      // since_hours juga query param di backend; body dikirim untuk parity Flutter
      const res = await Api.post('/reports/generate?since_hours=' + state.sinceHours, { since_hours: state.sinceHours });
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
      toast('Error: ' + (err.message || err), { type: 'error' });
    } finally {
      state.generating = false;
      renderGenerateCard();
    }
  }

  const deletingPaths = new Set();
  async function deleteReportFile(path) {
    if (!path || deletingPaths.has(path)) return;
    if (!confirm('Delete this report file?')) return;
    deletingPaths.add(path);
    try {
      const enc = String(path).split('/').map(encodeURIComponent).join('/');
      const res = await Api.delete('/reports/files/' + enc);
      if (res?.success) {
        toast('Report file deleted', { type: 'success' });
        loadReportFiles();
      } else {
        toast('Failed to delete file', { type: 'error' });
      }
    } catch (e) {
      toast('Failed to delete: ' + (e.message || e), { type: 'error' });
    } finally {
      deletingPaths.delete(path);
    }
  }

  // ── Data loading ──
  async function loadLastReport() {
    try {
      const res = await Api.get('/reports/last');
      if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
      state.lastReport = res;
      state.autoSend = !!res.auto_send;
      state.sendHour = res.report_send_hour != null ? res.report_send_hour : null;
      state.prefsLoaded = true;
      state.prefsError = '';
    } catch (e) {
      state.prefsLoaded = false;
      state.prefsError = e.message || String(e);
    }
    renderLastCard();
  }

  async function loadReportFiles() {
    historyCard.innerHTML = '<div class="skeleton" style="height:80px;width:100%;border-radius:6px;"></div>';
    autoCard.innerHTML = '<div class="skeleton" style="height:80px;width:100%;border-radius:6px;"></div>';

    try {
      const res = await Api.get('/reports/files');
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
      historyCard.innerHTML = '<div class="empty" style="padding:var(--s-4);color:var(--c-danger);"><p>Failed to load history: ' + escapeHtml(e.message || e) + '</p></div>';
      autoCard.innerHTML = '<div class="empty" style="padding:var(--s-4);color:var(--c-danger);"><p>Failed to load auto-send history.</p></div>';
    }
  }

  // Init
  renderGenerateCard();
  loadLastReport();
  loadReportFiles();

  return container;
}

export function destroy() {
  // Cleanup handled per-render
}