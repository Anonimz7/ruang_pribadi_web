/* pages/admin/dashboard.js — Server Dashboard (Flutter parity: Dashboard + Logs tabs) */
import { createEl } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api from '../../../core/api.js';
import { connectWebSocket } from '../../../core/ws.js';
import { toast } from '../../../ui/toast.js';

const LOG_TYPES = ['scraping', 'bot', 'proxy', 'server'];

export function render() {
  const state = {
    stats: null,
    systemStatus: null,
    scraperRunning: false,
    ws: null,
    tab: 'dashboard',           // 'dashboard' | 'logs'
    logType: 'scraping',
    logLines: [],
    logFile: '',
    logsLoading: false,
    loadError: '',
    logsError: '',
    statsLoaded: false,
    statusLoaded: false,
    epoch: 0,
    logsEpoch: 0,
    statsEpoch: 0,
    statusEpoch: 0,
    // Epoch bersama penulis scraperRunning (WS, Run, REST): snapshot REST
    // yang mulai sebelum event WS tidak boleh menimpa status WS itu.
    scraperEpoch: 0,
  };

  const container = createEl('div', { class: 'admin-dashboard' }, []);

  container.appendChild(createEl('h1', {}, ['Server Dashboard']));
  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['System overview and real-time metrics.']));

  // Tabs: Dashboard | Logs
  const tabs = createEl('div', { class: 'tabs' });
  const tabDashboard = createEl('button', { class: 'tabs__item tabs__item--active', type: 'button' }, ['Dashboard']);
  const tabLogs = createEl('button', { class: 'tabs__item', type: 'button' }, ['Logs']);
  tabs.append(tabDashboard, tabLogs);
  container.appendChild(tabs);

  // ── Panes ──
  const dashboardPane = createEl('div', { class: 'admin-dashboard__pane' });
  const logsPane = createEl('div', { class: 'admin-dashboard__pane', style: { display: 'none' } });
  container.append(dashboardPane, logsPane);
  logsPane.appendChild(buildLogsPane());

  tabDashboard.addEventListener('click', () => switchTab('dashboard'));
  tabLogs.addEventListener('click', () => switchTab('logs'));

  function switchTab(tab) {
    state.tab = tab;
    tabDashboard.classList.toggle('tabs__item--active', tab === 'dashboard');
    tabLogs.classList.toggle('tabs__item--active', tab === 'logs');
    dashboardPane.style.display = tab === 'dashboard' ? '' : 'none';
    logsPane.style.display = tab === 'logs' ? '' : 'none';
    if (tab === 'logs' && !state.logFile && !state.logsLoading) state.loadLogs?.();
  }

  // ═══ LOGS PANE ═══════════════════════════════════════════
  function buildLogsPane() {
    const wrap = createEl('div', {}, []);

    // Sub tabs: jenis log
    const logTabs = createEl('div', { class: 'admin-dashboard__logtabs' });
    LOG_TYPES.forEach(type => {
      const chip = createEl('button', {
        type: 'button',
        class: 'admin-dashboard__logtab' + (type === state.logType ? ' admin-dashboard__logtab--active' : ''),
      }, [type.charAt(0).toUpperCase() + type.slice(1)]);
      chip.addEventListener('click', () => {
        state.logType = type;
        logTabs.querySelectorAll('.admin-dashboard__logtab').forEach(c => c.classList.remove('admin-dashboard__logtab--active'));
        chip.classList.add('admin-dashboard__logtab--active');
        loadLogs();
      });
      logTabs.appendChild(chip);
    });
    wrap.appendChild(logTabs);

    // Header: file + baris + refresh
    const header = createEl('div', { class: 'admin-dashboard__logheader' });
    header.innerHTML = `<span class="admin-dashboard__logfile" title="${state.logFile}"></span>`;
    const fileEl = header.querySelector('.admin-dashboard__logfile');
    const countEl = createEl('span', { class: 'admin-dashboard__logcount' }, ['0 lines']);

    const refreshBtn = createEl('button', { class: 'btn btn--ghost btn--sm', title: 'Reload logs', type: 'button' }, []);
    refreshBtn.innerHTML = icons['refresh'];
    refreshBtn.addEventListener('click', loadLogs);

    const headerRight = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', alignItems: 'center', flexShrink: 0 } });
    const spinner = createEl('span', { class: 'admin-dashboard__spin', style: { display: 'none' } });
    headerRight.append(spinner, countEl, refreshBtn);
    header.append(fileEl, headerRight);
    wrap.appendChild(header);

    // Content
    const logBody = createEl('div', { class: 'admin-dashboard__log' });
    wrap.appendChild(logBody);

    function renderLogContent() {
      fileEl.textContent = state.logFile ? `${state.logFile} (${state.logType})` : 'No logs yet';
      countEl.textContent = `${state.logLines.length} lines`;
      spinner.style.display = state.logsLoading ? '' : 'none';
      refreshBtn.disabled = state.logsLoading;

      logBody.innerHTML = '';
      if (!state.logLines.length) {
        const empty = createEl('div', { class: 'admin-dashboard__log-empty' }, []);
        empty.innerHTML = `<div style="width:40px;height:40px;margin:0 auto var(--s-2);color:var(--c-text-3);">${icons['file-text']}</div>`;
        empty.appendChild(createEl('p', { style: { color: state.logsError ? 'var(--c-danger)' : 'var(--c-text-3)', fontSize: 'var(--text-sm)' } },
          [state.logsError ? `Failed to load logs: ${state.logsError}. Press refresh to retry.` : 'No logs yet. Press refresh to load.']));
        logBody.appendChild(empty);
        return;
      }
      state.logLines.forEach(line => {
        logBody.appendChild(createEl('div', { class: 'admin-dashboard__log-line ' + logLineClass(line) }, [line]));
      });
      logBody.scrollTop = logBody.scrollHeight;
    }

    let logsLoadingType = null;
    async function loadLogs() {
      // Anti dobel-load untuk tipe yang sama; ganti tipe tetap jalan dan
      // membatalkan load lama lewat epoch (bukan terblokir guard loading).
      if (state.logsLoading && logsLoadingType === state.logType) return;
      const epoch = ++state.logsEpoch;
      const pageEpoch = state.epoch;
      const logType = state.logType;
      const stale = () => epoch !== state.logsEpoch || pageEpoch !== state.epoch
        || logType !== state.logType;
      logsLoadingType = logType;
      state.logsLoading = true;
      state.logsError = '';
      renderLogContent();
      try {
        const res = await Api.get(`/admin/logs/${logType}`, { lines: 120 });
        if (stale()) return;
        if (!res || !Array.isArray(res.lines)) throw new Error('unexpected response');
        state.logLines = res.lines;
        state.logFile = res.file || '';
      } catch (e) {
        if (stale()) return;
        state.logLines = [];
        state.logFile = '';
        state.logsError = e.message || String(e);
      } finally {
        // Load basi tidak boleh mematikan spinner/render milik load pemenang.
        if (!stale()) {
          state.logsLoading = false;
          logsLoadingType = null;
          renderLogContent();
        }
      }
    }

    state.loadLogs = loadLogs;
    return wrap;
  }

  function logLineClass(line) {
    if (line.includes('] OK ') || line.includes('OK')) return 'admin-dashboard__log-line--ok';
    if (line.includes('] FAIL ') || line.includes('FAIL') || line.includes('ERROR') || line.includes('error')) return 'admin-dashboard__log-line--err';
    if (line.includes('WARN') || line.includes('warn')) return 'admin-dashboard__log-line--warn';
    if (line.startsWith('[') || line.includes('─')) return 'admin-dashboard__log-line--meta';
    return 'admin-dashboard__log-line--ok';
  }

  // ═══ DASHBOARD PANE ══════════════════════════════════════
  renderDashboard();

  function renderDashboard() {
    dashboardPane.innerHTML = '';
    const st = state.systemStatus;
    const s = state.stats || {};
    const server = s.server || {};
    const dbNews = (s.database || {}).news || {};
    const dbIdx = (s.database || {}).idx || {};

    if (state.loadError && (!state.statsLoaded || !state.statusLoaded)) {
      const box = createEl('div', { class: 'card', style: { padding: 'var(--s-6)', textAlign: 'center' } });
      box.appendChild(createEl('p', { style: { color: 'var(--c-danger)', fontSize: 'var(--text-sm)' } },
        [`Failed to load dashboard: ${state.loadError}`]));
      const retry = createEl('button', { type: 'button', class: 'btn btn--secondary btn--sm' }, ['Retry']);
      retry.addEventListener('click', () => { state.loadError = ''; loadStats(); loadSystemStatus(); renderDashboard(); });
      box.appendChild(retry);
      dashboardPane.appendChild(box);
      return;
    }
    if (!state.stats || !st) {
      // Skeleton
      dashboardPane.appendChild(createEl('div', { class: 'skeleton', style: { height: '64px', borderRadius: 'var(--radius-lg)' } }));
      for (let i = 0; i < 6; i++) {
        dashboardPane.appendChild(createEl('div', {
          class: 'skeleton admin-dashboard__tile',
          style: { minHeight: '88px' },
        }));
      }
      return;
    }

    const maintenance = st.status === 'maintenance';
    const regEnabled = !!st.registration_enabled;

    // ── Scraper banner ──
    dashboardPane.appendChild(buildScraperBanner());

    // ── SISTEM ──
    dashboardPane.appendChild(sectionLabel('SYSTEM'));
    const sysGrid = createEl('div', { class: 'grid grid--3', style: { marginBottom: 'var(--s-3)' } });
    sysGrid.append(
      kpiTileHtml('Status', maintenance ? 'MAINTENANCE' : 'ACTIVE', maintenance ? 'danger' : 'success'),
      kpiTileHtml('Registration', regEnabled ? 'ON' : 'OFF', regEnabled ? 'success' : 'warn'),
      kpiTileHtml('DB Size', st.db_size_mb == null ? '—' : `${st.db_size_mb} MB`, 'info'),
    );
    dashboardPane.appendChild(sysGrid);

    // ── Toggle buttons ──
    const toggles = createEl('div', { class: 'grid grid--2', style: { marginBottom: 'var(--s-6)' } });
    const mtnBtn = createEl('button', {
      type: 'button',
      class: 'btn ' + (maintenance ? 'btn--accent' : 'btn--danger'),
    }, [maintenance ? 'Disable Maintenance' : 'Enable Maintenance']);
    mtnBtn.addEventListener('click', () => toggleMaintenance(mtnBtn));
    const regBtn = createEl('button', {
      type: 'button',
      class: 'btn ' + (regEnabled ? 'btn--warn' : 'btn--accent'),
    }, [regEnabled ? 'Disable Registration' : 'Enable Registration']);
    regBtn.addEventListener('click', () => toggleRegistration(regBtn));
    toggles.append(mtnBtn, regBtn);
    dashboardPane.appendChild(toggles);

    // ── SERVER ──
    dashboardPane.appendChild(sectionLabel('SERVER'));
    const serverGrid = createEl('div', { class: 'grid grid--3', style: { marginBottom: 'var(--s-6)' } });
    serverGrid.append(
      kpiTileHtml('CPU', server.cpu_percent == null ? '—' : `${server.cpu_percent}%`, 'info'),
      kpiTileHtml('RAM', `${server.ram_used_gb ?? '—'} / ${server.ram_total_gb ?? '—'} GB`, 'primary'),
      kpiTileHtml('Disk', `${server.disk_used_gb ?? '—'} / ${server.disk_total_gb ?? '—'} GB`, 'warn'),
    );
    dashboardPane.appendChild(serverGrid);

    // ── DATABASE ──
    dashboardPane.appendChild(sectionLabel('DATABASE'));
    const dbGrid = createEl('div', { class: 'grid grid--3', style: { marginBottom: 'var(--s-6)' } });
    dbGrid.append(
      kpiTileHtml('News', dbNews.article_count ?? '—', 'primary'),
      kpiTileHtml('Stocks', dbIdx.stock_count ?? '—', 'success'),
      kpiTileHtml('Trade Days', dbIdx.trade_days ?? '—', 'warn'),
    );
    dashboardPane.appendChild(dbGrid);

    // ── SCRAPER ──
    dashboardPane.appendChild(sectionLabel('SCRAPER'));
    const runBtn = createEl('button', {
      type: 'button',
      class: 'btn btn--accent admin-dashboard__run',
    }, []);
    const renderRunBtn = () => {
      runBtn.disabled = state.scraperRunning;
      runBtn.innerHTML = '';
      if (state.scraperRunning) {
        const spin = createEl('span', { class: 'admin-dashboard__spin' });
        runBtn.appendChild(spin);
        runBtn.appendChild(createEl('span', {}, ['Running...']));
      } else {
        const icon = createEl('span', { style: { display: 'inline-flex' } });
        icon.innerHTML = icons['play'];
        runBtn.appendChild(icon);
        runBtn.appendChild(createEl('span', {}, ['Run Scraper']));
      }
    };
    renderRunBtn();
    runBtn.addEventListener('click', async () => {
      if (runBtn.disabled || state.scraperRunning) return;
      if (!window.confirm('Run the scraper now?')) return;
      runBtn.disabled = true;
      const pageEpoch = state.epoch;
      const scraperEpoch = state.scraperEpoch;
      try {
        const res = await Api.post('/admin/scraper/run');
        if (pageEpoch !== state.epoch) return;
        if (res?.success) {
          // Event WS selama POST lebih baru daripada respons ini.
          if (scraperEpoch === state.scraperEpoch) {
            state.scraperEpoch++;
            state.scraperRunning = true;
          }
          renderRunBtn();
          toast('Scraper started', { type: 'success' });
          renderDashboard();
        } else {
          toast(res?.message || 'Scraper was not started', { type: 'error' });
          runBtn.disabled = false;
        }
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Error: ' + (e.message || e), { type: 'error' });
        runBtn.disabled = false;
      }
    });
    dashboardPane.appendChild(runBtn);
  }

  function sectionLabel(text) {
    return createEl('div', { class: 'admin-dashboard__section' }, [text]);
  }

  function kpiTileHtml(label, value, tone) {
    const el = createEl('div', { class: `admin-dashboard__tile admin-dashboard__tile--${tone}` });
    el.appendChild(createEl('div', { class: 'admin-dashboard__tile-label' }, [label]));
    el.appendChild(createEl('div', { class: 'admin-dashboard__tile-value' }, [String(value)]));
    return el;
  }

  function buildScraperBanner() {
    const banner = createEl('div', {
      class: 'admin-dashboard__banner ' + (state.scraperRunning ? 'admin-dashboard__banner--running' : 'admin-dashboard__banner--idle'),
    });

    const icon = createEl('span', { class: 'admin-dashboard__banner-icon' });
    icon.innerHTML = state.scraperRunning ? icons['refresh'] : icons['check'];

    const text = createEl('div', { class: 'admin-dashboard__banner-text' });
    text.appendChild(createEl('div', { class: 'admin-dashboard__banner-title' },
      [state.scraperRunning ? 'Scraper Running' : 'Scraper Idle']));
    text.appendChild(createEl('div', { class: 'admin-dashboard__banner-sub' },
      [state.scraperRunning ? 'Waiting to finish...' : 'Ready to run']));

    const lastScrape = state.systemStatus?.last_scrape_time;
    if (!state.scraperRunning && lastScrape) {
      const src = state.systemStatus?.last_scrape_source;
      text.appendChild(createEl('div', { class: 'admin-dashboard__banner-last' },
        [`Last: ${lastScrape}${src ? ` (${src})` : ''}`]));
    }

    banner.append(icon, text);
    if (state.scraperRunning) {
      banner.appendChild(createEl('span', { class: 'admin-dashboard__spin' }));
    }
    return banner;
  }

  // Audit A12: kirim desired-state eksplisit (idempoten) dan disable
  // tombol selama request, agar klik ganda tidak membalik dua kali.
  async function toggleMaintenance(btn) {
    const pageEpoch = state.epoch;
    const enabled = state.systemStatus?.status !== 'maintenance';
    if (btn?.disabled) return;
    if (!window.confirm(`${enabled ? 'Enable' : 'Disable'} maintenance mode?`)) return;
    if (btn) btn.disabled = true;
    try {
      const res = await Api.post('/admin/maintenance', { enabled });
      if (pageEpoch !== state.epoch) return;
      if (res?.success === false) throw new Error(res.message || 'request rejected');
      await loadSystemStatus();
    } catch (e) {
      if (pageEpoch !== state.epoch) return;
      toast('Error: ' + (e.message || e), { type: 'error' });
    } finally {
      if (btn && pageEpoch === state.epoch) btn.disabled = false;
    }
  }

  async function toggleRegistration(btn) {
    const pageEpoch = state.epoch;
    const enabled = !state.systemStatus?.registration_enabled;
    if (btn?.disabled) return;
    if (!window.confirm(`${enabled ? 'Enable' : 'Disable'} registration?`)) return;
    if (btn) btn.disabled = true;
    try {
      const res = await Api.post('/admin/registration', { enabled });
      if (pageEpoch !== state.epoch) return;
      if (res?.success === false) throw new Error(res.message || 'request rejected');
      await loadSystemStatus();
    } catch (e) {
      if (pageEpoch !== state.epoch) return;
      toast('Error: ' + (e.message || e), { type: 'error' });
    } finally {
      if (btn && pageEpoch === state.epoch) btn.disabled = false;
    }
  }

  // ═══ DATA ═══════════════════════════════════════════════════
  async function loadStats() {
    const epoch = ++state.statsEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.statsEpoch || pageEpoch !== state.epoch;
    try {
      const res = await Api.get('/admin/stats');
      if (stale()) return;
      if (!res) throw new Error('empty response (session may have expired)');
      state.stats = res;
      state.statsLoaded = true;
      if (state.statusLoaded) state.loadError = '';
    } catch (e) {
      if (stale()) return;
      state.stats = null;
      state.statsLoaded = false;
      state.loadError = e.message || String(e);
    }
    renderDashboard();
  }

  async function loadSystemStatus() {
    const epoch = ++state.statusEpoch;
    const pageEpoch = state.epoch;
    const scraperEpoch = state.scraperEpoch;
    const stale = () => epoch !== state.statusEpoch || pageEpoch !== state.epoch;
    try {
      const res = await Api.get('/admin/system-status');
      if (stale()) return;
      if (!res) throw new Error('empty response (session may have expired)');
      state.systemStatus = res;
      // Hanya field scraper yang kalah dari WS/Run yang lebih baru;
      // sisa status tetap diterapkan agar halaman tidak stuck skeleton.
      if (scraperEpoch === state.scraperEpoch) {
        state.scraperRunning = !!res.scraper_active;
      }
      state.statusLoaded = true;
      if (state.statsLoaded) state.loadError = '';
    } catch (e) {
      if (stale()) return;
      state.systemStatus = null;
      state.statusLoaded = false;
      state.loadError = e.message || String(e);
    }
    renderDashboard();
  }

  

  // Cleanup
  container._cleanup = () => {
    state.epoch++;
    state.logsEpoch++;
    state.statsEpoch++;
    state.statusEpoch++;
    state.scraperEpoch++;
    state.logsLoading = false;
    if (state.ws) {
      // Lepas handler dulu: pesan yang sudah antre tidak boleh toast/render.
      state.ws.onmessage = null;
      state.ws.onerror = null;
      state.ws.onclose = null;
      state.ws.close();
      state.ws = null;
    }
  };

  // Init
  loadStats();
  loadSystemStatus();
  const wsEpoch = state.epoch;
  connectWebSocket('/ws/scraper-status', {
    tag: 'AdminDashboard',
    onMessage: (data) => {
      if (wsEpoch !== state.epoch) return;
      if (data.type === 'scraper-status') {
        state.scraperEpoch++; // REST yang sedang jalan jadi basi untuk field ini
        state.scraperRunning = data.status === 'running';
        renderDashboard();
      } else if (data.type === 'scraper-complete') {
        state.scraperEpoch++;
        state.scraperRunning = false;
        loadStats();
        loadSystemStatus();
        toast('Scraping complete!', { type: 'success' });
      }
    },
  }).then((ws) => {
    if (wsEpoch !== state.epoch) { ws?.close(); return; }
    state.ws = ws;
  }).catch((e) => console.error(
    '[AdminDashboard] Failed to connect WebSocket:', e));

  return container;
}