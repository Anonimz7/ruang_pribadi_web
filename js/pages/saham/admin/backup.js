/* pages/admin/backup.js — Backup System (Flutter parity: GDrive + progress + history) */
import { createEl, escapeHtml } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api from '../../../core/api.js';
import { connectWebSocket } from '../../../core/ws.js';
import { toast } from '../../../ui/toast.js';
import { createModal } from '../../../ui/modal.js';
import { formatBytes } from '../../../utils/format.js';

function formatDate(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-US') + ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

const PHASE_LABEL = {
  dumping: 'MySQL Dump',
  zipping: 'Creating ZIP',
  uploading: 'Upload to GDrive',
  done: 'Done',
  partial: 'Partial',
  failed: 'Failed',
};

export function render() {
  const state = {
    gdriveConnected: false,
    gdriveStorage: null,      // {limit_gb, usage_gb, remaining_mb}
    phase: 'idle',
    percent: 0,
    statusMessage: '',
    warnings: [],      // [{stage, message}] dari backend saat partial/failed
    failedStages: [],  // [stage] tahap yang gagal
    history: [],
    statusError: '',
    gdriveError: '',
    historyError: '',
    ws: null,
    epoch: 0,
    statusEpoch: 0,
    gdriveEpoch: 0,
    historyEpoch: 0,
  };
  const openModals = new Set();
  const trackModal = (m) => { if (m) openModals.add(m); return m; };

  const container = createEl('div', { class: 'admin-backup' }, []);
  container.appendChild(createEl('h1', {}, ['Backup System']));
  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['Manage database backups and Google Drive integration.']));

  // ── GDrive card ──
  const gdriveCard = createEl('div', { class: 'card' });
  container.appendChild(gdriveCard);

  // ── Backup button ──
  const backupBtn = createEl('button', { type: 'button', class: 'btn btn--accent admin-backup__run' }, []);
  container.appendChild(backupBtn);

  // ── Progress card ──
  const progressCard = createEl('div', { class: 'card', style: { display: 'none' } });
  container.appendChild(progressCard);

  // ── History ──
  const historyWrap = createEl('div', { class: 'card' });
  container.appendChild(historyWrap);

  // ═══ RENDER: GDRIVE ═══════════════════════════════════
  function renderGdrive() {
    gdriveCard.innerHTML = '';
    gdriveCard.appendChild(createEl('div', { class: 'card__head' }, [], []));
    gdriveCard.querySelector('.card__head').innerHTML = '<div class="card__title">Google Drive</div>';

    const body = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-4)' } });
    const connected = state.gdriveConnected;

    const row = createEl('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--s-3)' } });
    const iconBox = createEl('div', {
      class: 'admin-backup__gdrive-icon ' + (connected ? 'admin-backup__gdrive-icon--ok' : 'admin-backup__gdrive-icon--off'),
    });
    iconBox.innerHTML = connected ? icons['cloud'] : icons['cloud-off'];
    row.appendChild(iconBox);

    const textWrap = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } });
    textWrap.appendChild(createEl('div', {
      style: { fontWeight: 600, color: connected ? 'var(--c-success)' : state.gdriveError ? 'var(--c-danger)' : 'var(--c-warn)' },
    }, [connected ? 'Google Drive Connected' : state.gdriveError ? 'Google Drive status unknown' : 'Google Drive Disconnected']));
    textWrap.appendChild(createEl('p', { class: 'field__hint' },
      [connected ? 'Backups auto-upload' : state.gdriveError ? `Failed to load: ${state.gdriveError}` : 'Click Connect to authorize']));
    row.appendChild(textWrap);
    body.appendChild(row);

    // Storage progress
    const storage = state.gdriveStorage;
    if (connected && storage && storage.limit_gb > 0) {
      const pct = storage.usage_gb == null ? 0 : Math.min(100, (storage.usage_gb / storage.limit_gb) * 100);
      const progress = createEl('div', {});
      progress.appendChild(createEl('div', { class: 'progress' }, [], []));
      progress.querySelector('.progress').appendChild(createEl('div', {
        class: 'progress__bar',
        style: { width: pct + '%', background: 'var(--c-success)' },
      }));
      const info = createEl('div', {
        style: { display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)', color: 'var(--c-text-3)', marginTop: 'var(--s-1)' },
      });
      info.append(
        createEl('span', {}, [`${storage.usage_gb == null ? '—' : storage.usage_gb.toFixed(1)} / ${storage.limit_gb.toFixed(1)} GB`]),
        createEl('span', {}, [storage.remaining_mb == null ? '— MB left' : `${Math.round(storage.remaining_mb)} MB left`]),
      );
      progress.appendChild(info);
      body.appendChild(progress);
    }

    // Buttons
    const btns = createEl('div', { style: { display: 'flex', gap: 'var(--s-3)' } });
    if (connected) {
      const terhubung = createEl('button', { type: 'button', class: 'btn btn--secondary', disabled: true }, ['Connected']);
      const putuskan = createEl('button', { type: 'button', class: 'btn btn--ghost', style: { color: 'var(--c-danger)' } }, ['Disconnect']);
      putuskan.addEventListener('click', confirmDisconnect);
      btns.append(terhubung, putuskan);
    } else {
      const hubungkan = createEl('button', { type: 'button', class: 'btn btn--primary' }, []);
      hubungkan.innerHTML = `${icons['link']} Connect`;
      hubungkan.addEventListener('click', connectGdrive);
      btns.append(hubungkan);
    }
    body.appendChild(btns);

    gdriveCard.appendChild(body);
  }

  async function connectGdrive() {
    const pageEpoch = state.epoch;
    try {
      const res = await Api.post('/admin/backup/gdrive/auth');
      if (pageEpoch !== state.epoch) return;
      if (!res?.auth_url) { toast('Failed to get auth URL', { type: 'error' }); return; }

      const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
      const steps = createEl('div', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)', lineHeight: 1.7 } });
      steps.append(
        createEl('div', {}, ['1. Open the link below & log in to Google']),
        createEl('div', {}, ['2. After granting, the browser redirects to localhost']),
        createEl('div', {}, ['3. Copy the code from the URL (?code=XXX part)']),
        createEl('div', {}, ['4. Paste the code below']),
      );
      content.appendChild(steps);

      const link = createEl('a', { href: res.auth_url, target: '_blank', rel: 'noopener', class: 'admin-backup__authlink' }, [res.auth_url]);
      content.appendChild(link);

      const field = createEl('div', { class: 'field' });
      field.appendChild(createEl('label', { class: 'field__label' }, ['Authorization Code']));
      const codeInput = createEl('input', { type: 'text', class: 'field__input', placeholder: 'Paste code from URL...' });
      field.appendChild(codeInput);
      content.appendChild(field);

      const footer = createEl('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)' } });
      const modal = trackModal(createModal({ title: '🔐 Google Drive Auth', content, width: '440px' }));

      const cancelBtn = createEl('button', { type: 'button', class: 'btn btn--secondary' }, ['Cancel']);
      cancelBtn.addEventListener('click', () => modal.close());

      const hubungkanBtn = createEl('button', { type: 'button', class: 'btn btn--primary' }, ['Connect']);
      hubungkanBtn.addEventListener('click', async () => {
        if (hubungkanBtn.disabled) return;
        const code = codeInput.value.trim();
        if (!code) { toast('Enter the authorization code', { type: 'error' }); return; }
        hubungkanBtn.disabled = true;
        try {
          const res = await Api.post('/admin/backup/gdrive/code', { code });
          if (pageEpoch !== state.epoch) return;
          if (res?.success === false) throw new Error(res.message || 'request rejected');
          toast('Google Drive connected!', { type: 'success' });
          modal.close();
          loadAll();
        } catch (e) {
          if (pageEpoch !== state.epoch) return;
          toast('Failed to connect: ' + (e.message || e), { type: 'error' });
          hubungkanBtn.disabled = false;
        }
      });

      footer.append(cancelBtn, hubungkanBtn);
      content.appendChild(footer);
    } catch (e) {
      if (pageEpoch !== state.epoch) return;
      toast('Failed to get auth URL: ' + (e.message || e), { type: 'error' });
    }
  }

  async function confirmDisconnect() {
    const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    content.appendChild(createEl('p', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)' } },
      ['Backups will no longer upload to Google Drive.']));
    const footer = createEl('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' } });
    const modal = trackModal(createModal({ title: 'Disconnect GDrive?', content, width: '380px' }));

    const cancelBtn = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancelBtn.addEventListener('click', () => modal.close());
    const putusBtn = createEl('button', { class: 'btn btn--danger' }, ['Disconnect']);
    putusBtn.addEventListener('click', async () => {
      if (putusBtn.disabled) return;
      putusBtn.disabled = true;
      const pageEpoch = state.epoch;
      try {
        const res = await Api.post('/admin/backup/gdrive/disconnect');
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast('Google Drive disconnected', { type: 'success' });
        modal.close();
        loadAll();
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Failed: ' + (e.message || e), { type: 'error' });
        putusBtn.disabled = false;
      }
    });
    footer.append(cancelBtn, putusBtn);
    content.appendChild(footer);
  }

  // ═══ RENDER: BACKUP BUTTON + PROGRESS ═══════════════════
  const backupSedangBerjalan = () => ['dumping', 'zipping', 'uploading'].includes(state.phase);

  function renderBackupButton() {
    backupBtn.innerHTML = '';
    backupBtn.disabled = backupSedangBerjalan();
    if (backupSedangBerjalan()) {
      backupBtn.appendChild(createEl('span', { class: 'admin-backup__spin' }));
      backupBtn.appendChild(createEl('span', {}, ['Running...']));
    } else {
      backupBtn.innerHTML = `${icons['database']} Start Backup Now`;
    }
  }

  function renderProgress() {
    if (state.phase === 'idle' && state.statusError) {
      progressCard.style.display = '';
      progressCard.innerHTML = '';
      const body = createEl('div', { style: { display: 'flex', gap: 'var(--s-3)', alignItems: 'center', flexWrap: 'wrap' } });
      body.appendChild(createEl('span', { style: { color: 'var(--c-danger)', fontSize: 'var(--text-sm)' } },
        [`Backup status unknown — failed to load: ${state.statusError}. A backup may already be running.`]));
      const retry = createEl('button', { type: 'button', class: 'btn btn--secondary btn--sm' }, ['Retry']);
      retry.addEventListener('click', loadStatus);
      body.appendChild(retry);
      progressCard.appendChild(body);
      return;
    }
    if (state.phase === 'idle') {
      progressCard.style.display = 'none';
      return;
    }
    progressCard.style.display = '';
    progressCard.innerHTML = '';
    progressCard.appendChild(createEl('div', { class: 'card__head' }, [], []));

    const done = state.phase === 'done';
    const partial = state.phase === 'partial';
    const failed = state.phase === 'failed';
    const tone = done ? 'ok' : partial ? 'warn' : failed ? 'err' : 'run';
    const toneColor = done ? 'success' : partial ? 'warn' : failed ? 'danger' : 'primary';

    progressCard.querySelector('.card__head').innerHTML =
      `<div class="card__title" style="color:var(--c-${toneColor});">${icons[done ? 'check' : (partial || failed) ? 'alert-circle' : 'refresh']} ${escapeHtml(PHASE_LABEL[state.phase] || state.phase)}</div>`;

    const body = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });

    const pctRow = createEl('div', {
      style: { display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)' },
    });
    pctRow.append(
      createEl('span', { style: { color: 'var(--c-text-3)' } }, [state.statusMessage]),
      createEl('span', { style: { fontWeight: 700, color: `var(--c-${toneColor})` } }, [`${state.percent}%`]),
    );
    body.appendChild(pctRow);

    const progress = createEl('div', { class: 'progress' });
    progress.appendChild(createEl('div', {
      class: 'progress__bar',
      style: {
        width: (state.percent || 0) + '%',
        background: `var(--c-${toneColor})`,
        transition: 'width var(--dur-slow) var(--ease)',
      },
    }));
    body.appendChild(progress);

    // Tahap gagal eksplisit dari backend (partial/failed); teks lewat
    // createEl = text node, jadi data API tidak masuk innerHTML.
    const warningLines = state.warnings.length
      ? state.warnings.map(w => w?.message || w?.stage || String(w))
      : state.failedStages.map(stage => `Stage failed: ${stage}`);
    if (warningLines.length) {
      const list = createEl('ul', {
        style: { margin: 0, paddingLeft: 'var(--s-4)', color: 'var(--c-warn)', fontSize: 'var(--text-sm)' },
      });
      warningLines.forEach(line => list.appendChild(createEl('li', {}, [String(line)])));
      body.appendChild(list);
    }

    progressCard.appendChild(body);
  }

  // ═══ RENDER: HISTORY ═══════════════════════════════════
  function renderHistory() {
    historyWrap.innerHTML = '';
    historyWrap.appendChild(createEl('div', { class: 'card__head' }, [], []));
    historyWrap.querySelector('.card__head').innerHTML = `
      <div>
        <div class="card__title">Backup History</div>
        <div class="card__subtitle">${state.history.length} item${state.history.length === 1 ? '' : 's'}</div>
      </div>
    `;

    const body = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' } });

    if (state.history.length === 0) {
      body.appendChild(createEl('p', { class: 'admin-backup__empty', style: state.historyError ? { color: 'var(--c-danger)' } : {} },
        [state.historyError ? `Failed to load backup history: ${state.historyError}` : 'No backups yet']));
      if (state.historyError) {
        const retry = createEl('button', { type: 'button', class: 'btn btn--secondary btn--sm' }, ['Retry']);
        retry.addEventListener('click', loadHistory);
        body.appendChild(retry);
      }
    } else {
      state.history.forEach(h => body.appendChild(buildHistoryItem(h)));
    }
    historyWrap.appendChild(body);
  }

  function buildHistoryItem(h) {
    const filename = h.filename || 'backup.zip';
    const row = createEl('div', { class: 'admin-backup__row' });

    // Icon box
    const iconBox = createEl('div', { class: 'admin-backup__row-icon' });
    iconBox.innerHTML = icons['database'];
    row.appendChild(iconBox);

    // Text
    const text = createEl('div', { class: 'admin-backup__row-text' });
    text.appendChild(createEl('div', { class: 'admin-backup__row-name', title: filename }, [filename]));
    const meta = createEl('div', { class: 'admin-backup__row-meta' });
    const gdriveSpan = createEl('span', {
      style: { color: h.gdrive_uploaded ? 'var(--c-success)' : 'var(--c-warn)', display: 'inline-flex', alignItems: 'center', gap: 4 },
      title: h.gdrive_uploaded ? 'Uploaded to GDrive' : 'Not uploaded to GDrive',
    }, []);
    gdriveSpan.innerHTML = h.gdrive_uploaded ? `${icons['cloud']} GDrive` : `${icons['cloud-off']} local`;
    meta.append(
      createEl('span', {}, [h.date_str || formatDate(h.timestamp)]),
      createEl('span', {}, ['•']),
      createEl('span', {}, [h.size_mb != null ? `${h.size_mb} MB` : formatBytes(h.size_bytes)]),
      createEl('span', {}, ['•']),
      gdriveSpan,
    );
    text.appendChild(meta);
    row.appendChild(text);

    // Actions
    const actions = createEl('div', { style: { display: 'flex', gap: 'var(--s-1)', flexShrink: 0 } });
    const dlBtn = createEl('button', {
      type: 'button',
      class: 'btn btn--ghost btn--sm',
      title: 'Download',
    }, []);
    dlBtn.addEventListener('click', () => {
      Api.openTicketedUrl(Api.getDownloadUrl(
        '/admin/backup/download/' + encodeURIComponent(filename)))
        .catch((e) => toast(
          'Download gagal: ' + (e.message || e), { type: 'error' }));
    });
    dlBtn.innerHTML = icons['download'];
    dlBtn.style.color = 'var(--c-text-2)';
    actions.appendChild(dlBtn);

    const delBtn = createEl('button', { type: 'button', class: 'btn btn--ghost btn--sm', title: 'Delete', style: { color: 'var(--c-danger)' } }, []);
    delBtn.innerHTML = icons['trash'];
    delBtn.addEventListener('click', () => confirmDelete(filename));
    actions.appendChild(delBtn);
    row.appendChild(actions);

    return row;
  }

  async function confirmDelete(filename) {
    const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    content.appendChild(createEl('p', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)' } },
      [`Delete "${filename}" permanently?`]));
    const footer = createEl('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' } });
    const modal = trackModal(createModal({ title: 'Delete Backup?', content, width: '380px' }));

    const cancelBtn = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancelBtn.addEventListener('click', () => modal.close());
    const delBtn = createEl('button', { class: 'btn btn--danger' }, ['Delete']);
    delBtn.addEventListener('click', async () => {
      if (delBtn.disabled) return;
      delBtn.disabled = true;
      const pageEpoch = state.epoch;
      try {
        const res = await Api.delete(`/admin/backup/${encodeURIComponent(filename)}`);
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast(`${filename} deleted`, { type: 'success' });
        modal.close();
        loadHistory();
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Failed to delete: ' + (e.message || e), { type: 'error' });
        delBtn.disabled = false;
      }
    });
    footer.append(cancelBtn, delBtn);
    content.appendChild(footer);
  }

  // ═══ ACTIONS ═══════════════════════════════════════════
  function startBackup() {
    const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    content.appendChild(createEl('p', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)' } },
      ['This will dump the MySQL database, create a ZIP archive, and upload to Google Drive (if connected).']));
    const footer = createEl('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' } });
    const modal = trackModal(createModal({ title: 'Start Backup?', content, width: '400px' }));

    const cancelBtn = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancelBtn.addEventListener('click', () => modal.close());
    const mulaiBtn = createEl('button', { class: 'btn btn--primary' }, ['Start']);
    mulaiBtn.addEventListener('click', async () => {
      if (mulaiBtn.disabled) return;
      const pageEpoch = state.epoch;
      mulaiBtn.disabled = true;
      try {
        const res = await Api.post('/admin/backup/run');
        if (pageEpoch !== state.epoch) return;
        if (!res?.success) throw new Error(res?.message || 'unknown');
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        mulaiBtn.disabled = false;
        toast('Failed to start backup: ' + (e.message || e), { type: 'error' });
        return;
      }
      // Backup sudah jalan di backend; kegagalan memantau progres di bawah
      // tidak boleh dilaporkan sebagai kegagalan backup (risiko backup ganda).
      toast('Backup started!', { type: 'success' });
      modal.close();
      loadStatus();
      if (!ensureBackupSocket()) {
        toast('Backup started, but live progress monitoring is unavailable. Refresh to check status.', { type: 'warn' });
      }
    });
    footer.append(cancelBtn, mulaiBtn);
    content.appendChild(footer);
  }

  backupBtn.addEventListener('click', startBackup);

  // ═══ DATA ═══════════════════════════════════════════════
  async function loadAll() {
    await Promise.all([loadStatus(), loadGdrive(), loadHistory()]);
  }

  // Kontrak status backend (REST + WS sama): phase terminal done/partial/
  // failed; partial membawa warnings [{stage, message}] + failed_stages.
  function applyStatus(data) {
    state.phase = data?.phase || 'idle';
    state.percent = Number.isFinite(Number(data?.percent)) && data?.percent != null ? Math.min(100, Math.max(0, Number(data.percent))) : 0;
    state.statusMessage = data?.message || '';
    state.warnings = Array.isArray(data?.warnings) ? data.warnings : [];
    state.failedStages = Array.isArray(data?.failed_stages) ? data.failed_stages : [];
  }

  async function loadStatus() {
    const epoch = ++state.statusEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.statusEpoch || pageEpoch !== state.epoch;
    try {
      const res = await Api.get('/admin/backup/status');
      if (stale()) return;
      if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
      applyStatus(res);
      state.statusError = '';
    } catch (e) {
      if (stale()) return;
      state.phase = 'idle';
      state.statusError = e.message || String(e);
    }
    renderBackupButton();
    renderProgress();
  }

  async function loadGdrive() {
    const epoch = ++state.gdriveEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.gdriveEpoch || pageEpoch !== state.epoch;
    try {
      const res = await Api.get('/admin/backup/gdrive/info');
      if (stale()) return;
      if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
      state.gdriveConnected = !!res.connected;
      state.gdriveStorage = res.storage || null;
      state.gdriveError = '';
    } catch (e) {
      if (stale()) return;
      state.gdriveConnected = false;
      state.gdriveStorage = null;
      state.gdriveError = e.message || String(e);
    }
    renderGdrive();
  }

  async function loadHistory() {
    const epoch = ++state.historyEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.historyEpoch || pageEpoch !== state.epoch;
    try {
      const res = await Api.get('/admin/backup/history');
      if (stale()) return;
      if (!res || !Array.isArray(res.history)) throw new Error('unexpected response (session may have expired)');
      state.history = res.history;
      state.historyError = '';
    } catch (e) {
      if (stale()) return;
      state.history = [];
      state.historyError = e.message || String(e);
    }
    renderHistory();
  }

  // ═══ WEBSOCKET ══════════════════════════════════════════
  // Satu koneksi progres untuk halaman ini; dipanggil saat init dan
  // dipastikan lagi setelah Start Backup bila koneksi awal putus/gagal.
  function ensureBackupSocket() {
    if (state.wsPending) return true;
    if (state.ws && (state.ws.readyState === WebSocket.CONNECTING || state.ws.readyState === WebSocket.OPEN)) {
      return true;
    }
    const wsEpoch = state.epoch;
    state.wsPending = true;
    try {
      connectWebSocket('/ws/backup-progress', {
        tag: 'AdminBackup',
        onMessage: (data) => {
          if (wsEpoch !== state.epoch) return;
          if (data.type !== 'backup-status') return;
          state.statusEpoch++; // pesan WS lebih baru dari REST yang jalan
          applyStatus(data);
          state.statusError = ''; // status WS segar menggantikan error REST
          renderBackupButton();
          renderProgress();

          if (state.phase === 'done' || state.phase === 'partial' || state.phase === 'failed') {
            loadHistory();
            loadGdrive();
            if (state.phase === 'done') {
              toast('Backup complete!', { type: 'success' });
            } else if (state.phase === 'partial') {
              const stages = state.failedStages.length
                ? state.failedStages.join(', ')
                : (data.error || data.message || 'some stages');
              toast(`Backup partial: ${stages} failed. Local ZIP saved; see warnings.`, { type: 'warn' });
            } else {
              toast(`Backup failed: ${data.error || 'Unknown error'}`, { type: 'error' });
            }
          }
        },
      }).then((ws) => {
        if (wsEpoch !== state.epoch) { ws?.close(); return; }
        state.ws = ws;
      }).catch((e) => console.error(
          '[AdminBackup] Failed to connect progress WebSocket:', e))
        .finally(() => { state.wsPending = false; });
    } catch (e) {
      console.error('[AdminBackup] Failed to connect progress WebSocket:', e);
      state.ws = null;
      state.wsPending = false;
      return false;
    }
    return true;
  }

  // Cleanup
  container._cleanup = () => {
    state.epoch++;
    state.statusEpoch++;
    state.gdriveEpoch++;
    state.historyEpoch++;
    openModals.forEach((m) => { try { m.close(); } catch (_) {} });
    openModals.clear();
    if (state.ws) {
      state.ws.onmessage = null;
      state.ws.onerror = null;
      state.ws.onclose = null;
      state.ws.close();
      state.ws = null;
    }
  };

  // Init
  loadAll();
  ensureBackupSocket();

  return container;
}