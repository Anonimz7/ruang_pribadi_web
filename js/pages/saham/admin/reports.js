/* pages/admin/reports.js — Reports Admin with API */
import { createEl, escapeHtml, safeUrl } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api, { ApiError } from '../../../core/api.js';
import { toast } from '../../../ui/toast.js';

export function render() {
  const state = {
    prefs: { auto_send: false, last_report_at: null, last_auto_send_at: null },
    prefsLoaded: false,
    prefsLoading: true,
    prefsLoadError: '',
    saving: false,
    epoch: 0,
    prefsEpoch: 0,
    filesEpoch: 0,
  };

  const container = createEl('div', { class: 'admin-report-prefs' }, []);

  container.appendChild(createEl('h1', {}, ['Reports Admin']));
  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['Manage automated report generation settings.']));

  const card = createEl('div', { class: 'card', style: { maxWidth: '560px', margin: '0 auto' } });
  container.appendChild(card);

  // History card
  const historyCard = createEl('div', { class: 'card', style: { maxWidth: '560px', margin: 'var(--s-5) auto 0' } });
  container.appendChild(historyCard);

  async function loadPrefs() {
    const epoch = ++state.prefsEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.prefsEpoch || pageEpoch !== state.epoch;
    state.prefsLoading = true;
    try {
      const res = await Api.get('/reports/last');
      if (stale()) return;
      if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
      state.prefs = {
        auto_send: res?.auto_send || false,
        last_report_at: res?.last_report_at || null,
        last_auto_send_at: res?.last_auto_send_at || null,
      };
      state.prefsLoaded = true;
      state.prefsLoadError = '';
    } catch (e) {
      if (stale()) return;
      // Jangan tampilkan default OFF seolah setting asli: tandai gagal
      // agar Save terblokir dan tidak menimpa preferensi yang sebenarnya.
      state.prefsLoaded = false;
      state.prefsLoadError = e.message || String(e);
    } finally {
      if (!stale()) state.prefsLoading = false;
    }
    if (stale()) return;
    renderPrefs();
  }

  function renderPrefs() {
    card.innerHTML = '';
    card.appendChild(createEl('div', { class: 'card__head' }, [], []));
    card.querySelector('.card__head').innerHTML = '<div class="card__title">Report Preferences</div>';

    const body = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-4)' } });
    const prefsReady = state.prefsLoaded && !state.prefsLoading;
    body.innerHTML = `
      ${state.prefsLoading ? '<div style="font-size:var(--text-sm);color:var(--c-text-3);">Loading preferences...</div>' : ''}
      ${!state.prefsLoading && state.prefsLoadError ? `<div style="font-size:var(--text-sm);color:var(--c-danger);">Failed to load preferences: ${escapeHtml(state.prefsLoadError)}. Saving is disabled until preferences load successfully.</div>` : ''}
      <div class="field field--inline" style="justify-content:space-between;">
        <label class="field__label">Auto-send reports to email</label>
        <div class="toggle ${state.prefs.auto_send ? 'toggle--on' : 'toggle--off'}" id="auto-send-toggle" ${prefsReady && !state.saving ? '' : 'aria-disabled="true" style="opacity:0.5;pointer-events:none;"'}></div>
      </div>
      <div style="font-size:var(--text-sm);color:var(--c-text-3);">
        Last generated: ${state.prefs.last_report_at && !isNaN(new Date(state.prefs.last_report_at)) ? new Date(state.prefs.last_report_at).toLocaleString('en-US') : '-'}<br>
        Last auto-send: ${state.prefs.last_auto_send_at && !isNaN(new Date(state.prefs.last_auto_send_at)) ? new Date(state.prefs.last_auto_send_at).toLocaleString('en-US') : '-'}
      </div>
      <div style="display:flex;gap:var(--s-3);">
        <button class="btn btn--primary" id="save-prefs" ${state.saving || !prefsReady ? 'disabled' : ''}>
          ${state.saving ? '<span style="width:18px;height:18px;border:2px solid rgba(255,255,255,0.5);border-top-color:white;border-radius:50%;animation:spin 0.8s linear infinite;"></span> Saving...' : icons['save'] + ' Save Preferences'}
        </button>
      </div>
    `;
    card.appendChild(body);

    const toggle = body.querySelector('#auto-send-toggle');
    toggle.addEventListener('click', () => {
      if (!state.prefsLoaded || state.prefsLoading || state.saving) return;
      state.prefs.auto_send = !state.prefs.auto_send;
      renderPrefs();
    });

    const saveBtn = body.querySelector('#save-prefs');
    saveBtn.addEventListener('click', async () => {
      if (state.saving || !state.prefsLoaded || state.prefsLoading) return;
      const pageEpoch = state.epoch;
      state.saving = true;
      renderPrefs();
      try {
        const res = await Api.put('/reports/preferences', { auto_send: state.prefs.auto_send });
        if (pageEpoch !== state.epoch) return;
        if (res?.success) {
          toast('Preferences saved successfully', { type: 'success' });
          await loadPrefs();
        } else {
          toast('Failed to save: ' + (res?.message || 'unknown error'), { type: 'error' });
        }
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Failed to save: ' + (e.message || e), { type: 'error' });
      } finally {
        if (pageEpoch === state.epoch) {
          state.saving = false;
          renderPrefs();
        }
      }
    });
  }

  async function loadReportFiles() {
    const epoch = ++state.filesEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.filesEpoch || pageEpoch !== state.epoch;
    historyCard.innerHTML = '<div class="skeleton" style="height:80px;width:100%;border-radius:6px;"></div>';

    try {
      const res = await Api.get('/reports/files');
      if (stale()) return;
      if (!res || !Array.isArray(res.files)) throw new Error('unexpected response (session may have expired)');
      const files = res.files;
      renderHistory(files);
    } catch (e) {
      if (stale()) return;
      historyCard.innerHTML = '<div class="empty" style="padding:var(--s-4);color:var(--c-danger);"><p>Failed to load history: ' + escapeHtml(e.message || e) + '</p></div>';
    }
  }

  function renderHistory(files) {
    historyCard.innerHTML = '';
    historyCard.appendChild(createEl('div', { class: 'card__head' }, [], []));
    historyCard.querySelector('.card__head').innerHTML = '<div class="card__title">Generated Report Files</div>';

    const body = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });

    if (files.length === 0) {
      body.innerHTML = '<p style="color:var(--c-text-3);font-size:var(--text-sm);">No report files yet.</p>';
    } else {
      files.forEach(f => {
        const row = createEl('div', {
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 'var(--s-3)', background: 'var(--c-surface-2)', borderRadius: 'var(--radius)' }
        });
        const fname = f.name || f.filename || 'report.csv';
        row.innerHTML = `
          <div>
            <div style="font-weight:500;font-size:var(--text-sm);">${escapeHtml(fname)}</div>
            <div style="font-size:var(--text-xs);color:var(--c-text-3);">${(f.generated_at || f.created_at) && !isNaN(new Date(f.generated_at || f.created_at)) ? new Date(f.generated_at || f.created_at).toLocaleString('en-US') : '-'}</div>
          </div>
          <button type="button" data-download="${escapeHtml(fname)}" class="btn btn--ghost btn--sm" title="Download">${icons['download']}</button>
        `;
        body.appendChild(row);
      });
      body.querySelectorAll('[data-download]').forEach((btn) => {
        btn.addEventListener('click', () => {
          Api.openTicketedUrl(Api.getDownloadUrl(
            '/reports/download/' + encodeURIComponent(btn.dataset.download)))
            .catch((e) => toast(
              'Download gagal: ' + (e.message || e), { type: 'error' }));
        });
      });
    }

    historyCard.appendChild(body);
  }

  container._cleanup = () => {
    state.epoch++;
    state.prefsEpoch++;
    state.filesEpoch++;
    state.saving = false;
    state.prefsLoading = false;
    if (state._timer) clearTimeout(state._timer);
  };

  // Init
  renderPrefs();
  loadPrefs();
  loadReportFiles();

  return container;
}
