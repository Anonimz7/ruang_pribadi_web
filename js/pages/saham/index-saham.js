/* pages/index-saham.js — Index Saham (custom indices) — VNPC: list → detail → manage */
import { createEl, escapeHtml } from '../../utils/dom.js';
import { icons } from '../../ui/icons.js';
import { store } from '../../core/state.js';
import { Auth } from '../../core/auth.js';
import Api from '../../core/api.js';
import { toast } from '../../ui/toast.js';
import { createModal } from '../../ui/modal.js';
import { DelistedBadge, StockSectorBadge } from '../../ui/stock-widgets.js';
import { loadApexCharts, buildBaseOptions, renderChart, destroyChart, normalizeDate, toTs } from '../../ui/chart.js';
import { pageInfo } from '../../ui/pagination.js';
import { navigate } from '../../core/router.js';

const MODES = {
  mcap: 'Market Cap',
  equal: 'Equal Weight',
  custom: 'Custom Weight',
};

// Responsive tweaks modal anggota: rapi di layar sempit tanpa mengubah desktop
(function injectIdxMemberStyles() {
  if (document.getElementById('idx-members-styles')) return;
  const st = document.createElement('style');
  st.id = 'idx-members-styles';
  st.textContent = `
    @media (max-width: 720px) {
      .idx-members-modal .m-toolbar .search { flex: 1 1 100% !important; min-width: 0 !important; }
      .idx-members-modal .m-toolbar .field { flex: 1 1 calc(50% - var(--s-2)) !important; width: auto !important; min-width: 0 !important; }
      .idx-members-modal .m-footer { flex-direction: column; align-items: stretch; }
      .idx-members-modal .m-footer > div { margin-left: 0 !important; }
      .idx-members-modal .m-footer .btn { flex: 1 1 100%; }
    }
  `;
  document.head.appendChild(st);
})();

function fmtLevel(v) {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return '-';
  return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function fmtPct(v) {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return '-';
  const n = Number(v);
  return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
}


export function render() {
  const isAdmin = Auth.isAdmin();
  // Mode detail penuh: '#/saham/index?id=3' merender hanya detail satu
  // indeks (halaman tersendiri), bukan panel di bawah daftar.
  const detailId = new URLSearchParams(store.routeQuery || '').get('id');
  const detailMode = !!detailId;

  const state = {
    indices: [],
    selected: null,      // selected detail payload { index, members, series, contributions }
    compareId: '',       // comparison index id ('' = none, 'asp'/'mwi' = proxy pasar ASP/MWI)
    chart: null,
    loading: true,
    loadError: '',
    searchDebounce: null,
    epoch: 0,        // naik saat cleanup; membatalkan semua async halaman
    listEpoch: 0,
    detailEpoch: 0,
    chartEpoch: 0,
  };
  const openModals = new Set();
  const modalCleanups = new Set();
  const trackModal = (modal) => {
    if (modal) openModals.add(modal);
    return modal;
  };

  const container = createEl('div', {
    class: 'stock-list-page',
    style: { maxWidth: '1100px', margin: '0 auto', padding: 'var(--s-4)' },
  });

  // Header daftar (mode detail: diganti bilah kembali)
  const listWrap = createEl('div', { id: 'index-list', style: { marginBottom: 'var(--s-5)' } });
  if (detailMode) {
    const backBar = createEl('div', { style: { marginBottom: 'var(--s-3)' } });
    const backBtn = createEl('button', { class: 'btn btn--secondary btn--sm' });
    backBtn.textContent = '← Index List';
    backBtn.addEventListener('click', () => navigate('/saham/index'));
    backBar.appendChild(backBtn);
    container.appendChild(backBar);
  } else {
    const header = createEl('div', {
      style: { display: 'flex', alignItems: 'center', gap: 'var(--s-3)', marginBottom: 'var(--s-4)', flexWrap: 'wrap' },
    });
    header.appendChild(createEl('h1', {}, ['Stock Indexes']));
    header.appendChild(createEl('p', {
      style: { color: 'var(--c-text-2)', flex: '1', minWidth: '200px' },
    }, ['Custom indexes built from the IDX stock list.']));
    if (isAdmin) {
      const createBtn = createEl('button', { class: 'btn btn--primary' });
      createBtn.innerHTML = `${icons['plus']} Create Index`;
      createBtn.addEventListener('click', () => openCreateModal());
      header.appendChild(createBtn);
    }
    container.appendChild(header);
    container.appendChild(listWrap);
  }

  // Detail (mode daftar: tidak pernah ditampilkan; mode detail: seluruh halaman)
  const detailWrap = createEl('div', { id: 'index-detail', style: { display: 'none' } });
  container.appendChild(detailWrap);

  // ---- Data loading ----

  async function loadIndices() {
    const epoch = ++state.listEpoch;
    const pageEpoch = state.epoch;
    state.loading = true;
    renderList();
    try {
      const res = await Api.get('/index-saham');
      if (epoch !== state.listEpoch || pageEpoch !== state.epoch) return false;
      if (!Array.isArray(res)) throw new Error('unexpected response (session may have expired)');
      state.indices = res;
      state.loadError = '';
    } catch (e) {
      if (epoch !== state.listEpoch || pageEpoch !== state.epoch) return false;
      state.indices = [];
      state.loadError = e.message || String(e);
      toast('Failed to load list: ' + state.loadError, { type: 'error' });
    } finally {
      if (epoch === state.listEpoch && pageEpoch === state.epoch) {
        state.loading = false;
        renderList();
      }
    }
    return true;
  }

  // ---- List rendering ----

  function renderList() {
    listWrap.innerHTML = '';

    if (state.loading) {
      for (let i = 0; i < 3; i++) {
        listWrap.appendChild(createEl('div', {
          class: 'skeleton', style: { height: '72px', borderRadius: '10px', marginBottom: 'var(--s-2)' },
        }));
      }
      return;
    }

    if (state.indices.length === 0) {
      listWrap.innerHTML = `
        <div class="empty-state" style="text-align:center;padding:var(--s-6);border:1px dashed var(--c-border);border-radius:var(--radius);">
          <div style="font-size:44px;margin-bottom:var(--s-3);opacity:0.3;display:inline-flex;">${icons['layers']}</div>
          <p style="color:${state.loadError ? 'var(--c-danger)' : 'var(--c-text-2)'};">${state.loadError ? 'Failed to load indexes: ' + escapeHtml(state.loadError) : isAdmin ? 'No indexes yet. Create your first index.' : 'No indexes yet.'}</p>
          ${state.loadError ? '<button class="btn btn--secondary" style="margin-top:var(--s-3);" id="empty-retry">Retry</button>' : isAdmin ? '<button class="btn btn--primary" style="margin-top:var(--s-3);" id="empty-create">' + icons['plus'] + ' Create Index</button>' : ''}
        </div>`;
      const btn = listWrap.querySelector('#empty-create');
      if (btn) btn.addEventListener('click', () => openCreateModal());
      listWrap.querySelector('#empty-retry')?.addEventListener('click', loadIndices);
      return;
    }

    const grid = createEl('div', {
      style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))', gap: 'var(--s-3)' },
    });

    state.indices.forEach((idx) => {
      const card = createEl('div', {
        class: 'card',
        style: { cursor: 'pointer', transition: 'border-color var(--dur-fast)' },
      });
      const chg = idx.last_change_pct;
      const chgColor = chg == null ? 'var(--c-text-3)' : (chg >= 0 ? 'var(--c-accent)' : 'var(--c-danger)');
      const tr = totalReturnPct(idx.last_level, idx.first_level != null ? idx.first_level : idx.base_value);
      const trColor = tr == null ? 'var(--c-text-3)' : (tr >= 0 ? 'var(--c-accent)' : 'var(--c-danger)');

      card.innerHTML = `
        <div style="display:flex;align-items:flex-start;gap:var(--s-3);">
          <span class="drawer__icon" style="color:var(--c-primary);flex-shrink:0;display:inline-flex;">${icons['layers']}</span>
          <div style="flex:1;min-width:0;">
            <div style="font-weight:600;font-size:var(--text-md);">${escapeHtml(idx.name)}</div>
            <div style="font-size:var(--text-xs);color:var(--c-text-3);text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(idx.code)} · ${escapeHtml(MODES[idx.weighting_mode] || idx.weighting_mode)}</div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="font-weight:700;font-size:var(--text-md);">${escapeHtml(fmtLevel(idx.last_level))}</div>
            <div style="font-size:var(--text-sm);font-weight:600;color:${chgColor};">${fmtPct(chg)} (daily)</div>
          </div>
        </div>
        <div style="display:flex;gap:var(--s-2);margin-top:var(--s-3);font-size:var(--text-xs);color:var(--c-text-3);flex-wrap:wrap;">
          <span style="font-weight:600;color:${trColor};">${tr == null ? '' : `${fmtPct(tr)} since start`}</span>
          <span>${escapeHtml(idx.member_count ?? '—')} constituents</span>
          ${idx.last_stale ? `<span style="color:var(--c-warn);">incomplete data</span>` : ''}
          ${idx.is_active ? '' : `<span style="color:var(--c-danger);">inactive</span>`}
        </div>
      `;
      card.addEventListener('mouseenter', () => card.style.borderColor = 'var(--c-border-hi)');
      card.addEventListener('mouseleave', () => card.style.borderColor = '');
      card.addEventListener('click', () => navigate(`/saham/index?id=${idx.id}`));
      grid.appendChild(card);
    });

    listWrap.appendChild(grid);
  }

  // Total return sejak Tanggal Dasar: (level_terbaru / nilai_dasar - 1) * 100
  function totalReturnPct(lastLevel, baseValue) {
    const base = Number(baseValue);
    if (lastLevel == null || !base || base <= 0) return null;
    return (lastLevel / base - 1) * 100;
  }

  // ---- Detail ----

  async function selectIndex(id) {
    const epoch = ++state.detailEpoch;
    const pageEpoch = state.epoch;
    try {
      // days=0 (default): seluruh periode dari Tanggal Dasar index
      const res = await Api.get(`/index-saham/${encodeURIComponent(id)}`);
      if (epoch !== state.detailEpoch || pageEpoch !== state.epoch) return;
      if (!res || !res.index) throw new Error('unexpected response (session may have expired)');
      state.selected = res;
    } catch (e) {
      if (epoch !== state.detailEpoch || pageEpoch !== state.epoch) return;
      state.selected = null;
      toast('Failed to load details: ' + (e.message || e), { type: 'error' });
      detailWrap.style.display = 'none';
      if (detailMode) navigate('/saham/index');
      return;
    }
    state.compareId = '';
    renderDetail();
    detailWrap.style.display = 'block';
    detailWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderDetail() {
    const d = state.selected;
    if (!d) return;
    const idx = d.index;
    const members = d.members || [];
    const series = d.series || [];
    const contribs = d.contributions || {};
    const breadth = contribs.breadth || {};

    detailWrap.innerHTML = '';
    detailWrap.appendChild(buildDetailHeader(
      idx,
      members,
      series.length ? totalReturnPct(series[series.length - 1].level, series[0].level) : null,
    ));
    detailWrap.appendChild(buildChartCard(idx, series));
    detailWrap.appendChild(buildMonteCarloStrip(idx));
    const two = createEl('div', {
      style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(340px,1fr))', gap: 'var(--s-3)', marginTop: 'var(--s-3)' },
    });
    two.appendChild(buildContributionsCard(contribs));
    two.appendChild(buildMembersCard(idx, members));
    detailWrap.appendChild(two);
  }

  function buildDetailHeader(idx, members, totalReturn) {
    const head = createEl('div', {
      class: 'card',
      style: { display: 'flex', alignItems: 'center', gap: 'var(--s-3)', flexWrap: 'wrap', marginBottom: 'var(--s-3)' },
    });
    const info = createEl('div', { style: { flex: '1', minWidth: '220px' } });
    info.appendChild(createEl('h2', { style: { fontSize: 'var(--text-lg)', fontWeight: 700 } }, [idx.name]));
    const sub = createEl('div', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)' } },
      [`${idx.code} · ${MODES[idx.weighting_mode] || idx.weighting_mode} · starting value ${fmtLevel(idx.base_value)} @ ${idx.base_date || '-'} · ${members.length} constituents`]);
    if (totalReturn != null) {
      const span = createEl('span', {
        style: { fontWeight: 600, color: totalReturn >= 0 ? 'var(--c-accent)' : 'var(--c-danger)' },
      }, [` ${fmtPct(totalReturn)} since start`]);
      sub.appendChild(span);
    }
    info.appendChild(sub);
    if (idx.description) {
      info.appendChild(createEl('p', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-3)', marginTop: 'var(--s-1)' } }, [idx.description]));
    }
    head.appendChild(info);

    if (isAdmin) {
      const actions = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', flexWrap: 'wrap' } });
      const editBtn = createEl('button', { class: 'btn btn--secondary btn--sm' });
      editBtn.innerHTML = `${icons['edit']} Edit`;
      editBtn.addEventListener('click', () => openEditModal(idx));
      const membersBtn = createEl('button', { class: 'btn btn--secondary btn--sm' });
      membersBtn.innerHTML = `${icons['list']} Constituents`;
      membersBtn.addEventListener('click', () => openMembersModal(idx));
      const rebuildBtn = createEl('button', { class: 'btn btn--secondary btn--sm' });
      rebuildBtn.innerHTML = `${icons['refresh']} Rebuild`;
      rebuildBtn.addEventListener('click', () => rebuildIndex(idx.id));
      const delBtn = createEl('button', { class: 'btn btn--danger btn--sm' });
      delBtn.innerHTML = `${icons['trash']} Delete`;
      delBtn.addEventListener('click', () => deleteIndex(idx));
      actions.append(editBtn, membersBtn, rebuildBtn, delBtn);
      head.appendChild(actions);
    }

    return head;
  }

  function buildMonteCarloStrip(idx) {
    // Pengantar ke menu Monte Carlo (penilai probabilistik). Komposisi
    // tetap diubah di sini; strip ini hanya menyerahkan indeks terpilih
    // lewat localStorage (pola yang sama seperti stocks_initial_ticker).
    const strip = createEl('div', {
      class: 'card',
      style: {
        display: 'flex', alignItems: 'center', gap: 'var(--s-3)', flexWrap: 'wrap',
        marginTop: 'var(--s-3)', borderLeft: '3px solid var(--c-primary)',
      },
    });
    const info = createEl('div', { style: { flex: '1', minWidth: '220px' } });
    info.appendChild(createEl('div', { style: { fontWeight: 600 } }, ['Appraise this basket with Monte Carlo']));
    info.appendChild(createEl('div', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)' } },
      ['Outcome spread, chance of ending positive, and drawdown risk (fall from peak) from this index level series.']));
    strip.appendChild(info);
    const btn = createEl('button', { class: 'btn btn--primary btn--sm' });
    btn.innerHTML = `${icons['dice']} Monte Carlo`;
    btn.addEventListener('click', () => {
      try { localStorage.setItem('mc_initial_index', String(idx.id)); } catch (e) { /* abaikan */ }
      navigate('/saham/monte-carlo');
    });
    strip.appendChild(btn);
    return strip;
  }

  function buildChartCard(idx, series) {
    const card = createEl('div', { class: 'card' });
    const headRow = createEl('div', {
      class: 'card__head',
      style: { display: 'flex', gap: 'var(--s-3)', alignItems: 'center', flexWrap: 'wrap' },
    });
    headRow.appendChild(createEl('h3', { class: 'card__title' }, ['Index Value']));

    const compareSel = createEl('select', { class: 'field__select', style: { width: 'auto' } });
    compareSel.appendChild(createEl('option', { value: '' }, ['No comparison']));
    compareSel.appendChild(createEl('option', { value: 'asp' }, ['Market (ASP)']));
    compareSel.appendChild(createEl('option', { value: 'mwi' }, ['Market (MWI)']));
    state.indices
      .filter((i) => String(i.id) !== String(idx.id))
      .forEach((i) => compareSel.appendChild(createEl('option', { value: String(i.id) }, [i.name])));
    compareSel.value = state.compareId;
    compareSel.addEventListener('change', async (e) => {
      state.compareId = e.target.value;
      await drawChart(idx, series);
    });
    headRow.appendChild(compareSel);
    card.appendChild(headRow);

    const chartBox = createEl('div', { id: 'index-chart', style: { width: '100%' } });
    card.appendChild(chartBox);

    // async redraw
    drawChart(idx, series);
    return card;
  }

  async function drawChart(idx, series) {
    const epoch = ++state.chartEpoch;
    const pageEpoch = state.epoch;
    const compareId = state.compareId;
    const isCurrent = () => epoch === state.chartEpoch
      && pageEpoch === state.epoch && compareId === state.compareId;
    const box = detailWrap.querySelector('#index-chart');
    if (!box) return;
    if (state.chart) { destroyChart(state.chart); state.chart = null; }

    // Jendela tanggal = periode seri utama (dari Tanggal Dasar index).
    // Pembanding difilter ke jendela yang sama agar grafik dan datanya sinkron.
    const d0 = series.length ? series[0].date : null;
    const d1 = series.length ? series[series.length - 1].date : null;
    const dalamJendelaTanggal = (p) => !d0 || (p.date >= d0 && p.date <= d1);
    const daysW = Math.max(series.length, 1);

    const normalisasiKeBasis100 = (pts, key = 'level') => {
      const valid = pts.filter((p) => p[key] != null);
      if (valid.length === 0) return [];
      const base = valid[0][key];
      return valid.map((p) => ({ x: toTs(p.date), y: base ? (p[key] / base) * 100 : 100 }));
    };

    const seriesArr = [{
      name: idx.name,
      type: 'line',
      data: normalisasiKeBasis100(series),
    }];
    const colors = ['#2563eb'];

    if (compareId === 'asp' || compareId === 'mwi') {
      const key = compareId; // 'asp' (rata-rata harga) | 'mwi' (kap. tertimbang, proxy IHSG)
      const label = compareId === 'asp' ? 'Market (ASP)' : 'Market (MWI)';
      try {
        const radar = await Api.get('/idx/market/radar', { days: daysW });
        if (!isCurrent()) return;
        const pts = (radar?.data || []).filter(dalamJendelaTanggal).map((p) => ({ date: p.date, close: p[key] }));
        seriesArr.push({ name: label, type: 'line', data: normalisasiKeBasis100(pts, 'close') });
        colors.push('#059669');
      } catch (e) {
        if (!isCurrent()) return;
        toast('Failed to load market data: ' + (e.message || e), { type: 'warn' });
      }
    } else if (compareId) {
      try {
        const other = await Api.get(`/index-saham/${compareId}`, { days: daysW });
        if (!isCurrent()) return;
        const pts = (other?.series || []).filter(dalamJendelaTanggal);
        seriesArr.push({ name: other?.index?.name || 'Other', type: 'line', data: normalisasiKeBasis100(pts, 'level') });
        colors.push('#d97706');
      } catch (e) {
        if (!isCurrent()) return;
        toast('Failed to load comparison: ' + (e.message || e), { type: 'warn' });
      }
    }

    await loadApexCharts();
    if (!isCurrent() || !box.isConnected) return;
    const opts = buildBaseOptions({ height: 280, type: 'line' });
    opts.colors = colors;
    opts.legend = { show: true, position: 'top', labels: { colors: 'var(--c-text-2)' } };
    opts.stroke.width = 2;
    opts.series = seriesArr;
    state.chart = renderChart(box, opts);
  }

  function buildContributionsCard(contribs) {
    const card = createEl('div', { class: 'card' });
    card.appendChild(createEl('h3', { class: 'card__title', style: { marginBottom: 'var(--s-3)' } }, ['Contributions Since Start']));

    // Transparansi: level kumulatif vs jumlah kontribusi harian (bunga-berbunga)
    const tr = contribs.total_return_pct;
    const sc = contribs.sum_contrib_pct;
    if (tr != null && sc != null) {
      const delta = Math.abs(tr - sc);
      const note = delta >= 0.01 ? `<span style="color:var(--c-text-3);"> (difference ${fmtPct(delta)} due to compounding)</span>` : '';
      const color = tr >= 0 ? 'var(--c-accent)' : 'var(--c-danger)';
      const line = createEl('div', {
        style: { fontSize: 'var(--text-sm)', marginBottom: 'var(--s-2)', color: 'var(--c-text-2)' },
      });
      line.innerHTML = `<span style="font-weight:600;color:${color};">Value ${fmtPct(tr)}</span> <span>· Σ contributions ${fmtPct(sc)}${note}</span>`;
      card.appendChild(line);
    }

    const b = contribs.breadth || {};
    const breadthRow = createEl('div', {
      style: { display: 'flex', gap: 'var(--s-3)', fontSize: 'var(--text-sm)', marginBottom: 'var(--s-3)', flexWrap: 'wrap' },
    });
    breadthRow.innerHTML = `
      <span style="color:var(--c-accent);font-weight:600;">▲ ${escapeHtml(b.advancers ?? '—')} up</span>
      <span style="color:var(--c-danger);font-weight:600;">▼ ${escapeHtml(b.decliners ?? '—')} down</span>
      <span style="color:var(--c-text-3);">${escapeHtml(b.unchanged ?? '—')} flat</span>
      <span style="color:var(--c-text-3);">· ${escapeHtml(contribs.days ?? '—')} days</span>
    `;
    card.appendChild(breadthRow);

    const tops = contribs.top_contributors || [];
    const bottoms = contribs.top_detractors || [];
    // Cek KEDUA daftar: top_contributors hanya berisi kontribusi positif/datar.
    // Bila semua anggota index turun, tops kosong tapi bottoms berisi data —
    // tidak boleh dianggap "belum ada data".
    if (tops.length === 0 && bottoms.length === 0) {
      card.appendChild(createEl('p', { style: { color: 'var(--c-text-3)', fontSize: 'var(--text-sm)' } },
        ['No contribution data yet.']));
      return card;
    }

    const table = createEl('table', { class: 'table' });
    table.innerHTML = `<thead><tr><th style="width:40px;">#</th><th>Ticker</th><th>Contribution</th><th>Avg Weight</th><th>Days</th></tr></thead>`;
    const tbody = createEl('tbody');
    [...tops, ...bottoms].forEach((c, i) => {
      const tr = createEl('tr', {});
      const color = c.contribution_pct >= 0 ? 'var(--c-accent)' : 'var(--c-danger)';
      tr.innerHTML = `
        <td style="color:var(--c-text-3);">${i + 1}</td>
        <td style="font-weight:600;">${escapeHtml(c.ticker)}</td>
        <td style="color:${color};font-weight:600;">${fmtPct(c.contribution_pct)}</td>
        <td>${escapeHtml(c.avg_weight_pct != null ? c.avg_weight_pct.toLocaleString('en-US') + '%' : '-')}</td>
        <td>${escapeHtml(c.days != null ? c.days : '-')}</td>`;
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = createEl('div', { class: 'table-wrap' });
    wrap.appendChild(table);
    card.appendChild(wrap);
    return card;
  }

  function buildMembersCard(idx, members) {
    const card = createEl('div', { class: 'card' });
    card.appendChild(createEl('h3', { class: 'card__title', style: { marginBottom: 'var(--s-3)' } },
      [`Constituents (${members.length})`]));

    if (members.length === 0) {
      card.appendChild(createEl('p', { style: { color: 'var(--c-text-3)', fontSize: 'var(--text-sm)' } },
        ['This index has no constituents yet.']));
      return card;
    }

    const table = createEl('table', { class: 'table' });
    table.innerHTML = `<thead><tr><th style="width:40px;">#</th><th>Ticker</th><th>Company</th><th>Sector</th>${idx.weighting_mode === 'custom' ? '<th>Bobot</th>' : ''}<th>Status</th></tr></thead>`;
    const tbody = createEl('tbody');
    members.forEach((m, i) => {
      const tr = createEl('tr', {});
      const badge = DelistedBadge({ labelDelisted: m.label_delisted, stockStatus: m.stock_status, statusReason: m.status_reason, small: true, nowrap: true });
      const sectorBadge = StockSectorBadge(m.sector, true);
      tr.innerHTML = `
        <td style="color:var(--c-text-3);">${i + 1}</td>
        <td style="font-weight:600;">${escapeHtml(m.ticker)}</td>
        <td style="font-size:var(--text-sm);color:var(--c-text-2);">${escapeHtml(m.company_name || '-')}</td>
        <td>${sectorBadge ? sectorBadge.outerHTML : '<span class="badge badge--neutral">-</span>'}</td>
        ${idx.weighting_mode === 'custom' ? `<td>${escapeHtml(m.weight_pct != null ? m.weight_pct.toLocaleString('en-US') + '%' : '-')}</td>` : ''}
        <td style="white-space:nowrap;">${badge.outerHTML}</td>`;
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = createEl('div', { class: 'table-wrap' });
    wrap.appendChild(table);
    card.appendChild(wrap);
    return card;
  }

  // ---- Admin actions ----

  let rebuilding = false;
  async function rebuildIndex(id) {
    if (rebuilding) return;
    if (!window.confirm('Rebuild this index now?')) return;
    rebuilding = true;
    const pageEpoch = state.epoch;
    try {
      const res = await Api.post(`/index-saham/${encodeURIComponent(id)}/rebuild`);
      if (pageEpoch !== state.epoch) return;
      if (res?.success === false) throw new Error(res.message || 'request rejected');
      toast('Rebuild complete.', { type: 'success' });
      await Promise.all([loadIndices(), selectIndex(id)]);
    } catch (e) {
      if (pageEpoch !== state.epoch) return;
      toast('Rebuild failed: ' + (e.message || e), { type: 'error' });
    } finally {
      rebuilding = false;
    }
  }

  function deleteIndex(idx) {
    const content = createEl('div', {});
    content.appendChild(createEl('p', { style: { color: 'var(--c-text-2)' } },
      [`Delete index "${idx.name}" along with all its daily level data?`]));
    const modal = trackModal(createModal({ title: 'Delete Index', content, width: '420px' }));
    const footer = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', marginTop: 'var(--s-3)', justifyContent: 'flex-end' } });
    const cancel = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancel.addEventListener('click', () => modal.close());
    const confirm = createEl('button', { class: 'btn btn--danger' }, ['Delete']);
    confirm.addEventListener('click', async () => {
      if (confirm.disabled) return;
      confirm.disabled = true;
      const pageEpoch = state.epoch;
      try {
        const res = await Api.delete(`/index-saham/${encodeURIComponent(idx.id)}`);
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast('Index deleted.', { type: 'success' });
        modal.close();
        state.selected = null;
        detailWrap.style.display = 'none';
        state.chart && destroyChart(state.chart);
        state.chart = null;
        if (detailMode) navigate('/saham/index');
        else loadIndices();
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Delete failed: ' + (e.message || e), { type: 'error' });
        confirm.disabled = false;
      }
    });
    footer.append(cancel, confirm);
    content.appendChild(footer);
  }

  // ---- Create / Edit modal ----

  function openCreateModal() {
    openFormModal(null);
  }

  function openEditModal(idx) {
    openFormModal(idx);
  }

  function openFormModal(idx) {
    const isEdit = !!idx;
    const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    const modal = trackModal(createModal({ title: isEdit ? `Edit: ${idx.name}` : 'Create Index', content, width: '480px' }));

    const nameField = createEl('div', { class: 'field' });
    nameField.innerHTML = '<label class="field__label">Name *</label>';
    const nameInput = createEl('input', { class: 'field__input', type: 'text', placeholder: 'e.g. Big Cap 30' });
    if (isEdit) nameInput.value = idx.name;
    nameField.appendChild(nameInput);

    const codeField = createEl('div', { class: 'field' });
    codeField.innerHTML = '<label class="field__label">Code (slug; leave empty to auto-generate from name)</label>';
    const codeInput = createEl('input', { class: 'field__input', type: 'text', placeholder: 'big-cap-30' });
    if (isEdit) { codeInput.value = idx.code; codeInput.disabled = true; codeInput.style.opacity = 0.5; }
    codeField.appendChild(codeInput);

    const modeField = createEl('div', { class: 'field' });
    modeField.innerHTML = '<label class="field__label">Weighting Mode</label>';
    const modeSel = createEl('select', { class: 'field__select' });
    Object.entries(MODES).forEach(([v, l]) => modeSel.appendChild(createEl('option', { value: v }, [l])));
    if (isEdit) modeSel.value = idx.weighting_mode;
    modeField.appendChild(modeSel);
    const modeHint = createEl('p', {
      style: { fontSize: 'var(--text-xs)', color: 'var(--c-text-3)', marginTop: 'var(--s-1)', lineHeight: 1.5 },
    });
    modeField.appendChild(modeHint);
    const updateModeHint = () => {
      const v = modeSel.value;
      if (v === 'custom') {
        modeHint.textContent = isEdit
          ? 'Constituents without a weight count as 0% until filled in. After saving, open the Constituents button and fill in the weight of each stock (total must be 100%).'
          : 'After the index is created, open the Constituents button and fill in the weight of each stock (total must be 100%).';
      } else if (isEdit && idx.weighting_mode === 'custom') {
        modeHint.textContent = 'Custom weights stay saved; switching back to this mode will reuse them.';
      } else {
        modeHint.textContent = '';
      }
    };
    modeSel.addEventListener('change', updateModeHint);
    updateModeHint();

    const baseDateField = createEl('div', { class: 'field' });
    baseDateField.innerHTML = '<label class="field__label">Base Date (leave empty = latest date)</label>';
    const baseDateInput = createEl('input', { class: 'field__input', type: 'date' });
    if (isEdit && idx.base_date) baseDateInput.value = idx.base_date;
    baseDateField.appendChild(baseDateInput);

    const row2 = createEl('div', { style: { display: 'flex', gap: 'var(--s-3)' } });
    const baseValField = createEl('div', { class: 'field', style: { flex: '1' } });
    baseValField.innerHTML = '<label class="field__label">Base Value</label>';
    const baseValInput = createEl('input', { class: 'field__input', type: 'number', step: '0.01', value: '100' });
    if (isEdit && idx.base_value != null) baseValInput.value = idx.base_value;
    baseValField.appendChild(baseValInput);
    const covField = createEl('div', { class: 'field', style: { flex: '1' } });
    covField.innerHTML = '<label class="field__label">Min Coverage (%)</label>';
    const covInput = createEl('input', { class: 'field__input', type: 'number', step: '1', value: '60' });
    if (isEdit && idx.min_coverage != null) covInput.value = idx.min_coverage;
    covField.appendChild(covInput);
    row2.append(baseValField, covField);

    const descField = createEl('div', { class: 'field' });
    descField.innerHTML = '<label class="field__label">Description</label>';
    const descInput = createEl('textarea', { class: 'field__textarea', rows: 2 });
    if (isEdit && idx.description) descInput.value = idx.description;
    descField.appendChild(descInput);

    content.append(nameField, codeField, modeField, baseDateField, row2, descField);

    const footer = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', marginTop: 'var(--s-2)', justifyContent: 'flex-end' } });
    const cancel = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancel.addEventListener('click', () => modal.close());
    const save = createEl('button', { class: 'btn btn--primary' }, [isEdit ? 'Save' : 'Create']);
    save.addEventListener('click', () => handleSaveForm());
    footer.append(cancel, save);
    content.appendChild(footer);

    let savingForm = false;
    async function handleSaveForm() {
      if (savingForm) return;
      const name = nameInput.value.trim();
      if (!name) { toast('Name is required', { type: 'error' }); return; }
      if (!Object.hasOwn(MODES, modeSel.value)) {
        toast('Choose a valid weighting mode (current mode may be unknown)', { type: 'error' });
        return;
      }
      // Angka kosong/0/negatif tidak lagi diam-diam diganti default.
      const baseValue = baseValInput.value.trim() === '' ? NaN : Number(baseValInput.value);
      if (!Number.isFinite(baseValue) || baseValue <= 0) {
        toast('Base Value must be a number greater than 0', { type: 'error' }); return;
      }
      const minCoverage = covInput.value.trim() === '' ? NaN : Number(covInput.value);
      if (!Number.isFinite(minCoverage) || minCoverage < 0 || minCoverage > 100) {
        toast('Min Coverage must be between 0 and 100', { type: 'error' }); return;
      }
      if (baseDateInput.value) {
        const bd = new Date(baseDateInput.value + 'T00:00:00');
        if (isNaN(bd)) { toast('Base Date is not a valid date', { type: 'error' }); return; }
        if (bd > new Date()) { toast('Base Date cannot be in the future', { type: 'error' }); return; }
      }
      const code = codeInput.value.trim();
      if (!isEdit && code && !/^[a-z0-9][a-z0-9-]*$/.test(code)) {
        toast('Code must be a slug (lowercase letters, numbers, dashes)', { type: 'error' }); return;
      }
      const body = {
        name,
        description: descInput.value.trim() || null,
        weighting_mode: modeSel.value,
        base_value: baseValue,
        min_coverage: minCoverage,
      };
      if (!isEdit) body.code = code || null;
      if (baseDateInput.value) body.base_date = baseDateInput.value;

      savingForm = true;
      save.disabled = true;
      const pageEpoch = state.epoch;
      try {
        const res = isEdit
          ? await Api.put(`/index-saham/${encodeURIComponent(idx.id)}`, body)
          : await Api.post('/index-saham', body);
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast(isEdit ? 'Index updated.' : 'Index created.', { type: 'success' });
        modal.close();
        await loadIndices();
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast(e.message || 'Failed to save', { type: 'error' });
      } finally {
        savingForm = false;
        save.disabled = false;
      }
    }
  }

  // ---- Members modal ----

  function openMembersModal(idx) {
    const state2 = {
      idx,
      selected: new Set(),
      weights: {},
      q: '',
      sector: '',
      primary: '',
      sub: '',
      page: 1,
      perPage: 25,
      total: 0,
      results: [],
      searchDebounce: null,
      view: '', // '' = semua, 'selected' = hanya terpilih
      allStocks: [], // cache seluruh daftar saham untuk filter "Terpilih saja"
      epoch: 0,      // naik tiap load modal & saat modal ditutup
      subEpoch: 0,
      modalEpoch: 0, // naik hanya saat modal ditutup/cleanup halaman
    };
    const pageEpoch = state.epoch;
    const isAlive = () => pageEpoch === state.epoch;

    // Prefill from the currently selected detail members
    const sel = state.selected;
    if (sel && String(sel.index.id) === String(idx.id)) {
      (sel.members || []).forEach((m) => {
        state2.selected.add(m.ticker);
        if (m.weight_pct != null) state2.weights[m.ticker] = m.weight_pct;
      });
    }

    const content = createEl('div', { class: 'idx-members-modal', style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    const modal = trackModal(createModal({
      title: `Constituents: ${idx.name}`, content, width: '760px',
      onClose: () => {
        state2.epoch++;
        state2.subEpoch++;
        state2.modalEpoch++;
        clearTimeout(state2.searchDebounce);
        modalCleanups.delete(closeMembers);
      },
    }));
    const closeMembers = () => {
      state2.epoch++;
      state2.subEpoch++;
      state2.modalEpoch++;
      clearTimeout(state2.searchDebounce);
    };
    modalCleanups.add(closeMembers);
    const isCustom = idx.weighting_mode === 'custom';

    // Weight-sum indicator (custom mode): terisi + sisa + tombol bagi rata
    const weightRow = createEl('div', {
      style: { display: 'flex', alignItems: 'center', gap: 'var(--s-2)', flexWrap: 'wrap' },
    });
    const weightHint = createEl('span', {
      style: { fontSize: 'var(--text-sm)', fontWeight: 600 },
    });
    const fillBtn = createEl('button', { class: 'btn btn--secondary btn--sm' }, ['Split Remaining Evenly']);
    weightRow.append(weightHint, fillBtn);
    if (isCustom) content.appendChild(weightRow);

    const totalWeight = () => Object.values(state2.weights).reduce((a, b) => a + (Number(b) || 0), 0);

    const updateWeightHint = () => {
      if (!isCustom) return;
      const sum = totalWeight();
      const ok = Math.abs(sum - 100) <= 0.01;
      if (ok) {
        weightHint.textContent = 'Total weight: 100%';
        weightHint.style.color = 'var(--c-accent)';
      } else {
        const sisa = Math.max(100 - sum, 0);
        weightHint.textContent = `Filled ${sum.toLocaleString('en-US', { maximumFractionDigits: 2 })}% · Remaining ${sisa.toLocaleString('en-US', { maximumFractionDigits: 2 })}% — must be 100%`;
        weightHint.style.color = 'var(--c-danger)';
      }
    };

    const distributeRemaining = () => {
      if (!isCustom) return;
      const sum = totalWeight();
      const sisa = 100 - sum;
      if (sisa <= 0.01) { toast('Weights already total 100%.', { type: 'warn' }); return; }
      const elig = [...state2.selected].filter((t) => !(Number(state2.weights[t]) > 0));
      if (elig.length === 0) { toast('No unweighted constituents to split among.', { type: 'warn' }); return; }
      const n = elig.length;
      const base = Math.floor((sisa / n) * 100) / 100;
      for (let i = 0; i < n - 1; i++) state2.weights[elig[i]] = base;
      const used = Math.round(base * (n - 1) * 100) / 100;
      state2.weights[elig[n - 1]] = Math.round((sisa - used) * 100) / 100;
      updateWeightHint();
      renderTable();
    };
    fillBtn.addEventListener('click', distributeRemaining);

    // Toolbar: search + cascading sector filters (seperti halaman Stock List)
    const toolbar = createEl('div', { class: 'm-toolbar', style: { display: 'flex', gap: 'var(--s-2)', flexWrap: 'wrap', alignItems: 'flex-end' } });
    const searchWrap = createEl('div', { class: 'search', style: { flex: '1', minWidth: '200px' } });
    searchWrap.innerHTML = `
      <span class="search__icon">${icons['search']}</span>
      <input type="text" class="search__input" placeholder="Search ticker / name...">
      <button type="button" class="search__clear" aria-label="Clear search">${icons['x']}</button>`;
    toolbar.appendChild(searchWrap);

    const makeSelect = (label, width) => {
      const field = createEl('div', { class: 'field', style: { width, minWidth: width } });
      field.innerHTML = `<label class="field__label">${escapeHtml(label)}</label>`;
      const sel = createEl('select', { class: 'field__select' });
      sel.appendChild(createEl('option', { value: '' }, ['All']));
      field.appendChild(sel);
      toolbar.appendChild(field);
      return sel;
    };
    const sectorSel = makeSelect('Sector', '130px');
    const primarySel = makeSelect('Primary', '130px');
    const subSel = makeSelect('Sub Sector', '130px');
    const viewSel = makeSelect('View', '150px');
    viewSel.innerHTML = '<option value="">All stocks</option><option value="selected">Selected only</option>';
    content.appendChild(toolbar);

    // Bulk add: tempel daftar ticker langsung
    const bulkWrap = createEl('div', { class: 'card', style: { padding: 'var(--s-3)' } });
    bulkWrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--s-2);flex-wrap:wrap;row-gap:var(--s-1);">
        <b style="font-size:var(--text-sm);">Quick Add</b>
        <span style="font-size:var(--text-xs);color:var(--c-text-3);">paste tickers, separated by commas / lines / spaces</span>
      </div>`;
    const bulkInput = createEl('textarea', {
      class: 'field__textarea', rows: 2, style: { fontFamily: 'monospace' },
      placeholder: 'e.g. BBCA, BBRI, TLKM\nUNVR ASII',
    });
    bulkWrap.appendChild(bulkInput);
    const bulkRow = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', marginTop: 'var(--s-2)', alignItems: 'center', flexWrap: 'wrap' } });
    const bulkBtn = createEl('button', { class: 'btn btn--secondary btn--sm' });
    bulkBtn.innerHTML = `${icons['plus']} Add to Selection`;
    const unknownHint = createEl('span', { style: { fontSize: 'var(--text-xs)', color: 'var(--c-text-3)' } });
    bulkRow.append(bulkBtn, unknownHint);
    bulkWrap.appendChild(bulkRow);
    content.appendChild(bulkWrap);

    function parseBulkTickers(raw) {
      return raw.split(/[\s,;]+/).map((t) => t.trim().toUpperCase()).filter((t) => /^[A-Z0-9.\-]{1,10}$/.test(t));
    }
    bulkBtn.addEventListener('click', () => {
      const tickers = parseBulkTickers(bulkInput.value);
      if (tickers.length === 0) { toast('No valid tickers in the input', { type: 'warn' }); return; }
      let added = 0;
      tickers.forEach((t) => {
        if (!state2.selected.has(t)) {
          state2.selected.add(t);
          if (isCustom && state2.weights[t] == null) state2.weights[t] = 0;
          added++;
        }
      });
      unknownHint.textContent = `${tickers.length} read, ${added} newly added.`;
      bulkInput.value = '';
      if (isCustom) updateWeightHint();
      updateSelectedCount();
      loadStocks(); // refresh checkbox state
    });

    const tableWrap = createEl('div', { class: 'table-wrap', style: { maxHeight: '40vh', overflowY: 'auto' } });
    content.appendChild(tableWrap);

    const pagRow = createEl('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--s-2)', rowGap: 'var(--s-2)', flexWrap: 'wrap', fontSize: 'var(--text-sm)', color: 'var(--c-text-3)' } });
    content.appendChild(pagRow);

    // Selected counter + select/deselect all
    const selectedCount = createEl('span', { style: { fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--c-primary)' } });
    pagRow.appendChild(selectedCount);
    const selectAllBtn = createEl('button', { class: 'btn btn--ghost btn--sm' }, ['Select All']);
    const deselectAllBtn = createEl('button', { class: 'btn btn--ghost btn--sm' }, ['Clear Selection']);
    selectAllBtn.addEventListener('click', () => {
      state2.results.forEach((s) => {
        if (s.label_delisted !== 1 && !state2.selected.has(s.ticker)) {
          state2.selected.add(s.ticker);
          if (isCustom && state2.weights[s.ticker] == null) state2.weights[s.ticker] = 0;
        }
      });
      if (isCustom) updateWeightHint();
      updateSelectedCount();
      if (state2.view === 'selected') loadStocks(); else renderTable();
    });
    deselectAllBtn.addEventListener('click', () => {
      state2.results.forEach((s) => {
        state2.selected.delete(s.ticker);
        if (isCustom) delete state2.weights[s.ticker];
      });
      if (isCustom) updateWeightHint();
      updateSelectedCount();
      if (state2.view === 'selected') loadStocks(); else renderTable();
    });
    pagRow.append(selectedCount, selectAllBtn, deselectAllBtn);

    function updateSelectedCount() {
      selectedCount.textContent = `Selected: ${state2.selected.size} stocks`;
    }
    updateSelectedCount();

    // Search wiring
    const searchInput = searchWrap.querySelector('.search__input');
    const clearBtn = searchWrap.querySelector('.search__clear');
    searchInput.addEventListener('input', (e) => {
      state2.q = e.target.value;
      state2.page = 1;
      searchWrap.classList.toggle('has-clear', state2.q !== '');
      clearTimeout(state2.searchDebounce);
      state2.searchDebounce = setTimeout(loadStocks, 350);
    });
    clearBtn.addEventListener('click', () => {
      state2.q = ''; searchInput.value = ''; state2.page = 1;
      searchWrap.classList.remove('has-clear');
      loadStocks();
    });
    sectorSel.addEventListener('change', (e) => {
      state2.sector = e.target.value;
      state2.primary = ''; state2.sub = '';
      state2.page = 1;
      loadSubOptions().then((ok) => { if (ok) loadStocks(); });
    });
    primarySel.addEventListener('change', (e) => {
      state2.primary = e.target.value;
      state2.sub = '';
      state2.page = 1;
      loadSubOptions().then((ok) => { if (ok) loadStocks(); });
    });
    subSel.addEventListener('change', (e) => {
      state2.sub = e.target.value;
      state2.page = 1;
      loadStocks();
    });
    viewSel.addEventListener('change', (e) => {
      state2.view = e.target.value;
      state2.page = 1;
      loadStocks();
    });
    if (isCustom) updateWeightHint();

    async function loadSubOptions() {
      const epoch = ++state2.subEpoch;
      const sector = state2.sector;
      const primary = state2.primary;
      const stale = () => epoch !== state2.subEpoch || !isAlive();
      if (sector) {
        try {
          const options = await Api.get('/idx/sectors', { sector });
          if (stale()) return false;
          primarySel.innerHTML = '<option value="">All</option>' + (options || []).map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('');
        } catch (e) {
          if (stale()) return false;
          primarySel.innerHTML = '<option value="">All (failed to load)</option>';
          toast('Failed to load sector filters: ' + (e.message || e), { type: 'error' });
        }
      } else {
        primarySel.innerHTML = '<option value="">All</option>';
      }
      if (sector && primary) {
        try {
          const options = await Api.get('/idx/sectors', { sector, primary_sector: primary });
          if (stale()) return false;
          subSel.innerHTML = '<option value="">All</option>' + (options || []).map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('');
        } catch (e) {
          if (stale()) return false;
          subSel.innerHTML = '<option value="">All (failed to load)</option>';
          toast('Failed to load sector filters: ' + (e.message || e), { type: 'error' });
        }
      } else {
        subSel.innerHTML = '<option value="">All</option>';
      }
      return true;
    }

    async function loadStocks() {
      const epoch = ++state2.epoch;
      const stale = () => epoch !== state2.epoch || !isAlive();
      tableWrap.innerHTML = '<div class="skeleton" style="height:160px;border-radius:6px;"></div>';
      try {
        if (state2.view === 'selected') {
          // Filter lokal: hanya saham terpilih (dari cache seluruh daftar),
          // tetap hormati pencarian dan filter sektor.
          const q = state2.q.trim().toLowerCase();
          const rows = state2.allStocks.filter((s) => {
            if (q && !(s.ticker.toLowerCase().includes(q) || String(s.company_name || '').toLowerCase().includes(q))) return false;
            if (state2.sector && s.sector !== state2.sector) return false;
            if (state2.primary && s.primary_sector !== state2.primary) return false;
            if (state2.sub && s.sub_sector !== state2.sub) return false;
            return state2.selected.has(s.ticker);
          });
          state2.total = rows.length;
          const start = (state2.page - 1) * state2.perPage;
          state2.results = rows.slice(start, start + state2.perPage);
        } else {
          const params = {
            limit: state2.perPage, offset: (state2.page - 1) * state2.perPage,
            q: state2.q, sector: state2.sector,
            primary_sector: state2.primary, sub_sector: state2.sub,
          };
          const data = await Api.get('/idx/stocks', params);
          if (stale()) return;
          if (!data || !Array.isArray(data.stocks)) throw new Error('unexpected response');
          state2.results = data.stocks;
          state2.total = data.total ?? data.stocks.length;
        }
        state2.loadError = '';
      } catch (e) {
        if (stale()) return;
        state2.results = []; state2.total = 0;
        state2.loadError = e.message || String(e);
        toast('Failed to load stocks: ' + state2.loadError, { type: 'error' });
      }
      if (stale()) return;
      renderTable();
      renderPagination();
    }

    function renderTable() {
      tableWrap.innerHTML = '';
      if (state2.results.length === 0) {
        tableWrap.innerHTML = `<p style="padding:var(--s-4);color:${state2.loadError ? 'var(--c-danger)' : 'var(--c-text-3)'};font-size:var(--text-sm);">${state2.loadError ? 'Failed to load stocks: ' + escapeHtml(state2.loadError) : 'No stocks found.'}</p>`;
        return;
      }
      const table = createEl('table', { class: 'table' });
      table.innerHTML = `<thead><tr>
        <th style="width:36px;"></th>
        <th>Ticker</th><th>Company</th><th>Sector</th>
        ${isCustom ? '<th style="width:110px;">Weight %</th>' : ''}
      </tr></thead>`;
      const tbody = createEl('tbody');
      state2.results.forEach((s) => {
        const delisted = s.label_delisted === 1;
        const tr = createEl('tr', { class: delisted ? 'stock-list-page__row--delisted' : '' });
        const tdChk = createEl('td', {});
        const chk = createEl('input', { type: 'checkbox' });
        chk.checked = state2.selected.has(s.ticker);
        if (delisted) { chk.disabled = true; chk.title = 'Delisted stock'; }
        chk.addEventListener('change', () => {
          if (chk.checked) {
            state2.selected.add(s.ticker);
            if (isCustom && state2.weights[s.ticker] == null) state2.weights[s.ticker] = 0;
          } else {
            state2.selected.delete(s.ticker);
            if (isCustom) delete state2.weights[s.ticker];
          }
          if (isCustom) updateWeightHint();
          updateSelectedCount();
          // di view "Terpilih saja", baris yang di-uncheck langsung hilang dari daftar
          if (state2.view === 'selected') loadStocks();
        });
        tdChk.appendChild(chk);
        tr.appendChild(tdChk);

        const tdTicker = createEl('td', { style: { fontWeight: 600 } }, [s.ticker]);
        tr.appendChild(tdTicker);
        tr.appendChild(createEl('td', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)' } }, [s.company_name || '-']));
        const sb = StockSectorBadge(s.sector, true);
        const tdSector = createEl('td', {});
        tdSector.innerHTML = sb ? sb.outerHTML : '<span class="badge badge--neutral">-</span>';
        tr.appendChild(tdSector);

        if (isCustom) {
          const tdW = createEl('td', {});
          const wIn = createEl('input', {
            type: 'number', step: '0.01', min: '0', max: '100',
            class: 'field__input', style: { width: '90px', padding: 'var(--s-1) var(--s-2)' },
          });
          wIn.value = state2.weights[s.ticker] != null ? state2.weights[s.ticker] : '';
          wIn.disabled = !chk.checked;
          wIn.addEventListener('input', () => {
            state2.weights[s.ticker] = wIn.value.trim() === '' ? NaN : Number(wIn.value);
            updateWeightHint();
          });
          tdW.appendChild(wIn);
          tr.appendChild(tdW);
        }
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tableWrap.appendChild(table);
    }

    function renderPagination() {
      // remove old controls, keep the selected-count span
      pagRow.querySelectorAll('.pag-ctl').forEach((el) => el.remove());
      const { totalPages } = pageInfo(state2.page, state2.perPage, state2.total);
      const info = createEl('span', { class: 'pag-ctl' }, [`${state2.page} / ${totalPages || 1} (${state2.total} stocks)`]);
      const prev = createEl('button', { class: 'btn btn--ghost btn--sm pag-ctl' }, ['Prev']);
      prev.addEventListener('click', () => { if (state2.page > 1) { state2.page--; loadStocks(); } });
      const next = createEl('button', { class: 'btn btn--ghost btn--sm pag-ctl' }, ['Next']);
      next.addEventListener('click', () => { if (state2.page < totalPages) { state2.page++; loadStocks(); } });
      pagRow.append(info, prev, next);
    }

    const footer = createEl('div', { class: 'm-footer', style: { display: 'flex', flexWrap: 'wrap', gap: 'var(--s-2)', alignItems: 'center' } });
    const ftLeft = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', flexWrap: 'wrap', alignItems: 'center' } });
    const ftRight = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', flexWrap: 'wrap', alignItems: 'center', marginLeft: 'auto' } });
    const previewBtn = createEl('button', { class: 'btn btn--secondary' });
    previewBtn.innerHTML = `${icons['radar']} Preview`;
    ftLeft.appendChild(previewBtn);
    const cancelBtn = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancelBtn.addEventListener('click', () => modal.close());
    const saveBtn = createEl('button', { class: 'btn btn--primary' }, ['Save Constituents']);
    saveBtn.addEventListener('click', handleSave);
    ftRight.append(cancelBtn, saveBtn);
    footer.append(ftLeft, ftRight);
    content.appendChild(footer);

    previewBtn.addEventListener('click', handlePreview);

    async function handlePreview() {
      const tickers = [...state2.selected];
      if (tickers.length === 0) { toast('Select at least 1 stock', { type: 'warn' }); return; }
      if (isCustom) {
        const bad = tickers.find((t) => !Number.isFinite(Number(state2.weights[t]))
          || Number(state2.weights[t]) < 0 || Number(state2.weights[t]) > 100);
        if (bad) { toast(`Weight for ${bad} must be between 0 and 100`, { type: 'error' }); return; }
        const sum = tickers.reduce((a, t) => a + Number(state2.weights[t]), 0);
        if (Math.abs(sum - 100) > 0.01) { toast('Total weight must be 100%', { type: 'error' }); return; }
      }
      const epoch = state2.modalEpoch;
      try {
        const body = { weighting_mode: idx.weighting_mode, tickers };
        if (isCustom) body.weight_map = state2.weights;
        const res = await Api.post('/index-saham/preview', body);
        if (epoch !== state2.modalEpoch || !isAlive()) return;
        if (!res || !res.valid) { toast(res?.reason || 'Preview failed', { type: 'error' }); return; }
        const lines = [
          `Simulated level: ${fmtLevel(res.level_preview)} (${fmtPct(res.return_pct)})`,
          `Coverage: ${res.coverage_pct}%`,
        ];
        const contrib = (res.contributors || []).slice(0, 5)
          .map((c) => `${c.ticker} ${fmtPct(c.contribution_pct)}/${fmtPct(c.return_pct)}`).join(' · ');
        if (contrib) lines.push(`Top contributors: ${contrib}`);
        toast(lines.join(' | '), { type: 'info', duration: 5000 });
      } catch (e) {
        if (epoch !== state2.modalEpoch || !isAlive()) return;
        toast(e.message || 'Preview failed', { type: 'error' });
      }
    }

    async function handleSave() {
      const tickers = [...state2.selected];
      if (tickers.length === 0) { toast('Select at least 1 stock', { type: 'warn' }); return; }
      if (isCustom) {
        const bad = tickers.find((t) => !Number.isFinite(Number(state2.weights[t]))
          || Number(state2.weights[t]) < 0 || Number(state2.weights[t]) > 100);
        if (bad) { toast(`Weight for ${bad} must be between 0 and 100`, { type: 'error' }); return; }
        const sum = tickers.reduce((a, t) => a + Number(state2.weights[t]), 0);
        if (Math.abs(sum - 100) > 0.01) { toast('Total weight must be 100%', { type: 'error' }); return; }
      }
      setSaving(true);
      try {
        const body = { tickers };
        if (isCustom) body.weight_map = state2.weights;
        const res = await Api.put(`/index-saham/${idx.id}/members`, body);
        if (!isAlive()) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast(`Constituents saved (${res?.member_count ?? tickers.length}). Rebuild: ${res?.rebuild?.days_written ?? '?'} days.`, { type: 'success', duration: 5000 });
        modal.close();
        await Promise.all([loadIndices(), selectIndex(idx.id)]);
      } catch (e) {
        if (!isAlive()) return;
        setSaving(false);
        toast(e.message || 'Failed to save constituents', { type: 'error' });
      }
    }

    function setSaving(on) {
      [saveBtn, cancelBtn, previewBtn].forEach((b) => {
        b.disabled = on;
        b.style.opacity = on ? '0.6' : '';
        b.style.cursor = on ? 'wait' : '';
      });
      saveBtn.textContent = on ? 'Saving...' : 'Save Constituents';
    }

    // Init
    loadSectorOptions().then((ok) => { if (ok) loadStocks(); });
    loadAllStocks();

    // Muat seluruh daftar saham (2 panggilan, limit maksimal 500) untuk filter "Terpilih saja".
    async function loadAllStocks() {
      if (state2.allStocks.length > 0) return;
      const epoch = state2.modalEpoch;
      try {
        const all = [];
        for (let offset = 0; offset < 1500; offset += 500) {
          const data = await Api.get('/idx/stocks', { limit: 500, offset });
          if (!isAlive()) return;
          if (!data || !Array.isArray(data.stocks)) throw new Error('unexpected response');
          const batch = data.stocks;
          all.push(...batch);
          if (batch.length < 500) break;
        }
        if (!isAlive()) return;
        state2.allStocks = all;
        // View terpilih mungkin sudah tampil kosong sebelum cache tiba.
        if (state2.view === 'selected' && epoch === state2.modalEpoch) loadStocks();
      } catch (e) {
        // cache gagal dimuat; view "Terpilih saja" tetap bisa dipakai setelah
        // halaman dijelajahi karena hasil pencarian server tetap masuk state2.results
        if (isAlive() && epoch === state2.modalEpoch) {
          toast('Failed to load the full stock list for "Selected only": ' + (e.message || e), { type: 'warn' });
        }
      }
    }

    async function loadSectorOptions() {
      const epoch = state2.subEpoch;
      const modalEpoch = state2.modalEpoch;
      const sector = state2.sector;
      // Lanjut ke loadStocks hanya bila modal masih terbuka dan filter
      // sektor belum berubah; bila sudah berubah, jalur perubahan itu
      // yang memuat saham (hindari load di modal tertutup/duplikat).
      const stale = () => !isAlive() || epoch !== state2.subEpoch
        || modalEpoch !== state2.modalEpoch || sector !== state2.sector;
      try {
        const sectors = await Api.get('/idx/sectors');
        if (stale()) return false;
        sectorSel.innerHTML = '<option value="">All</option>' + (sectors || []).map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
        return true;
      } catch (e) {
        if (stale()) return false;
        sectorSel.innerHTML = '<option value="">All (sectors failed to load)</option>';
        toast('Failed to load sectors: ' + (e.message || e), { type: 'error' });
        // Daftar saham tetap dimuat: kegagalan opsi sektor tidak
        // boleh mengosongkan/menahan tabel (perilaku main).
        return true;
      }
    }
  }

  container._cleanup = () => {
    state.epoch++;
    state.listEpoch++;
    state.detailEpoch++;
    state.chartEpoch++;
    clearTimeout(state.searchDebounce);
    modalCleanups.forEach((fn) => fn());
    modalCleanups.clear();
    // Modal hidup di #modal-root (di luar halaman): tutup agar tidak
    // menggantung di halaman berikutnya.
    openModals.forEach((m) => { try { m.close(); } catch (_) {} });
    openModals.clear();
    if (state.chart) { destroyChart(state.chart); state.chart = null; }
  };

  // Init
  if (detailMode) {
    // Daftar tetap dimuat dulu (opsi pembanding di kartu grafik),
    // lalu detail indeks yang diminta dirender sebagai halaman penuh.
    loadIndices().then((ok) => { if (ok) selectIndex(detailId); });
  } else {
    loadIndices();
  }
  return container;
}