/* pages/saham/bkpm.js — BKPM viewer (Fase D2).
 * Realisasi investasi (fact_bkpm_raw) dari /api/bkpm: agregat saja,
 * tanpa dump baris mentah. Tab Ringkasan (tren per TW + grafik Total),
 * Sektor, Negara (PMA saja), Provinsi. Nilai uang di API dalam Rp juta;
 * tabel menampilkan Rp triliun (titik desimal). TW1-2024 ditampilkan
 * apa adanya, dengan satu baris catatan di bawah tabel ringkasan.
 */
import { createEl, escapeHtml } from '../../utils/dom.js';
import { icons } from '../../ui/icons.js';
import Api from '../../core/api.js';
import { toast } from '../../ui/toast.js';
import { loadApexCharts, buildLineChartApex, destroyChart, createChartPanel } from '../../ui/chart.js';
import { fmtPrice } from '../../utils/format.js';
import { spinnerCardHtml } from '../../ui/loading.js';

const chartPanel = createChartPanel('bkpm-page');

const TABS = {
  summary: 'Ringkasan',
  sector: 'Sektor',
  country: 'Negara',
  province: 'Provinsi',
};
const LIST_LIMIT = 20;
const SUMMARY_PAGE_SIZE = 20;

const state = {
  tab: 'summary',
  period: null,
  periodTo: null,
  periods: [],
  latest: null,
  items: [],
  total: 0,
  offset: 0,
  summaryPage: 1,
  loading: true,
  loadError: '',
  breakdownError: '',
  charts: [],
  periodsEpoch: 0,
  breakdownEpoch: 0,
  chartEpoch: 0,
};

let rootEl = null;
let refs = {};

/* Rp juta -> Rp triliun (titik desimal). Nilai di bawah Rp 0.01 T
   ditampilkan dalam Rp miliar (M) atau Rp juta (jt) agar tetap terbaca. */
function fmtT(juta) {
  if (juta == null || juta === '' || !Number.isFinite(Number(juta))) return '-';
  juta = Number(juta);
  const t = juta / 1e6;
  if (t >= 0.01) return t.toFixed(2);
  const m = juta / 1e3;
  if (m >= 0.01) return `${m.toFixed(2)} M`;
  return `${juta.toFixed(0)} jt`;
}

/* '2026_tw3' -> '2026-07-01' (awal triwulan, untuk sumbu tanggal grafik). */
function periodToDate(p) {
  const m = String(p || '').match(/^(\d{4})_tw([1-4])$/);
  if (!m) return null;
  return `${m[1]}-${String((+m[2] - 1) * 3 + 1).padStart(2, '0')}-01`;
}

function clearCharts() {
  state.charts.forEach(destroyChart);
  state.charts = [];
}

/* ─── Muat data ─── */

async function loadPeriods() {
  const epoch = ++state.periodsEpoch;
  state.loading = true;
  state.loadError = '';
  renderHeader();
  renderBody();
  try {
    const res = await Api.get('/bkpm/periods');
    if (epoch !== state.periodsEpoch || !rootEl) return;
    if (!res || !Array.isArray(res.periods)) throw new Error('respons tidak terduga (sesi mungkin berakhir)');
    state.periods = res.periods;
    state.latest = res.latest_period || null;
    if (!state.period) state.period = state.latest;
    if (!state.periodTo) state.periodTo = state.latest;
    state.loadError = '';
  } catch (e) {
    if (epoch !== state.periodsEpoch || !rootEl) return;
    state.loadError = e.message || String(e);
    toast('Gagal memuat data BKPM', { type: 'error' });
  } finally {
    // Load basi tidak boleh mematikan loading load baru / render / mount chart.
    if (epoch === state.periodsEpoch && rootEl) {
      state.loading = false;
      renderHeader();
      renderPeriodSelect();
      renderBody();
      mountChart();
    }
  }
}

async function loadBreakdown(reset) {
  // Load-more yang sedang jalan tidak boleh dobel (offset melompat /
  // baris dobel); reset (ganti tab/periode) selalu menang lewat epoch.
  if (!reset && state.loading) return;
  const epoch = ++state.breakdownEpoch;
  if (reset) {
    state.items = [];
    state.offset = 0;
    state.total = 0;
  }
  state.breakdownError = '';
  if (!state.period) { state.loading = false; renderBody(); return; }
  // Offset diturunkan dari baris yang sudah tampil, bukan state.offset
  // yang dimajukan tombol: cara lama menghitung offset dua kali
  // (shown = offset + items.length) sehingga sisa/load-more salah.
  const offset = reset ? 0 : state.items.length;
  const tab = state.tab;
  const period = state.period;
  const periodTo = state.periodTo || state.period;
  state.loading = true;
  renderBody();
  try {
    const res = await Api.get('/bkpm/breakdown', {
      period, period_to: periodTo,
      by: tab,
      limit: LIST_LIMIT, offset,
    });
    if (epoch !== state.breakdownEpoch || !rootEl) return;
    if (!res || !Array.isArray(res.items)) throw new Error('respons tidak terduga');
    state.total = res.total ?? res.items.length;
    state.items = reset ? res.items : state.items.concat(res.items);
    state.offset = state.items.length;
  } catch (e) {
    if (epoch !== state.breakdownEpoch || !rootEl) return;
    state.breakdownError = e.message || String(e);
    toast('Gagal memuat rincian BKPM', { type: 'error' });
  } finally {
    if (epoch === state.breakdownEpoch && rootEl) {
      state.loading = false;
      renderBody();
    }
  }
}

async function mountChart() {
  if (!rootEl || state.tab !== 'summary' || !state.periods.length) return;
  const epoch = ++state.chartEpoch;
  const root = rootEl;
  const container = root.querySelector('.bkpm-page__chart');
  if (!container) return;
  clearCharts();
  try {
    await loadApexCharts();
  } catch (e) {
    if (epoch !== state.chartEpoch || rootEl !== root) return;
    console.error('[BKPM] Failed to load chart library:', e);
    container.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--c-text-3);font-size:var(--text-sm);">
      <span style="margin-right:var(--s-2);">${icons['alert-circle']}</span> Failed to load chart library
    </div>`;
    return;
  }
  if (epoch !== state.chartEpoch || rootEl !== root || state.tab !== 'summary') return;
  try {
    const data = state.periods
      .filter((p) => p.total != null && Number.isFinite(Number(p.total)))
      .map((p) => ({ date: periodToDate(p.period), close: Number(p.total) / 1e6 }))
      .filter((d) => d.date);
    const chart = buildLineChartApex(container, data, '#0EA5A4', {
      height: 260, name: 'Total (Rp T)',
    });
    if (chart) state.charts.push(chart);
  } catch (e) {
    console.error('[BKPM] Chart failed:', e);
    container.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--c-text-3);font-size:var(--text-sm);">
      <span style="margin-right:var(--s-2);">${icons['alert-circle']}</span> Chart error
    </div>`;
  }
}

/* ─── DOM ─── */

function renderHeader() {
  if (!rootEl) return;
  const el = rootEl.querySelector('.bkpm-page__head');
  if (!el) return;
  const n = state.periods.length;
  const first = n ? state.periods[0].period : '-';
  const last = state.latest || '-';
  el.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:var(--s-3);">
      <div>
        <h1 style="margin:0;">BKPM — Realisasi Investasi</h1>
        <div style="font-size:var(--text-sm);color:var(--c-text-3);margin-top:4px;">${n ? `${n} triwulan · ${escapeHtml(first)} – ${escapeHtml(last)}` : state.loadError ? 'Gagal memuat data' : state.loading ? 'Memuat…' : 'Belum ada data'}</div>
      </div>
    </div>`;
}

function renderTabs() {
  if (!rootEl) return;
  const el = rootEl.querySelector('.bkpm-page__tabs');
  if (!el) return;
  el.innerHTML = Object.keys(TABS).map((k) => `
    <button type="button" class="btn btn--sm${state.tab === k ? ' btn--primary' : ''}" data-tab="${k}">${TABS[k]}</button>
  `).join('');
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    if (state.tab === b.dataset.tab) return;
    state.tab = b.dataset.tab;
    state.breakdownEpoch++;
    state.chartEpoch++;
    state.loading = false;
    clearCharts();
    renderTabs();
    renderPeriodSelect();
    renderBody();
    if (state.tab === 'summary') mountChart();
    else loadBreakdown(true);
  }));
}

function renderPeriodSelect() {
  if (!rootEl) return;
  const wrap = rootEl.querySelector('.bkpm-page__period');
  if (!wrap) return;
  // Dropdown periode hanya untuk tab rincian; ringkasan menampilkan semua TW.
  if (state.tab === 'summary' || !state.periods.length) {
    wrap.innerHTML = '';
    return;
  }
  const options = (selected) => state.periods.map((p) => `<option value="${escapeHtml(p.period)}"${p.period === selected ? ' selected' : ''}>${escapeHtml(p.period)}</option>`).join('');
  wrap.innerHTML = `
    <div style="display:flex;gap:var(--s-2);align-items:center;flex-wrap:wrap;">
      <span style="font-size:var(--text-sm);color:var(--c-text-2);">Dari:</span>
      <select data-range="from" style="padding:var(--s-2) var(--s-3);">
        ${options(state.period)}
      </select>
      <span style="font-size:var(--text-sm);color:var(--c-text-2);">Sampai:</span>
      <select data-range="to" style="padding:var(--s-2) var(--s-3);">
        ${options(state.periodTo || state.period)}
      </select>
    </div>`;
  wrap.querySelectorAll('select').forEach((sel) => sel.addEventListener('change', (e) => {
    const v = e.target.value;
    const nextFrom = sel.dataset.range === 'from' ? v : state.period;
    const nextTo = sel.dataset.range === 'to' ? v : (state.periodTo || state.period);
    if (nextFrom > nextTo) {
      toast('Periode awal harus sebelum atau sama dengan periode akhir', { type: 'error' });
      e.target.value = sel.dataset.range === 'from' ? state.period : (state.periodTo || state.period);
      return;
    }
    state.period = nextFrom;
    state.periodTo = nextTo;
    loadBreakdown(true);
  }));
}

function valueCells(r, withSplit) {
  if (!withSplit) {
    return `<td style="text-align:right;">${fmtT(r.total)}</td>`;
  }
  return `<td style="text-align:right;">${fmtT(r.total)}</td>
    <td style="text-align:right;">${fmtT(r.pma)}</td>
    <td style="text-align:right;">${fmtT(r.pmdn)}</td>`;
}

function renderBody() {
  if (!rootEl) return;
  const el = rootEl.querySelector('.bkpm-page__body');
  if (!el) return;
  if (state.tab === 'summary') {
    renderSummary(el);
    return;
  }
  renderBreakdown(el);
}

function renderSummary(el) {
  if (state.loading && state.periods.length === 0) {
    el.innerHTML = spinnerCardHtml('Loading…');
    return;
  }
  if (state.periods.length === 0) {
    el.innerHTML = `<div class="card" style="padding:var(--s-6);text-align:center;">
      <div style="font-size:var(--text-sm);color:${state.loadError ? 'var(--c-danger)' : 'var(--c-text-3)'};">${state.loadError ? 'Gagal memuat data BKPM: ' + escapeHtml(state.loadError) : 'Belum ada data BKPM.'}</div>
      ${state.loadError ? '<button type="button" class="btn btn--secondary btn--sm bkpm-page__retry" style="margin-top:var(--s-3);">Coba lagi</button>' : ''}</div>`;
    el.querySelector('.bkpm-page__retry')?.addEventListener('click', loadPeriods);
    return;
  }
  // Nomor halaman (hemat DOM saat triwulan bertambah).
  const totalPages = Math.max(1, Math.ceil(state.periods.length / SUMMARY_PAGE_SIZE));
  if (state.summaryPage > totalPages) state.summaryPage = totalPages;
  const start = (state.summaryPage - 1) * SUMMARY_PAGE_SIZE;
  const pagePeriods = state.periods.slice(start, start + SUMMARY_PAGE_SIZE);
  const rows = pagePeriods.map((p) => `
    <tr>
      <td>${escapeHtml(p.period)}</td>
      ${valueCells(p, true)}
    </tr>`).join('');
  const panel = chartPanel('Total per triwulan', 'Realisasi investasi (Rp triliun)', [
    { color: '#0EA5A4', label: 'Total' },
  ], 260);
  el.innerHTML = '';
  el.appendChild(panel);
  const tableWrap = createEl('div', {}, []);
  tableWrap.innerHTML = `
    <div class="card" style="overflow-x:auto;">
      <table class="table">
        <thead><tr><th>Triwulan</th><th style="text-align:right;">Total (Rp T)</th><th style="text-align:right;">PMA (Rp T)</th><th style="text-align:right;">PMDN (Rp T)</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p style="color:var(--c-text-3);font-size:var(--text-sm);margin-top:var(--s-2);">Menampilkan ${start + 1}–${Math.min(start + SUMMARY_PAGE_SIZE, state.periods.length)} dari ${state.periods.length} triwulan.</p>`;
  // Nomor halaman (pola yang sama dengan Pemantauan Data).
  const pager = createEl('div', { style: { display: 'flex', gap: 'var(--s-2)', alignItems: 'center', marginTop: 'var(--s-3)', flexWrap: 'wrap' } }, []);
  const mkBtn = (label, page, disabled, primary) => {
    const attrs = { class: `btn btn--sm${primary ? ' btn--primary' : ''}` };
    if (disabled) attrs.disabled = '';
    const b = createEl('button', attrs, [label]);
    if (!disabled) b.addEventListener('click', () => {
      state.summaryPage = page;
      renderBody();
      mountChart();
    });
    return b;
  };
  pager.appendChild(mkBtn('‹', state.summaryPage - 1, state.summaryPage <= 1, false));
  for (let p = 1; p <= totalPages; p++) {
    pager.appendChild(mkBtn(String(p), p, false, p === state.summaryPage));
  }
  pager.appendChild(mkBtn('›', state.summaryPage + 1, state.summaryPage >= totalPages, false));
  tableWrap.appendChild(pager);
  const note = createEl('p', { style: { color: 'var(--c-text-3)', fontSize: 'var(--text-sm)', marginTop: 'var(--s-3)' } }, []);
  note.textContent = 'TW1-2024: jumlah baris triwulan ini tidak sebanding dengan triwulan lain (88.294 baris) karena sel-selnya terpecah ke beberapa baris; total investasinya tetap benar.';
  tableWrap.appendChild(note);
  el.appendChild(tableWrap);
}

function renderBreakdown(el) {
  const isCountry = state.tab === 'country';
  if (state.loading && state.items.length === 0) {
    el.innerHTML = spinnerCardHtml('Loading…');
    return;
  }
  if (state.items.length === 0) {
    el.innerHTML = `<div class="card" style="padding:var(--s-6);text-align:center;">
      <div style="font-size:var(--text-sm);color:${state.breakdownError ? 'var(--c-danger)' : 'var(--c-text-3)'};">${state.breakdownError ? 'Gagal memuat rincian: ' + escapeHtml(state.breakdownError) : 'Tidak ada data untuk periode ini.'}</div>
      ${state.breakdownError ? '<button type="button" class="btn btn--secondary btn--sm bkpm-page__retry" style="margin-top:var(--s-3);">Coba lagi</button>' : ''}</div>`;
    el.querySelector('.bkpm-page__retry')?.addEventListener('click', () => loadBreakdown(true));
    return;
  }
  const head = isCountry
    ? `<tr><th>Negara</th><th style="text-align:right;">Total / PMA (Rp T)</th></tr>`
    : `<tr><th>${state.tab === 'sector' ? 'Sektor' : 'Provinsi'}</th><th style="text-align:right;">Total (Rp T)</th><th style="text-align:right;">PMA (Rp T)</th><th style="text-align:right;">PMDN (Rp T)</th></tr>`;
  const rows = state.items.map((r) => `
    <tr>
      <td><div style="font-weight:600;">${escapeHtml(r.key || '—')}</div></td>
      ${valueCells(r, !isCountry)}
    </tr>`).join('');
  const shown = state.items.length;
  const more = (shown < state.total)
    ? `<button type="button" class="btn btn--sm bkpm-page__more">Load more (${fmtPrice(state.total - shown)} remaining)</button>`
    : '';
  const note = isCountry
    ? `<p style="color:var(--c-text-3);font-size:var(--text-sm);margin-top:var(--s-3);">PMA saja — PMDN tidak punya negara asal.</p>`
    : `<p style="color:var(--c-text-3);font-size:var(--text-sm);margin-top:var(--s-3);">Nilai di bawah Rp 0.01 T ditampilkan dalam Rp miliar (M) atau Rp juta (jt).</p>`;
  el.innerHTML = `
    <div class="card" style="overflow-x:auto;">
      <table class="table">
        <thead>${head}</thead>
        <tbody>${rows}</tbody>
      </table>
    </div>${note}${more}`;
  const moreBtn = el.querySelector('.bkpm-page__more');
  if (moreBtn) {
    moreBtn.disabled = state.loading;
    moreBtn.addEventListener('click', () => loadBreakdown(false));
  }
}

function cleanup() {
  state.periodsEpoch++;
  state.breakdownEpoch++;
  state.chartEpoch++;
  state.loading = false;
  clearCharts();
}

/* ─── Export render ─── */
export function render() {
  cleanup(); // batalkan async mount sebelumnya (state modul bersama)
  state.tab = 'summary'; state.period = null; state.periodTo = null;
  state.periods = []; state.latest = null; state.items = [];
  state.total = 0; state.offset = 0; state.summaryPage = 1;
  state.loading = true; state.loadError = ''; state.breakdownError = '';
  const page = createEl('div', { class: 'bkpm-page' });

  const head = createEl('div', { class: 'bkpm-page__head' });
  page.appendChild(head);

  const tabs = createEl('div', { class: 'bkpm-page__tabs', style: { display: 'flex', gap: 'var(--s-2)', margin: 'var(--s-4) 0' } });
  page.appendChild(tabs);

  const period = createEl('div', { class: 'bkpm-page__period', style: { marginBottom: 'var(--s-4)' } });
  page.appendChild(period);

  const body = createEl('div', { class: 'bkpm-page__body' });
  page.appendChild(body);

  rootEl = page;
  refs = { head, tabs, period, body };

  renderHeader();
  renderTabs();
  renderPeriodSelect();
  renderBody();
  loadPeriods();

  page._cleanup = () => {
    cleanup();
    rootEl = null;
    refs = {};
  };

  return page;
}
