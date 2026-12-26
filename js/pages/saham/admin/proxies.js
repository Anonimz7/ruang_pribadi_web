/* pages/admin/proxies.js — Proxy Scraper Settings (Flutter parity: 3 tabs) */
import { createEl, escapeHtml } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api from '../../../core/api.js';
import { toast } from '../../../ui/toast.js';

function formatLatency(ms) {
  if (ms == null || ms === '' || !Number.isFinite(Number(ms))) return '-';
  return `${ms} ms`;
}

export function render() {
  const state = {
    proxies: '',
    keyConfigured: false,
    keyMasked: '',
    saving: false,
    // Satu flag mutasi bersama Save/Sync/Test antar-tab: tidak ada dua
    // mutasi jalan bersamaan, jadi tidak saling menimpa di server.
    mutating: false,
    mutationEpoch: 0,
    // Edit belum disimpan; reload settings tidak boleh menimpanya.
    dirty: false,
    textareaDirty: false,
    keyDirty: false,
    tab: 'webshare',            // 'webshare' | 'proxy' | 'log'
    testResult: null,           // POST /proxies/test
    keyTestResult: null,        // POST /proxies/webshare/test
    logLines: [],
    logFile: '',
    logsLoading: false,
    settingsLoaded: false,
    settingsError: '',
    logsError: '',
    epoch: 0,
    settingsEpoch: 0,
    settingsLoadingEpoch: 0,
    logsEpoch: 0,
  };

  const container = createEl('div', { class: 'admin-proxies' }, []);
  container.appendChild(createEl('h1', {}, ['Proxy Scraper']));
  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['Proxy rotation configuration for the scraper.']));

  // Banner status load settings: selama settings belum termuat Save
  // dimatikan (textarea kosong bukan berarti daftar server kosong), dan
  // kegagalan load tampil dengan tombol Retry, bukan diam di console.
  const settingsBanner = createEl('div', { class: 'admin-proxies__result admin-proxies__result--err', style: { display: 'none', marginBottom: 'var(--s-4)' } });
  const settingsBannerText = createEl('span', {}, []);
  const settingsRetryBtn = createEl('button', { type: 'button', class: 'btn btn--secondary btn--sm' }, ['Retry']);
  settingsRetryBtn.addEventListener('click', () => {
    const loadSahJalan = state.settingsLoadingEpoch
      && state.settingsLoadingEpoch === state.settingsEpoch;
    if (state.mutating || loadSahJalan) return;
    loadProxySettings();
  });
  settingsBanner.append(settingsBannerText, settingsRetryBtn);
  container.appendChild(settingsBanner);

  function renderSettingsBanner() {
    if (state.settingsLoaded) {
      settingsBanner.style.display = 'none';
      return;
    }
    settingsBanner.style.display = '';
    settingsBannerText.textContent = state.settingsError
      ? `Failed to load proxy settings${typeof state.settingsError === 'string' && state.settingsError ? ': ' + state.settingsError : ''}. Save stays disabled until settings load successfully, so the server list cannot be overwritten by an empty form.`
      : 'Loading proxy settings…';
    settingsRetryBtn.style.display = state.settingsError ? '' : 'none';
  }

  // ── Tabs ──
  const tabs = createEl('div', { class: 'tabs' });
  const tabWeb = createEl('button', { type: 'button', class: 'tabs__item tabs__item--active' }, ['Webshare']);
  const tabProxy = createEl('button', { type: 'button', class: 'tabs__item' }, ['Proxy']);
  const tabLog = createEl('button', { type: 'button', class: 'tabs__item' }, ['Log']);
  tabs.append(tabWeb, tabProxy, tabLog);
  container.appendChild(tabs);

  // ── Panes ──
  const paneWeb = createEl('div', { class: 'admin-proxies__pane' });
  const paneProxy = createEl('div', { class: 'admin-proxies__pane', style: { display: 'none' } });
  const paneLog = createEl('div', { class: 'admin-proxies__pane', style: { display: 'none' } });
  container.append(paneWeb, paneProxy, paneLog);

  function switchTab(tab) {
    state.tab = tab;
    tabWeb.classList.toggle('tabs__item--active', tab === 'webshare');
    tabProxy.classList.toggle('tabs__item--active', tab === 'proxy');
    tabLog.classList.toggle('tabs__item--active', tab === 'log');
    paneWeb.style.display = tab === 'webshare' ? '' : 'none';
    paneProxy.style.display = tab === 'proxy' ? '' : 'none';
    paneLog.style.display = tab === 'log' ? '' : 'none';
    if (tab === 'log' && !state.logFile && !state.logsLoading) loadLogs();
  }
  tabWeb.addEventListener('click', () => switchTab('webshare'));
  tabProxy.addEventListener('click', () => switchTab('proxy'));
  tabLog.addEventListener('click', () => switchTab('log'));

  // Diisi di bagian BUILD; handler pane merender kedua pane lewat sini
  // agar tombol tab sebelah ikut disabled/hidup mengikuti flag bersama.
  let webshareCard = null;
  let proxyCard = null;

  function renderBothPanes() {
    webshareCard?._render?.();
    proxyCard?._render?.();
  }

  function recomputeDirty() {
    const ta = proxyCard?.querySelector('textarea');
    const ki = webshareCard?._keyInput;
    state.textareaDirty = !!ta && ta.value.trim() !== (state.proxies || '').trim();
    state.keyDirty = !!ki && ki.value.trim() !== '';
    state.dirty = state.textareaDirty || state.keyDirty;
  }

  // ═══ TAB: WEBSHARE ═════════════════════════════════════
  function buildWebsharePane() {
    const card = createEl('div', { class: 'card admin-proxies__card' });

    // Status header
    const statusRow = createEl('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--s-2)', flexWrap: 'wrap' } });
    const statusIcon = createEl('span', { style: { display: 'inline-flex' } });
    const statusText = createEl('span', { style: { fontWeight: 600 } });
    const statusBadge = createEl('span', {});

    function renderStatus() {
      statusIcon.innerHTML = icons['key'];
      if (state.keyConfigured) {
        statusIcon.style.color = 'var(--c-success)';
        statusText.textContent = 'API Key Configured';
        statusText.style.color = 'var(--c-success)';
        statusBadge.className = 'badge badge--success';
        statusBadge.textContent = 'Active';
      } else if (state.settingsError) {
        statusIcon.style.color = 'var(--c-danger)';
        statusText.textContent = 'Failed to load settings';
        statusText.style.color = 'var(--c-danger)';
        statusBadge.className = 'badge badge--danger';
        statusBadge.textContent = 'Error';
      } else {
        statusIcon.style.color = 'var(--c-warn)';
        statusText.textContent = 'No API Key Yet';
        statusText.style.color = 'var(--c-warn)';
        statusBadge.className = 'badge badge--warn';
        statusBadge.textContent = 'Not yet';
      }
    }
    statusRow.append(statusIcon, statusText, statusBadge);
    card.appendChild(statusRow);

    // Masked key box
    const maskBox = createEl('div', { class: 'admin-proxies__mask', style: { display: 'none' } });
    maskBox.innerHTML = `<span style="display:inline-flex;color:var(--c-text-3);">${icons['key']}</span>`;
    const maskText = createEl('span', { class: 'admin-proxies__mask-text' }, []);
    maskBox.appendChild(maskText);
    card.appendChild(maskBox);

    // Input key baru
    const keyInput = createEl('input', {
      type: 'password',
      class: 'field__input',
      placeholder: 'Paste Webshare API key (ws_xxxx)',
      autocomplete: 'off',
      style: { marginTop: 'var(--s-4)', fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' },
    });
    keyInput.addEventListener('input', () => {
      recomputeDirty();
    });
    card.appendChild(keyInput);

    const keyHint = createEl('p', { class: 'field__hint' }, []);
    card.appendChild(keyHint);

    // Actions
    const actions = createEl('div', { style: { display: 'flex', gap: 'var(--s-3)', marginTop: 'var(--s-3)' } });
    const testKeyBtn = createEl('button', { type: 'button', class: 'btn btn--secondary' }, []);
    const syncBtn = createEl('button', { type: 'button', class: 'btn btn--accent' }, []);

    function renderButtons() {
      testKeyBtn.innerHTML = `${icons['key']} Test Connection`;
      syncBtn.innerHTML = `${icons['download']} Sync`;
      testKeyBtn.disabled = state.mutating || !state.settingsLoaded;
      syncBtn.disabled = state.mutating || !state.settingsLoaded || !state.keyConfigured;
    }
    testKeyBtn.addEventListener('click', async () => {
      if (state.mutating || !state.settingsLoaded) return;
      const pageEpoch = state.epoch;
      state.mutating = true;
      state.mutationEpoch++;
      renderBothPanes();
      try {
        const res = await Api.post('/admin/proxies/webshare/test');
        if (pageEpoch !== state.epoch) return;
        state.keyTestResult = res;
        if (res?.success) toast(res.message || 'API key valid', { type: 'success' });
        else toast(res?.message || 'Test failed', { type: 'error' });
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        state.keyTestResult = { success: false, message: e.message || String(e) };
        toast('Failed to test connection: ' + (e.message || e), { type: 'error' });
      } finally {
        state.mutating = false;
        if (pageEpoch === state.epoch) {
          renderBothPanes();
          renderKeyTestResult();
          pulihkanSettingsBilaPerlu();
        }
      }
    });

    syncBtn.addEventListener('click', async () => {
      if (state.mutating || !state.settingsLoaded) return;
      const pageEpoch = state.epoch;
      state.mutating = true;
      state.mutationEpoch++;
      renderBothPanes();
      try {
        const res = await Api.post('/admin/proxies/webshare/sync');
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'sync rejected');
        toast(res?.message || 'Webshare proxies synced', { type: 'success' });
        // Reload ini bagian dari mutasi Sync sendiri; loadProxySettings
        // hanya mengabaikannya bila ada edit/mutasi baru sejak mulai.
        await loadProxySettings();
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Failed to sync: ' + (e.message || e), { type: 'error' });
      } finally {
        state.mutating = false;
        if (pageEpoch === state.epoch) renderBothPanes();
      }
    });

    actions.append(testKeyBtn, syncBtn);
    card.appendChild(actions);

    // Key test result banner
    const keyResultBox = createEl('div', { class: 'admin-proxies__result', style: { display: 'none' } });
    const keyResultIcon = createEl('span', { style: { display: 'inline-flex', flexShrink: 0 } });
    const keyResultMsg = createEl('span', {});
    keyResultBox.append(keyResultIcon, keyResultMsg);
    card.appendChild(keyResultBox);

    function renderKeyTestResult() {
      if (!state.keyTestResult) {
        keyResultBox.style.display = 'none';
        return;
      }
      const ok = state.keyTestResult.success === true;
      keyResultBox.style.display = '';
      keyResultBox.className = 'admin-proxies__result ' + (ok ? 'admin-proxies__result--ok' : 'admin-proxies__result--err');
      keyResultIcon.innerHTML = ok ? icons['check'] : icons['alert-circle'];
      keyResultMsg.textContent = state.keyTestResult.message || (ok ? 'API key valid' : 'API key invalid');
    }

    function renderWebshare() {
      renderStatus();
      maskBox.style.display = state.keyConfigured && state.keyMasked ? '' : 'none';
      maskText.textContent = state.keyMasked || '';
      keyInput.placeholder = state.keyConfigured ? 'Type a new key to replace it' : 'Paste Webshare API key (ws_xxxx)';
      keyHint.textContent = state.keyConfigured
        ? 'Key is stored in the backend. Type a new key, then press Save in the Proxy tab to replace it, or sync directly.'
        : 'Save the API key first before syncing (Proxy tab → Save).';
      renderButtons();
      renderKeyTestResult();
    }

    card._render = renderWebshare;
    card._keyInput = keyInput;
    return card;
  }

  // ═══ TAB: PROXY ═══════════════════════════════════════
  function buildProxyPane(webshareCard) {
    const card = createEl('div', { class: 'card admin-proxies__card' });

    const textarea = createEl('textarea', {
      class: 'field__textarea',
      rows: 10,
      spellcheck: 'false',
      style: { fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' },
    });
    textarea.value = state.proxies;
    textarea.addEventListener('input', () => {
      recomputeDirty();
    });
    card.appendChild(textarea);
    card.appendChild(createEl('p', { class: 'field__hint' }, ['One proxy per line: IP:PORT or IP:PORT:USERNAME:PASSWORD']));

    // Actions
    const actions = createEl('div', { style: { display: 'flex', gap: 'var(--s-3)', marginTop: 'var(--s-3)' } });
    const saveBtn = createEl('button', { type: 'button', class: 'btn btn--primary' }, []);
    const testBtn = createEl('button', { type: 'button', class: 'btn btn--secondary' }, []);

    function renderButtons() {
      saveBtn.innerHTML = `${icons['check']} Save`;
      testBtn.innerHTML = `${icons['refresh']} Test All`;
      // Save/Test mati sampai settings termuat: body PUT selalu membawa
      // isi textarea, jadi Save dari form yang belum termuat (GET awal
      // gagal/masih jalan) akan mengosongkan daftar proxy di server.
      saveBtn.disabled = state.mutating || !state.settingsLoaded;
      testBtn.disabled = state.mutating || !state.settingsLoaded;
      progress.style.display = state.saving ? '' : 'none';
      if (state.saving) {
        saveBtn.innerHTML = '<span class="admin-proxies__spin"></span> Saving...';
        testBtn.innerHTML = '<span class="admin-proxies__spin"></span> Testing...';
      }
    }

    saveBtn.addEventListener('click', async () => {
      if (state.mutating || state.saving) return;
      if (!state.settingsLoaded) {
        toast('Settings have not loaded successfully — reload before saving so existing proxies are not overwritten', { type: 'error' });
        return;
      }
      const proxies = textarea.value.trim();
      // Validasi format per baris sebelum request: HOST:PORT[:USER:PASS]
      // (sebelum flag mutasi/epoch naik, agar baris invalid tidak
      // membatalkan GET settings yang jalan atau mengunci tombol).
      for (const line of proxies.split('\n').map(s => s.trim()).filter(Boolean)) {
        const parts = line.split(':');
        const port = Number(parts[1]);
        if ((parts.length !== 2 && parts.length !== 4) || !parts[0] || /\s/.test(parts[0])
            || !Number.isInteger(port) || port < 1 || port > 65535
            || (parts.length === 4 && (!parts[2] || !parts[3]))) {
          toast(`Invalid proxy line: ${line} (expected IP:PORT or IP:PORT:USERNAME:PASSWORD)`, { type: 'error' });
          return;
        }
      }
      const pageEpoch = state.epoch;
      state.mutating = true;
      state.mutationEpoch++;
      state.settingsEpoch++; // GET settings yang jalan snapshot pra-save
      state.saving = true;
      renderBothPanes();
      try {
        // Input key tinggal di card Webshare, bukan card Proxy ini; akses
        // opsional agar Save tetap jalan (dan gagalnya tampil) untuk semua card.
        let webshareKey = webshareCard?._keyInput?.value?.trim() || '';
        if (webshareKey.startsWith('••')) webshareKey = '';
        const res = await Api.put('/admin/proxies', {
          proxies,
          webshare_api_key: webshareKey || null,
        });
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        state.keyConfigured = !!res?.webshare_key_configured;
        state.proxies = proxies;
        state.settingsLoaded = true;
        state.settingsError = '';
        // Edit key yang masuk selama PUT belum tersimpan; hanya kosongkan
        // bila isinya masih persis key yang baru saja dikirim.
        const ki = webshareCard?._keyInput;
        if (ki && ki.value.trim() === webshareKey) ki.value = '';
        recomputeDirty(); // edit yang masuk selama PUT tetap dirty
        toast(res?.proxy_count == null ? 'Proxies saved' : `${res.proxy_count} proxies saved`, { type: 'success' });
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Failed to save: ' + (e.message || e), { type: 'error' });
      } finally {
        state.saving = false;
        state.mutating = false;
        // Render kedua pane SETELAH flag turun agar Sync/Test Webshare
        // langsung hidup lagi (termasuk alur Save key lalu Sync).
        if (pageEpoch === state.epoch) {
          renderBothPanes();
          pulihkanSettingsBilaPerlu();
        }
      }
    });

    testBtn.addEventListener('click', async () => {
      if (state.mutating || state.saving || !state.settingsLoaded) return;
      const pageEpoch = state.epoch;
      state.mutating = true;
      state.mutationEpoch++;
      state.saving = true;
      renderBothPanes();
      try {
        const res = await Api.post('/admin/proxies/test');
        if (pageEpoch !== state.epoch) return;
        if (!res || res.success === false) throw new Error(res?.message || 'test rejected');
        state.testResult = res;
        renderTestResults();
        await state.loadLogs?.();
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Failed to test proxies: ' + (e.message || e), { type: 'error' });
      } finally {
        state.saving = false;
        state.mutating = false;
        if (pageEpoch === state.epoch) {
          renderBothPanes();
          pulihkanSettingsBilaPerlu();
        }
      }
    });

    actions.append(saveBtn, testBtn);
    card.appendChild(actions);

    // Progress bar saat saving (paritas Flutter LinearProgressIndicator)
    const progress = createEl('div', { class: 'progress', style: { marginTop: 'var(--s-3)', display: 'none' } });
    const progressBar = createEl('div', { class: 'progress__bar', style: { width: '100%' } });
    progress.appendChild(progressBar);
    card.appendChild(progress);

    // Results section
    const resultWrap = createEl('div', { style: { display: 'none' } });
    card.appendChild(resultWrap);

    function renderTestResults() {
      const r = state.testResult;
      if (!r) { resultWrap.style.display = 'none'; return; }
      resultWrap.innerHTML = '';
      resultWrap.style.display = '';

      const total = r.total ?? (r.results || []).length;
      const working = r.working ?? (r.results || []).filter(x => x.working === true).length;
      const failed = Math.max(0, total - working);

      // Summary section label
      resultWrap.appendChild(createEl('div', { class: 'admin-proxies__section' }, ['TEST RESULTS']));

      // Summary chips row
      const chips = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', marginTop: 'var(--s-2)' } });
      chips.append(
        resultChip(`${total} Total`, 'info'),
        resultChip(`${working} Active`, 'success'),
        resultChip(`${failed} Failed`, 'danger'),
      );
      resultWrap.appendChild(chips);

      // Detail per proxy
      (r.results || []).forEach(item => {
        const ok = item.working === true;
        const row = createEl('div', {
          class: 'admin-proxies__testerow',
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--s-3)' },
        });
        row.innerHTML = `
          <span style="display:inline-flex;flex-shrink:0;color:${ok ? 'var(--c-success)' : 'var(--c-danger)'};">${ok ? icons['check'] : icons['alert-circle']}</span>
          <span class="admin-proxies__proxy">${escapeHtml(item.proxy)}</span>
          <span class="admin-proxies__latency" style="color:${ok ? 'var(--c-success)' : 'var(--c-danger)'};">${escapeHtml(ok ? (item.latency_ms != null ? formatLatency(item.latency_ms) : 'Active') : 'Failed')}</span>
        `;
        resultWrap.appendChild(row);
      });
    }

    card._render = renderButtons;
    card._renderResults = renderTestResults;
    return card;
  }

  function resultChip(label, tone) {
    const el = createEl('div', { class: `admin-proxies__chip admin-proxies__chip--${tone}` }, [label]);
    return el;
  }

  // ═══ TAB: LOG ═════════════════════════════════════════
  function buildLogPane() {
    const wrap = createEl('div', {}, []);

    const header = createEl('div', { class: 'admin-proxies__logheader' });
    const fileEl = createEl('span', { class: 'admin-proxies__logfile' }, ['No logs yet']);
    const countEl = createEl('span', { class: 'admin-proxies__logcount' }, ['0 lines']);
    const spinner = createEl('span', { class: 'admin-proxies__spin', style: { display: 'none' } });
    const refreshBtn = createEl('button', { class: 'btn btn--ghost btn--sm', title: 'Reload log', type: 'button' }, []);
    refreshBtn.innerHTML = icons['refresh'];
    refreshBtn.addEventListener('click', loadLogs);
    const headerRight = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', alignItems: 'center', flexShrink: 0 } });
    headerRight.append(spinner, countEl, refreshBtn);
    header.append(fileEl, headerRight);
    wrap.appendChild(header);

    const logBody = createEl('div', { class: 'admin-proxies__log' });
    wrap.appendChild(logBody);

    function renderIsiLog() {
      fileEl.textContent = state.logFile ? `${state.logFile} (${state.logLines.length} lines)` : 'No logs yet';
      countEl.textContent = `${state.logLines.length} lines`;
      spinner.style.display = state.logsLoading ? '' : 'none';
      refreshBtn.disabled = state.logsLoading;

      logBody.innerHTML = '';
      if (!state.logLines.length) {
        logBody.appendChild(createEl('div', { class: 'admin-proxies__log-empty', style: state.logsError ? { color: 'var(--c-danger)' } : {} },
          [state.logsError ? `Failed to load logs: ${state.logsError}. Press refresh to retry.` : 'No proxy test logs yet.\nRun "Test All" to see results.']));
        return;
      }
      state.logLines.forEach(line => {
        const isOk = line.includes('] OK ');
        const isFail = line.includes('] FAIL ');
        logBody.appendChild(createEl('div', {
          class: 'admin-proxies__log-line ' +
            (isOk ? 'admin-proxies__log-line--ok' : isFail ? 'admin-proxies__log-line--err' : 'admin-proxies__log-line--meta'),
        }, [line]));
      });
      logBody.scrollTop = logBody.scrollHeight;
    }

    async function loadLogs() {
      if (state.logsLoading) return;
      const epoch = ++state.logsEpoch;
      const pageEpoch = state.epoch;
      const stale = () => epoch !== state.logsEpoch || pageEpoch !== state.epoch;
      state.logsLoading = true;
      state.logsError = '';
      renderIsiLog();
      try {
        const res = await Api.get('/admin/proxies/logs', { lines: 120 });
        if (stale()) return;
        if (!res || !Array.isArray(res.lines)) throw new Error('unexpected response');
        state.logLines = res.lines;
        state.logFile = res.current_file || '';
      } catch (e) {
        if (stale()) return;
        state.logLines = [];
        state.logFile = '';
        state.logsError = e.message || String(e);
      } finally {
        if (!stale()) {
          state.logsLoading = false;
          renderIsiLog();
        }
      }
    }

    state.loadLogs = loadLogs;
    return wrap;
  }

  // ═══ BUILD ═════════════════════════════════════════════
  webshareCard = buildWebsharePane();
  proxyCard = buildProxyPane(webshareCard);
  const logPane = buildLogPane();
  paneWeb.appendChild(webshareCard);
  paneProxy.appendChild(proxyCard);
  paneLog.appendChild(logPane);

  async function loadProxySettings() {
    const epoch = ++state.settingsEpoch;
    const pageEpoch = state.epoch;
    const mutationEpoch = state.mutationEpoch;
    // Hanya load yang lebih baru / cleanup / Save (settingsEpoch naik)
    // yang membatalkan hasil ini. Edit atau Test selama GET awal tidak
    // lagi membuang settings permanen: hasil diterapkan selektif di
    // bawah, menjaga field yang sedang diedit.
    const stale = () => epoch !== state.settingsEpoch || pageEpoch !== state.epoch;
    state.settingsLoadingEpoch = epoch;
    state.settingsError = '';
    container.classList.add('admin-proxies--loading');
    if (pageEpoch === state.epoch) {
      renderSettingsBanner();
      renderBothPanes();
    }
    try {
      const res = await Api.get('/admin/proxies');
      if (stale()) return;
      if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
      recomputeDirty();
      state.proxies = res.proxies || '';
      state.keyConfigured = !!res.webshare_key_configured;
      state.keyMasked = res.webshare_key_masked || '';
      state.settingsLoaded = true;
      state.settingsError = '';
      // Test yang jalan selama GET hasilnya lebih baru dari snapshot ini.
      if (mutationEpoch === state.mutationEpoch) {
        state.testResult = null;
        state.keyTestResult = null;
      }
      // Textarea hanya diisi ulang bila tidak sedang diedit; edit yang
      // belum disimpan tetap tampil dan terhitung dirty terhadap
      // baseline server yang baru.
      if (!state.textareaDirty) {
        proxyCard.querySelector('textarea').value = state.proxies;
      }
    } catch (e) {
      if (stale()) return;
      // Kegagalan load tidak boleh diam: tanpa ini halaman tampak setup
      // baru dan Save berikutnya mengosongkan daftar server. Banner +
      // Retry memberi jalan pulih tanpa keluar-masuk halaman, termasuk
      // bila mutasi selesai sebelum GET ini gagal.
      // Reload gagal tidak mencabut settingsLoaded: data lama tetap sah
      // untuk Save; error-state hanya untuk load awal yang belum pernah
      // berhasil (banner + Retry + Save terkunci).
      state.settingsError = state.settingsLoaded ? '' : (e.message || String(e));
      toast((state.settingsLoaded ? 'Failed to reload proxy settings: ' : 'Failed to load proxy settings: ')
        + (e.message || e), { type: 'error' });
    } finally {
      // Kelas loading milik load terakhir yang mulai; load yang
      // dibatalkan Save tetap melepasnya, load lama tidak melepas
      // milik load yang lebih baru.
      if (state.settingsLoadingEpoch === epoch) {
        state.settingsLoadingEpoch = 0;
        if (pageEpoch === state.epoch) container.classList.remove('admin-proxies--loading');
      }
    }
    if (stale()) return;
    renderSettingsBanner();
    webshareCard._render();
    recomputeDirty();
    proxyCard._render();
    proxyCard._renderResults();
  }

  // Settings awal bisa terbuang bila Save membatalkan GET-nya atau GET
  // gagal sebelum mutasi pertama selesai; muat ulang sekali di sini
  // agar masked key/status tidak kosong sampai keluar-masuk halaman.
  // Load yang masih sah dan jalan dibiarkan menerapkan hasilnya sendiri.
  function pulihkanSettingsBilaPerlu() {
    const loadSahJalan = state.settingsLoadingEpoch
      && state.settingsLoadingEpoch === state.settingsEpoch;
    if (!state.settingsLoaded && !loadSahJalan) loadProxySettings();
  }

  container._cleanup = () => {
    state.epoch++;
    state.settingsEpoch++;
    state.logsEpoch++;
    state.saving = false;
    state.mutating = false;
    state.logsLoading = false;
  };

  // Init: render dulu agar tombol langsung disabled selama settings
  // belum termuat, bukan menunggu GET pertama selesai.
  renderSettingsBanner();
  renderBothPanes();
  loadProxySettings();

  return container;
}