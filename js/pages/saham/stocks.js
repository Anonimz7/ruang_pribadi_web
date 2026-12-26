/* pages/stocks.js — Stock Analysis (Anti-Slop, ApexCharts) */
import { $, on, createEl, escapeHtml, safeUrl } from '../../utils/dom.js';
import { icons } from '../../ui/icons.js';
import Api from '../../core/api.js';
import { toast } from '../../ui/toast.js';
import { loadApexCharts, buildBaseOptions, renderChart, destroyChart, normalizeDate, toTs, buildLineChartApex, buildBarChartApex, buildPositionChartApex, createChartPanel } from '../../ui/chart.js';
const chartPanel = createChartPanel('stocks-page');
import { fmtPrice, formatNilaiSingkat, dateLabel, dateLabelYear } from '../../utils/format.js';
import { StockSectorBadge, DelistedBadge, AuditWarningBadge } from '../../ui/stock-widgets.js';
import { StockListItem, StockDataPoint, StockSummary, StockAnalysis } from '../../models/stocks.js';
import { spinnerCardHtml } from '../../ui/loading.js';

/* Kartu info saham khusus halaman ini (fork dari StockInfoCard di
   ui/stock-widgets.js) — memuat seksi Remarks + Riwayat Remarks yang
   hanya ada di halaman analisis saham. */
function StockInfoCardRemarks(stock) {
  const hasSector = !!(stock.sector || stock.primarySector);
  const businessText = stock.detailBisnis || stock.coreBusiness;
  const hasCore = !!(businessText && businessText.length > 0);
  const hasRemarks = !!stock.remarksText;
  if (!hasSector && !hasCore && !hasRemarks && stock.labelDelisted == null) return null;
  const card = createEl('div', { class: 'card', style: { marginTop: 'var(--s-3)', background: 'var(--c-surface-2)' } });
  let html = `<div style="display:flex;align-items:center;gap:var(--s-2);margin-bottom:var(--s-3);">
    <span style="color:var(--c-primary);">${icons['globe']}</span>
    <span style="font-size:var(--text-sm);font-weight:700;">Sector Info</span>
    <span style="margin-left:auto;"></span>
  </div>`;
  if (stock.sector) html += `<div style="display:flex;gap:var(--s-2);margin-bottom:var(--s-1);"><span style="width:120px;flex-shrink:0;font-size:var(--text-sm);font-weight:600;color:var(--c-text-2);">Sector</span><span style="font-size:var(--text-sm);color:var(--c-text);">${escapeHtml(stock.sector)}</span></div>`;
  if (stock.primarySector) html += `<div style="display:flex;gap:var(--s-2);margin-bottom:var(--s-1);"><span style="width:120px;flex-shrink:0;font-size:var(--text-sm);font-weight:600;color:var(--c-text-2);">Primary Sub Sector</span><span style="font-size:var(--text-sm);color:var(--c-text);">${escapeHtml(stock.primarySector)}</span></div>`;
  if (stock.subSector) html += `<div style="display:flex;gap:var(--s-2);margin-bottom:var(--s-1);"><span style="width:120px;flex-shrink:0;font-size:var(--text-sm);font-weight:600;color:var(--c-text-2);">Sub Sector</span><span style="font-size:var(--text-sm);color:var(--c-text);">${escapeHtml(stock.subSector)}</span></div>`;
  if (hasRemarks) {
    html += `<div style="display:flex;gap:var(--s-2);margin-bottom:var(--s-1);"><span style="width:120px;flex-shrink:0;font-size:var(--text-sm);font-weight:600;color:var(--c-text-2);">Remarks</span><span style="font-size:var(--text-sm);color:var(--c-text);">${remarksSegmentsHtml(stock.remarksSegments, stock.remarksText)}</span></div>`;
    html += `<div style="display:flex;gap:var(--s-2);margin-bottom:var(--s-1);">
      <span style="width:120px;flex-shrink:0;"></span>
      <span style="min-width:0;">
        <button type="button" class="stocks-page__remarks-history-btn" aria-expanded="false"
          aria-label="Show remarks change history">
          <span>Remarks History</span>${icons['chevron-right']}
        </button>
        <div class="stocks-page__remarks-history-list" style="display:none;margin-top:var(--s-2);"></div>
      </span>
    </div>`;
  }
  if (stock.sector || stock.subSector) {
    html += `<div style="display:flex;gap:var(--s-1);flex-wrap:wrap;margin-top:var(--s-2);">`;
    if (stock.sector) { const b = StockSectorBadge(stock.sector); if (b) html += b.outerHTML; }
    if (stock.primarySector) { const b = StockSectorBadge(stock.primarySector, true); if (b) html += b.outerHTML; }
    if (stock.subSector && stock.subSector !== stock.primarySector) { const b = StockSectorBadge(stock.subSector, true); if (b) html += b.outerHTML; }
    html += `</div>`;
  }
  const auditBadge = AuditWarningBadge(stock, 'en');
  if (auditBadge) html += `<div style="margin-top:var(--s-2);">${auditBadge.outerHTML}</div>`;
  if (hasCore) {
    html += `<div style="margin-top:var(--s-3);padding-top:var(--s-3);border-top:1px solid var(--c-border);">
      <div style="font-size:var(--text-xs);font-weight:600;color:var(--c-text-2);margin-bottom:var(--s-1);">Business Detail</div>
      <p style="font-size:var(--text-sm);line-height:1.5;color:var(--c-text-2);">${escapeHtml(businessText)}</p>
    </div>`;
    const query = encodeURIComponent(`What is ${stock.ticker} stock (${stock.companyName})?`);
    html += `<a href="${safeUrl(`https://www.google.com/search?udm=50&q=${query}`)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" class="btn btn--secondary stocks-page__learn-btn" style="margin-top:var(--s-3);font-size:var(--text-sm);">Learn about ${escapeHtml(stock.companyName)}</a>`;
  }
  card.innerHTML = html;
  if (hasRemarks) wireRemarksHistory(card, stock.ticker);
  const headSpan = card.querySelector('span:last-child');
  if (headSpan) {
    const badge = DelistedBadge({ labelDelisted: stock.labelDelisted, stockStatus: stock.stockStatus, statusReason: stock.statusReason });
    if (badge) headSpan.appendChild(badge);
  }
  return card;
}

/* ─── Riwayat Remarks (lazy, per ticker, pagination) ─── */
const REMARKS_HISTORY_PAGE = 20; // baris per halaman (total riwayat max ±127)

function escText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Warna potongan remarks: danger = sanksi/pelanggaran berat (merah),
   warning = pelanggaran administratif (oranye), info = teks biasa. */
const REMARKS_TONE_STYLE = {
  danger: 'color:var(--c-danger);font-weight:600;',
  warning: 'color:var(--c-warn);',
};

function remarksSegmentsHtml(segments, fallback) {
  const list = (Array.isArray(segments) ? segments : []).filter((s) => s && s.text);
  if (!list.length) return escText(fallback || '');
  return list.map((s, i) => {
    const style = REMARKS_TONE_STYLE[s.tone];
    const body = style
      ? `<span style="${style}">${escText(s.text)}</span>`
      : escText(s.text);
    return i ? ` · ${body}` : body;
  }).join('');
}

async function fetchRemarksHistory(ticker) {
  if (stockState.remarksHistory[ticker]) return stockState.remarksHistory[ticker];
  const res = await Api.get(`/idx/stocks/${encodeURIComponent(ticker)}/remarks-history`, { limit: 500 });
  stockState.remarksHistory[ticker] = (res && Array.isArray(res.items))
    ? res
    : { ticker, count: 0, items: [] };
  return stockState.remarksHistory[ticker];
}

function renderRemarksHistory(res, start = 0) {
  const all = res.items || [];
  const total = res.count || all.length;
  if (!all.length) {
    return '<div style="font-size:var(--text-xs);color:var(--c-text-2);">No remarks change history yet.</div>';
  }
  const end = Math.min(start + REMARKS_HISTORY_PAGE, all.length);
  let html = all.slice(start, end).map((it) => `
    <div style="display:flex;gap:var(--s-2);font-size:var(--text-xs);margin-bottom:2px;align-items:baseline;">
      <span style="flex-shrink:0;width:76px;color:var(--c-text-2);">${escText(it.date)}</span>
      <span style="color:var(--c-text);min-width:0;">${remarksSegmentsHtml(it.segments, it.text)}</span>
    </div>`).join('');

  if (all.length > REMARKS_HISTORY_PAGE) {
    html += `
      <div class="stocks-page__remarks-history-nav">
        <button type="button" class="stocks-page__remarks-nav-btn" data-nav="prev"${start > 0 ? '' : ' disabled'}>‹ Previous</button>
        <span class="stocks-page__remarks-nav-info">${start + 1}–${end} of ${escapeHtml(total)}</span>
        <button type="button" class="stocks-page__remarks-nav-btn" data-nav="next"${end < all.length ? '' : ' disabled'}>Next ›</button>
      </div>`;
  } else if (total > all.length) {
    // cadangan bila server membatasi jumlah item yang dikirim
    html += `<div style="font-size:var(--text-xs);color:var(--c-text-2);margin-top:var(--s-1);">…showing ${all.length} of ${escapeHtml(total)} changes</div>`;
  }
  return html;
}

function setRemarksHistoryBtn(btn, open) {
  btn.innerHTML = `<span>Remarks History</span>${open ? icons['chevron-down'] : icons['chevron-right']}`;
  btn.setAttribute('aria-expanded', String(open));
  btn.setAttribute('aria-label',
    (open ? 'Hide' : 'Show') + ' remarks change history');
}

function wireRemarksHistory(card, ticker) {
  const btn = card.querySelector('.stocks-page__remarks-history-btn');
  const list = card.querySelector('.stocks-page__remarks-history-list');
  if (!btn || !list) return;
  let res = null;   // data (di-cache di stockState.remarksHistory)
  let start = 0;    // offset halaman aktif

  const tampilkanRemarks = () => { list.innerHTML = res ? renderRemarksHistory(res, start) : ''; };

  // Pagination dikendalikan lewat delegation agar tetap hidup
  // setiap kali isi list diganti (innerHTML).
  list.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]');
    if (!nav || !res) return;
    const count = (res.items || []).length;
    const maxStart = Math.max(0, Math.ceil(count / REMARKS_HISTORY_PAGE) - 1) * REMARKS_HISTORY_PAGE;
    start = nav.dataset.nav === 'next'
      ? Math.min(start + REMARKS_HISTORY_PAGE, maxStart)
      : Math.max(start - REMARKS_HISTORY_PAGE, 0);
    tampilkanRemarks();
    // pertahankan fokus pada tombol navigasi (elemennya diganti tampilkanRemarks)
    const want = nav.dataset.nav;
    const same = list.querySelector(`[data-nav="${want}"]`);
    const alt = list.querySelector('[data-nav]:not([disabled])');
    if (same && !same.disabled) same.focus();
    else if (alt) alt.focus();
  });

  btn.addEventListener('click', async () => {
    const open = btn.getAttribute('aria-expanded') === 'true';
    if (open) {
      setRemarksHistoryBtn(btn, false);
      list.style.display = 'none';
      return;
    }
    setRemarksHistoryBtn(btn, true);
    list.style.display = '';
    if (res) return;
    list.innerHTML = '<div style="font-size:var(--text-xs);color:var(--c-text-2);">Loading history…</div>';
    const epoch = stockState.loadEpoch;
    try {
      res = await fetchRemarksHistory(ticker);
      if (epoch !== stockState.loadEpoch || !stockRootEl) return;
      start = 0;
      tampilkanRemarks();
    } catch (e) {
      if (epoch !== stockState.loadEpoch || !stockRootEl) return;
      console.error('[Stocks] remarks history error:', e);
      res = null;
      list.innerHTML = '<div style="font-size:var(--text-xs);color:var(--c-danger);">Failed to load remarks history. Close and reopen to retry.</div>';
      toast('Failed to load remarks history: ' + (e.message || e), 'danger');
    }
  });
}

/* ─── Constants ─── */
const PERIODS = [30, 60, 90, 180, 365];
const COMPARE_COLORS = ['#00A86B', '#5B8FF9', '#F6903D', '#E86452', '#9270CA', '#5AD8A6', '#6DC8EC', '#F6C022'];

/* ─── Formatters ─── */

function fullDate(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d)) return String(dateStr);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

/* ─── ApexCharts helpers ─── */

function buildForeignChartApex(container, data) {
  const opts = buildBaseOptions({ height: 210, type: 'bar' });
  opts.plotOptions = {
    bar: {
      columnWidth: '55%',
      borderRadius: 0,
      colors: {
        ranges: [
          { from: -Infinity, to: -0.0001, color: '#D94B4B' },
          { from: 0, to: Infinity, color: '#00A86B' },
        ],
      },
    },
  };
  opts.series = [{
    name: 'Net foreign flow',
    data: data.filter(d => d.date && d.netForeign != null).map(d => ({ x: toTs(d.date), y: d.netForeign })),
  }];
  opts.tooltip.y = { formatter: (v) => (v >= 0 ? '+' : '') + formatNilaiSingkat(v) };
  return renderChart(container, opts);
}

function buildOwnershipChartApex(container, series) {
  const opts = buildBaseOptions({ height: 230, type: 'line' });
  opts.colors = ['#E8A33D'];
  opts.stroke.width = 2.5;
  opts.series = [{
    name: 'Foreign ownership (shares)',
    data: series.filter(d => d.date && d.foreign_shares != null).map(d => ({ x: toTs(d.date), y: d.foreign_shares })),
  }];
  opts.tooltip.y = { formatter: (v) => formatNilaiSingkat(v) + ' shares' };
  return renderChart(container, opts);
}

function buildCompareChartApex(container, primaryData, compareData, compareTickers, primaryTicker) {
  const opts = buildBaseOptions({ height: 300, type: 'line' });
  opts.colors = COMPARE_COLORS;
  opts.stroke.width = [2.5, 2, 2, 2, 2, 2, 2, 2];
  opts.yaxis = opts.yaxis || {};
  opts.yaxis.labels = opts.yaxis.labels || {};
  opts.yaxis.labels.formatter = (v) => {
    if (v == null) return '';
    return v.toFixed(1) + '%';
  };

  const validPrimary = primaryData.filter(d => d.close != null);
  const base1 = validPrimary[0]?.close || 1;
  const dateMap = validPrimary.map(d => d.date);

  const series = [{
    name: primaryTicker,
    data: validPrimary.map((d, i) => ({ x: i, y: ((d.close - base1) / base1) * 100 })),
  }];

  compareTickers.forEach((t) => {
    const cd = compareData[t];
    if (!cd || !cd.length) return;
    const validCd = cd.filter(d => d.close != null);
    const base = validCd[0]?.close || 1;
    series.push({
      name: t,
      data: validCd.map((d, i) => ({ x: i, y: ((d.close - base) / base) * 100 })),
    });
  });

  opts.series = series;

  opts.xaxis = opts.xaxis || {};
  opts.xaxis.type = 'numeric';
  opts.xaxis.tickAmount = 5;
  opts.xaxis.labels = {
    formatter: (val) => {
      const idx = Math.round(val);
      if (idx < 0 || idx >= dateMap.length) return '';
      return dateLabel(dateMap[idx]);
    }
  };

  opts.tooltip = opts.tooltip || {};
  opts.tooltip.x = {
    formatter: (val) => {
      const idx = Math.round(val);
      const date = dateMap[idx];
      return date ? fullDate(date) : String(idx);
    }
  };

  return renderChart(container, opts);
}

/* BII Score comparison: plot nilai mentah 0-100 tiap saham (sudah ter-normalisasi per saham di backend) */
function buildCompareBiiChartApex(container, primaryData, compareData, compareTickers, primaryTicker) {
  const opts = buildBaseOptions({ height: 210, type: 'line' });
  opts.colors = COMPARE_COLORS;
  opts.stroke.width = [2.5, 2, 2, 2, 2, 2, 2, 2];
  opts.yaxis = opts.yaxis || {};
  opts.yaxis.min = 0;
  opts.yaxis.max = 100;

  const validPrimary = primaryData.filter(d => d.biiScore != null);
  const dateMap = validPrimary.map(d => d.date);

  const series = [{
    name: primaryTicker,
    data: validPrimary.map((d, i) => ({ x: i, y: d.biiScore })),
  }];

  compareTickers.forEach((t) => {
    const cd = compareData[t];
    if (!cd || !cd.length) return;
    const validCd = cd.filter(d => d.biiScore != null);
    series.push({
      name: t,
      data: validCd.map((d, i) => ({ x: i, y: d.biiScore })),
    });
  });

  opts.series = series;

  opts.xaxis = opts.xaxis || {};
  opts.xaxis.type = 'numeric';
  opts.xaxis.tickAmount = 5;
  opts.xaxis.labels = {
    formatter: (val) => {
      const idx = Math.round(val);
      if (idx < 0 || idx >= dateMap.length) return '';
      return dateLabel(dateMap[idx]);
    }
  };

  opts.tooltip = opts.tooltip || {};
  opts.tooltip.x = {
    formatter: (val) => {
      const idx = Math.round(val);
      const date = dateMap[idx];
      return date ? fullDate(date) : String(idx);
    }
  };

  return renderChart(container, opts);
}

/* ─── State ─── */
const stockState = {
  searchTerm: '', searchResults: [], searching: false,
  selectedTicker: '', days: 30, analysis: null, loading: false, loadEpoch: 0,
  searchEpoch: 0, compareEpoch: 0, chartEpoch: 0,
  foreignPos: null,
  foreignOwn: null,
  foreignAnchor: null,
  foreignTypes: null,
  shareHolders: null,
  financials: null,
  compareMode: false, compareTickers: [], compareData: {}, compareLoading: false,
  searchError: '', loadError: '', partialErrors: [],
  charts: [],
  remarksHistory: {}, // cache riwayat remarks per ticker (diambil sekali)
};

/* ─── API ─── */
async function jalankanPencarian(q) {
  const epoch = ++stockState.searchEpoch;
  if (!q.trim()) {
    stockState.searchResults = [];
    stockState.searchError = '';
    stockState.searching = false;
    renderSearchDropdown();
    return;
  }
  stockState.searching = true;
  stockState.searchError = '';
  renderSearchDropdown();
  try {
    const res = await Api.get('/idx/stocks', { q, limit: 8 });
    if (epoch !== stockState.searchEpoch) return;
    let list = [];
    if (Array.isArray(res)) {
      list = res;
    } else if (res && Array.isArray(res.stocks)) {
      list = res.stocks;
    } else {
      throw new Error('unexpected response (session may have expired)');
    }
    stockState.searchResults = list.map(d => new StockListItem(d));
  } catch (e) {
    if (epoch !== stockState.searchEpoch) return;
    stockState.searchResults = [];
    stockState.searchError = e.message || String(e);
  }
  if (epoch !== stockState.searchEpoch) return;
  stockState.searching = false;
  renderSearchDropdown();
}

async function loadAnalysis(ticker, { keepCompare = false } = {}) {
  const t = String(ticker || '').trim().toUpperCase();
  if (!/^[A-Z0-9.\-]{1,10}$/.test(t)) {
    toast('Enter a valid ticker', 'danger');
    return;
  }
  if (!PERIODS.includes(stockState.days)) stockState.days = 30;
  // Epoch: drop results from loads superseded by navigation or a newer load.
  const epoch = ++stockState.loadEpoch;
  stockState.loading = true; stockState.searchResults = []; stockState.selectedTicker = t;
  stockState.analysis = null;
  stockState.foreignPos = null;
  stockState.foreignOwn = null;
  stockState.foreignAnchor = null;
  stockState.foreignTypes = null;
  stockState.shareHolders = null;
  stockState.financials = null;
  if (!keepCompare) {
    clearCompare();
  } else {
    // Add-compare yang masih jalan hasil-nya dibuang oleh loadEpoch baru;
    // batalkan eksplisit agar indikator loading-nya tidak tertinggal.
    stockState.compareEpoch++;
    stockState.compareLoading = false;
  }
  // Debounce pencarian yang belum meletus (mis. Enter sebelum 300ms) harus
  // mati di sini: timer lama akan memanggil pencarian sebagai epoch baru
  // yang sah dan membuka lagi dropdown di atas analisis.
  clearTimeout(stockState._searchDebounce);
  stockState._searchDebounce = null;
  stockState.searchEpoch++; // hasil pencarian lama tidak boleh membuka lagi
  stockState.searching = false;
  stockState.loadError = '';
  stockState.partialErrors = [];
  renderStatusPencarian();
  const partial = [];
  const optional = (label, p) => p.catch(() => { partial.push(label); return null; });
  const isCurrent = () => epoch === stockState.loadEpoch;
  try {
    const res = await Api.get(`/idx/stocks/${encodeURIComponent(t)}/analysis`, { days: stockState.days });
    if (!isCurrent()) return;
    if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
    stockState.analysis = new StockAnalysis(res);
    const fp = await optional('foreign position', Api.get(`/idx/stocks/${encodeURIComponent(t)}/foreign-position`, { bucket: stockState.days }));
    if (!isCurrent()) return;
    stockState.foreignPos = (fp && (fp.data || fp)) || null;
    const fo = await optional('foreign ownership', Api.get(`/idx/stocks/${encodeURIComponent(t)}/foreign-ownership`));
    if (!isCurrent()) return;
    stockState.foreignOwn = (fo && (fo.data || fo)) || null;
    const fa = await optional('anchored ownership', Api.get(`/idx/stocks/${encodeURIComponent(t)}/foreign-ownership-anchored`));
    if (!isCurrent()) return;
    stockState.foreignAnchor = (fa && (fa.data || fa)) || null;
    const ft = await optional('ownership by type', Api.get(`/idx/stocks/${encodeURIComponent(t)}/ownership-by-type`));
    if (!isCurrent()) return;
    stockState.foreignTypes = (ft && (ft.data || ft)) || null;
    const sh = await optional('share holders', Api.get(`/idx/stocks/${encodeURIComponent(t)}/share-holders`));
    if (!isCurrent()) return;
    stockState.shareHolders = (sh && (sh.data || sh)) || null;
    const fin = await optional('financials', Api.get(`/idx/stocks/${encodeURIComponent(t)}/financials`));
    if (!isCurrent()) return;
    stockState.financials = (fin && (fin.data || fin)) || null;
    stockState.partialErrors = partial;
    for (const ct of [...stockState.compareTickers]) {
      await refreshCompare(ct, epoch);
      if (!isCurrent()) return;
    }
  } catch (e) {
    if (!isCurrent()) return;
    stockState.loadError = e.message || String(e);
    toast('Failed to load analysis: ' + stockState.loadError, 'danger');
    console.error('[Stocks] Analysis error:', e);
  } finally {
    if (epoch === stockState.loadEpoch) {
      stockState.loading = false;
      renderAnalysis();
    }
  }
}

// Token kepemilikan compareLoading: hanya add terakhir yang boleh
// mematikannya di finally, agar finally request basi tidak mematikan
// indikator request baru yang menggantikannya.
let compareAddSeq = 0;

async function addCompare(ticker) {
  const t = ticker.toUpperCase();
  if (stockState.compareTickers.includes(t)) return;
  // compareEpoch naik saat cleanup/ganti ticker/hapus: hasil add yang
  // datang terlambat tidak boleh menghidupkan lagi compare yang dibatalkan.
  const addSeq = ++compareAddSeq;
  const epoch = stockState.compareEpoch;
  const loadEpoch = stockState.loadEpoch;
  const isCurrent = () => epoch === stockState.compareEpoch
    && loadEpoch === stockState.loadEpoch && !!stockRootEl;
  stockState.compareLoading = true;
  renderCompareBar();
  try {
    const res = await Api.get(`/idx/stocks/${encodeURIComponent(t)}/analysis`, { days: stockState.days });
    if (!isCurrent()) return;
    if (!res || typeof res !== 'object') throw new Error('empty response (session may have expired)');
    const analysis = new StockAnalysis(res);
    if (!analysis.data.length) { toast('No data for ' + t, 'warn'); return; }
    if (!stockState.compareTickers.includes(t)) stockState.compareTickers.push(t);
    stockState.compareData[t] = analysis.data.map(d => ({...d}));
    stockState.compareMode = true;
  } catch (e) {
    if (isCurrent()) toast('Failed to compare: ' + (e.message || e), 'danger');
  } finally {
    // Reset juga saat hasil dibuang sebagai basi (removeCompare/loadAnalysis
    // sudah mereset lebih dulu, ini penjaga jalur basi lain), tetapi hanya
    // bila tidak ada add yang lebih baru yang kini memiliki indikatornya.
    if (addSeq === compareAddSeq) stockState.compareLoading = false;
    if (isCurrent()) {
      renderCompareBar(); renderAnalysis();
    } else if (addSeq === compareAddSeq && stockRootEl) {
      renderCompareBar();
    }
  }
}

async function refreshCompare(ticker, loadEpoch = stockState.loadEpoch) {
  const t = ticker.toUpperCase();
  if (!stockState.compareTickers.includes(t)) return;
  const epoch = stockState.compareEpoch;
  try {
    const res = await Api.get(`/idx/stocks/${encodeURIComponent(t)}/analysis`, { days: stockState.days });
    if (epoch !== stockState.compareEpoch || loadEpoch !== stockState.loadEpoch) return;
    if (!stockState.compareTickers.includes(t)) return;
    if (!res || typeof res !== 'object') throw new Error('empty response');
    const analysis = new StockAnalysis(res);
    if (analysis.data.length) stockState.compareData[t] = analysis.data.map(d => ({...d}));
  } catch (e) {
    toast(`Failed to refresh comparison for ${t}: ${e.message || e}`, 'warn');
  }
}

function removeCompare(ticker) {
  // Epoch naik membatalkan add-compare yang masih jalan; indikator
  // loading-nya ikut dimatikan di sini karena finally basi tidak
  // (dan tidak boleh) mengurusnya bila request baru sudah mulai.
  stockState.compareEpoch++;
  stockState.compareLoading = false;
  stockState.compareTickers = stockState.compareTickers.filter(t => t !== ticker);
  delete stockState.compareData[ticker];
  if (!stockState.compareTickers.length) stockState.compareMode = false;
  renderCompareBar(); renderAnalysis();
}

function clearCompare() {
  stockState.compareEpoch++;
  stockState.compareLoading = false;
  stockState.compareTickers = [];
  stockState.compareData = {};
  stockState.compareMode = false;
  if (stockRefs.compareBar) {
    stockRefs.compareBar.remove();
    stockRefs.compareBar = null;
  }
}

/* ─── DOM ─── */
let stockRootEl = null;
let stockRefs = {};

function clearCharts() {
  stockState.charts.forEach(c => destroyChart(c));
  stockState.charts = [];
}

function renderStatusPencarian() {
  renderLoading(); renderSearchDropdown();
}

/* ─── Render: Toolbar (once) ─── */
function renderToolbarOnce() {
  const toolbar = createEl('div', { class: 'stocks-page__toolbar' });
  const row = createEl('div', { style: { position: 'relative', flex: '1 1 300px' } });
  const searchWrap = createEl('div', { class: 'search', style: { width: '100%' } });
  searchWrap.innerHTML = `<span class="search__icon">${icons['search']}</span>`;
  const input = createEl('input', {
    type: 'text', class: 'search__input stocks-page__search-input',
    placeholder: 'Search ticker (BBCA, GOTO...)', value: stockState.searchTerm,
    'aria-label': 'Search stock', autocomplete: 'off',
  });
  on(input, 'input', (e) => {
    stockState.searchTerm = e.target.value;
    clearTimeout(stockState._searchDebounce);
    stockState._searchDebounce = setTimeout(() => jalankanPencarian(stockState.searchTerm), 300);
  });
  on(input, 'keydown', (e) => { if (e.key === 'Enter' && stockState.searchTerm.trim()) loadAnalysis(stockState.searchTerm.trim()); });
  searchWrap.appendChild(input);
  row.appendChild(searchWrap);

  const dropdown = createEl('div', {
    class: 'stocks-page__dropdown',
    style: {
      position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0,
      background: 'var(--c-surface)', border: '1px solid var(--c-border)',
      borderRadius: 'var(--radius)', zIndex: 50, maxHeight: '250px',
      overflow: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.08)', display: 'none',
    }
  });
  row.appendChild(dropdown);
  stockRefs.searchInput = input;
  stockRefs.searchDropdown = dropdown;
  toolbar.appendChild(row);

  const chips = createEl('div', {
    class: 'stocks-page__periods',
    style: { display: 'flex', gap: 'var(--s-1)', flexWrap: 'wrap', marginTop: 'var(--s-3)' }
  });
  PERIODS.forEach(d => {
    const chip = createEl('button', {
      class: `btn btn--sm stocks-page__chip ${stockState.days === d ? 'stocks-page__chip--active' : ''}`,
      style: {
        padding: 'var(--s-1) var(--s-3)', fontSize: 'var(--text-xs)', fontWeight: 600,
        borderRadius: '16px', border: '1px solid var(--c-border)',
        background: stockState.days === d ? 'var(--c-accent)' : 'transparent',
        color: stockState.days === d ? '#fff' : 'var(--c-text-2)',
      }
    });
    chip.textContent = d + 'D';
    on(chip, 'click', () => { stockState.days = d; updatePeriodChips(); if (stockState.selectedTicker) loadAnalysis(stockState.selectedTicker, { keepCompare: true }); });
    chips.appendChild(chip);
  });
  stockRefs.periodChips = chips;
  toolbar.appendChild(chips);
  stockRootEl.appendChild(toolbar);
}

function updatePeriodChips() {
  if (!stockRefs.periodChips) return;
  Array.from(stockRefs.periodChips.children).forEach((chip, i) => {
    const d = PERIODS[i];
    const active = stockState.days === d;
    chip.style.background = active ? 'var(--c-accent)' : 'transparent';
    chip.style.color = active ? '#fff' : 'var(--c-text-2)';
    chip.classList.toggle('stocks-page__chip--active', active);
  });
}

/* ─── Render: Search dropdown ─── */
function renderSearchDropdown() {
  const dd = stockRefs.searchDropdown;
  if (!dd) return;
  if (stockState.searching) {
    dd.style.display = 'block';
    dd.innerHTML = `<div style="padding:var(--s-4);text-align:center;font-size:var(--text-sm);color:var(--c-text-3);">Searching…</div>`;
    return;
  }
  if (stockState.searchError) {
    dd.style.display = 'block';
    dd.innerHTML = `<div style="padding:var(--s-4);text-align:center;font-size:var(--text-sm);color:var(--c-danger);">Search failed: ${escapeHtml(stockState.searchError)}</div>`;
    return;
  }
  if (!stockState.searchResults.length) {
    if (stockState.searchTerm.trim()) {
      dd.style.display = 'block';
      dd.innerHTML = '<div style="padding:var(--s-4);text-align:center;font-size:var(--text-sm);color:var(--c-text-3);">No results</div>';
    } else { dd.style.display = 'none'; dd.innerHTML = ''; }
    return;
  }
  dd.style.display = 'block';
  dd.innerHTML = stockState.searchResults.map(s => {
    const sectorBadge = s.sector ? StockSectorBadge(s.sector, true) : null;
    const delistedBadge = s.isDelisted || s.isBlacklisted
      ? DelistedBadge({ labelDelisted: s.labelDelisted, stockStatus: s.stockStatus, statusReason: s.statusReason, small: true })
      : null;
    return `
      <div class="stocks-page__result-item" data-ticker="${escapeHtml(s.ticker)}" style="padding:var(--s-2) var(--s-3);cursor:pointer;display:flex;align-items:center;gap:var(--s-2);border-bottom:1px solid var(--c-border);" onmouseover="this.style.background='var(--c-surface-2)'" onmouseout="this.style.background='transparent'">
        <span style="color:var(--c-accent);flex-shrink:0;">${icons['trending-up']}</span>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:var(--s-1);flex-wrap:wrap;">
            <span style="font-weight:600;font-size:var(--text-sm);">${escapeHtml(s.ticker)}</span>
            ${sectorBadge ? sectorBadge.outerHTML : ''}
            ${delistedBadge ? delistedBadge.outerHTML : ''}
          </div>
          <div style="font-size:var(--text-xs);color:var(--c-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.companyName)}</div>
        </div>
      </div>`;
  }).join('');
  dd.querySelectorAll('.stocks-page__result-item').forEach(item => {
    on(item, 'click', () => { stockState.searchTerm = item.dataset.ticker; stockRefs.searchInput.value = item.dataset.ticker; loadAnalysis(item.dataset.ticker); });
  });
}

/* ─── Render: Compare bar ─── */
function renderCompareBar() {
  if (!stockRootEl) return;
  let el = stockRefs.compareBar;
  if (!stockState.analysis) { if (el) { el.remove(); stockRefs.compareBar = null; } return; }
  if (!el) {
    el = createEl('div', { class: 'stocks-page__compare-bar', style: { marginTop: 'var(--s-3)' } });
    stockRefs.compareBar = el;
    stockRootEl.insertBefore(el, stockRefs.analysisContainer || null);
  }
  let html = `<div style="display:flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;">
    <span style="font-size:var(--text-xs);font-weight:600;color:var(--c-text-3);display:flex;align-items:center;gap:var(--s-1);">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 3h3v3h-3zM8 3h3v3H8zM5 8h14v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V8zM12 12v4"/></svg>
      Compare
    </span>
    <button class="btn btn--secondary btn--sm stocks-page__add-compare" style="padding:var(--s-1) var(--s-2);font-size:var(--text-xs);">${icons['plus']} Add</button>
  </div>`;
  if (stockState.compareTickers.length) {
    html += `<div style="display:flex;gap:var(--s-1);flex-wrap:wrap;margin-top:var(--s-2);">`;
    html += `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;background:${COMPARE_COLORS[0]}1A;border:1px solid ${COMPARE_COLORS[0]}66;border-radius:16px;font-size:var(--text-xs);font-weight:600;color:${COMPARE_COLORS[0]};"><span style="width:8px;height:8px;border-radius:50%;background:${COMPARE_COLORS[0]};display:inline-block;"></span>${escapeHtml(stockState.analysis.ticker)}</span>`;
    stockState.compareTickers.forEach((t, i) => {
      const c = COMPARE_COLORS[(i + 1) % COMPARE_COLORS.length];
      html += `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;background:${c}1A;border:1px solid ${c}66;border-radius:16px;font-size:var(--text-xs);font-weight:600;color:${c};"><span style="width:8px;height:8px;border-radius:50%;background:${c};display:inline-block;"></span>${escapeHtml(t)}<button class="btn btn--ghost btn--sm stocks-page__remove-compare" data-ticker="${escapeHtml(t)}" style="padding:0;width:16px;height:16px;min-width:16px;min-height:16px;color:var(--c-text-3);margin-left:2px;" aria-label="Remove ${escapeHtml(t)}">${icons['x']}</button></span>`;
    });
    html += `</div>`;
  }
  if (stockState.compareLoading) html += `<div style="margin-top:var(--s-2);font-size:var(--text-xs);color:var(--c-text-3);">Loading comparison data…</div>`;
  el.innerHTML = html;
  const addBtn = el.querySelector('.stocks-page__add-compare');
  if (addBtn) on(addBtn, 'click', showCompareModal);
  el.querySelectorAll('.stocks-page__remove-compare').forEach(btn => {
    on(btn, 'click', (e) => { e.stopPropagation(); removeCompare(btn.dataset.ticker); });
  });
}

/* ─── Compare modal ─── */
let closeCompareModal = null;

function showCompareModal() {
  if (document.querySelector('.stocks-page__compare-modal')) return;
  const overlay = createEl('div', {
    class: 'stocks-page__compare-modal',
    role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add Stock to Compare',
  });
  const sheet = createEl('div', { class: 'stocks-page__compare-sheet' });
  sheet.innerHTML = `
    <div class="stocks-page__compare-handle"></div>
    <div class="stocks-page__compare-head">
      <h3>Add Stock to Compare</h3>
      <button type="button" class="btn btn--ghost stocks-page__compare-close" aria-label="Close">${icons['x']}</button>
    </div>
    <div class="search stocks-page__compare-search"><span class="search__icon">${icons['search']}</span><input type="text" class="search__input stocks-page__compare-input" placeholder="Search ticker (BBCA, GOTO...)" autofocus></div>
    <div class="stocks-page__compare-results"></div>
  `;
  overlay.appendChild(sheet);
  document.body.appendChild(overlay);
  let modalEpoch = 0;
  const tanganiTombolModalBandingkan = (e) => { if (e.key === 'Escape') tutupModalBandingkan(); };
  const tutupModalBandingkan = () => {
    modalEpoch++;
    clearTimeout(stockState._compareDebounce);
    document.removeEventListener('keydown', tanganiTombolModalBandingkan);
    overlay.remove();
    if (closeCompareModal === tutupModalBandingkan) closeCompareModal = null;
  };
  closeCompareModal = tutupModalBandingkan;
  document.addEventListener('keydown', tanganiTombolModalBandingkan);
  const closeBtn = sheet.querySelector('.stocks-page__compare-close');
  if (closeBtn) on(closeBtn, 'click', tutupModalBandingkan);
  overlay.onclick = (e) => { if (e.target === overlay) tutupModalBandingkan(); };
  const input = sheet.querySelector('.stocks-page__compare-input');
  const resultsEl = sheet.querySelector('.stocks-page__compare-results');
  on(input, 'input', (e) => {
    const q = e.target.value;
    const epoch = ++modalEpoch;
    if (!q.trim()) { resultsEl.innerHTML = ''; return; }
    resultsEl.innerHTML = '<div style="padding:var(--s-4);text-align:center;color:var(--c-text-3);font-size:var(--text-sm);">Searching…</div>';
    clearTimeout(stockState._compareDebounce);
    stockState._compareDebounce = setTimeout(async () => {
      try {
        const res = await Api.get('/idx/stocks', { q, limit: 8 });
        if (epoch !== modalEpoch) return;
        if (!Array.isArray(res) && !Array.isArray(res?.stocks)) throw new Error('unexpected response');
        let list = Array.isArray(res) ? res : res.stocks;
        const items = list.map(d => new StockListItem(d));
        if (!items.length) { resultsEl.innerHTML = '<div style="padding:var(--s-4);text-align:center;color:var(--c-text-3);font-size:var(--text-sm);">No results</div>'; return; }
        resultsEl.innerHTML = items.map(s => {
          const already = stockState.compareTickers.includes(s.ticker.toUpperCase());
          const sectorBadge = s.sector ? StockSectorBadge(s.sector, true) : null;
          return `<div class="stocks-page__compare-item" data-ticker="${escapeHtml(s.ticker)}" style="padding:var(--s-2) var(--s-3);cursor:pointer;display:flex;align-items:center;gap:var(--s-2);border-bottom:1px solid var(--c-border);opacity:${already ? 0.5 : 1};pointer-events:${already ? 'none' : 'auto'};" onmouseover="this.style.background='var(--c-surface-2)'" onmouseout="this.style.background='transparent'">
            <span style="color:${already ? 'var(--c-accent)' : 'var(--c-text-3)'};flex-shrink:0;">${already ? icons['check'] : icons['plus']}</span>
            <div style="flex:1;min-width:0;">
              <div style="display:flex;align-items:center;gap:var(--s-1);flex-wrap:wrap;"><span style="font-weight:600;font-size:var(--text-sm);">${escapeHtml(s.ticker)}</span>${sectorBadge ? sectorBadge.outerHTML : ''}</div>
              <div style="font-size:var(--text-xs);color:var(--c-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.companyName)}</div>
            </div>
          </div>`;
        }).join('');
        resultsEl.querySelectorAll('.stocks-page__compare-item').forEach(item => {
          on(item, 'click', () => { addCompare(item.dataset.ticker); tutupModalBandingkan(); });
        });
      } catch (_) {
        if (epoch !== modalEpoch) return;
        resultsEl.innerHTML = '<div style="padding:var(--s-4);text-align:center;color:var(--c-danger);font-size:var(--text-sm);">Search failed</div>';
      }
    }, 300);
  });
  input.focus();
}

/* ─── Render: Loading ─── */
function renderLoading() {
  if (!stockRootEl) return;
  let el = stockRefs.analysisContainer;
  if (!el) {
    el = createEl('div', { class: 'stocks-page__analysis' });
    stockRefs.analysisContainer = el;
    stockRootEl.appendChild(el);
  }
  el.innerHTML = spinnerCardHtml('Loading analysis…', { marginTop: true });
  clearCharts();
}

/* ─── Render: Analysis ─── */
function renderAnalysis() {
  if (!stockRootEl) return;
  let el = stockRefs.analysisContainer;
  if (!el) {
    el = createEl('div', { class: 'stocks-page__analysis' });
    stockRefs.analysisContainer = el;
    stockRootEl.appendChild(el);
  }
  if (!stockState.analysis) {
    el.innerHTML = `<div class="card" style="padding:var(--s-6);text-align:center;margin-top:var(--s-4);">
      <div style="font-size:var(--text-sm);color:${stockState.loadError ? 'var(--c-danger)' : 'var(--c-text-3)'};">${stockState.loadError ? 'Failed to load analysis: ' + escapeHtml(stockState.loadError) : 'Search for a stock to see its analysis'}</div>
      ${stockState.loadError && stockState.selectedTicker ? '<button type="button" class="btn btn--secondary btn--sm stocks-page__retry" style="margin-top:var(--s-3);">Retry</button>' : ''}
    </div>`;
    el.querySelector('.stocks-page__retry')?.addEventListener('click', () => loadAnalysis(stockState.selectedTicker));
    clearCharts();
    if (stockRefs.compareBar) { stockRefs.compareBar.remove(); stockRefs.compareBar = null; }
    return;
  }
  const a = stockState.analysis;
  const s = a.summary;
  const data = a.data;
  const rawData = data.map(d => ({
    date: d.date, close: d.close, open: d.open, high: d.high, low: d.low,
    volume: d.volume, value: d.value, frequency: d.frequency,
    foreignBuy: d.foreignBuy, foreignSell: d.foreignSell,
    nonRegValue: d.nonRegValue, nonRegFreq: d.nonRegFreq,
    netForeign: d.netForeign, atv: d.atv, biiScore: d.biiScore,
    prevPrice: d.prevPrice, change: d.change,
  }));

  el.innerHTML = '';
  if (stockState.partialErrors.length) {
    el.appendChild(createEl('div', { class: 'card', style: { padding: 'var(--s-3)', marginTop: 'var(--s-4)', color: 'var(--c-warn)', fontSize: 'var(--text-sm)' } },
      [`Some sections failed to load (${stockState.partialErrors.join(', ')}) and are missing below — this does not mean there is no data.`]));
  }

  // Header
  const header = createEl('div', { class: 'card', style: { marginTop: 'var(--s-4)' } });
  const changeColor = s.priceChangePct >= 0 ? 'var(--c-accent)' : 'var(--c-danger)';
  const changeSign = s.priceChangePct >= 0 ? '+' : '';
  header.innerHTML = `
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:var(--s-3);flex-wrap:wrap;">
      <div style="flex:1;min-width:0;">
        <div style="display:flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;margin-bottom:var(--s-1);">
          <span style="font-size:var(--text-xl);font-weight:700;">${escapeHtml(a.ticker)}</span>
          <span id="stock-header-badge"></span>
        </div>
        <div style="font-size:var(--text-sm);color:var(--c-text-2);">${escapeHtml(a.companyName)}</div>
      </div>
      <div style="text-align:right;flex-shrink:0;">
        <div style="font-size:var(--text-lg);font-weight:700;">Rp ${fmtPrice(s.latestPrice)}</div>
        <div style="color:${changeColor};font-weight:500;font-size:var(--text-sm);">${changeSign}${s.priceChangePct.toFixed(1)}%</div>
      </div>
    </div>`;
  const badgeSlot = header.querySelector('#stock-header-badge');
  const delistedBadge = DelistedBadge({ labelDelisted: a.labelDelisted, stockStatus: a.stockStatus, statusReason: a.statusReason });
  if (delistedBadge && badgeSlot) badgeSlot.appendChild(delistedBadge);
  el.appendChild(header);

  // Info Card
  const infoCard = StockInfoCardRemarks(a);
  if (infoCard) el.appendChild(infoCard);

  // Metrics
  const metrics = createEl('div', { style: { marginTop: 'var(--s-3)' } });
  metrics.innerHTML = `
    <div style="display:flex;gap:var(--s-2);flex-wrap:wrap;margin-bottom:var(--s-2);">
      ${metricCard('BII Score', s.latestBiiScore.toFixed(1), '#9270CA')}
      ${metricCard('Foreign %', s.foreignDominationPct.toFixed(1) + '%', '#5B8FF9')}
      ${metricCard('Net foreign flow', formatNilaiSingkat(s.totalNetForeign), '#00A86B')}
    </div>
    <div style="display:flex;gap:var(--s-2);flex-wrap:wrap;">
      ${metricCard('Total Value', formatNilaiSingkat(s.totalValue), '#F6903D')}
      ${metricCard('Total Vol', formatNilaiSingkat(s.totalVolume), '#6DC8EC')}
      ${metricCard('Avg BII', s.avgBiiScore == null || !Number.isFinite(Number(s.avgBiiScore)) ? '-' : Number(s.avgBiiScore).toFixed(1), '#7B61FF')}
    </div>`;
  el.appendChild(metrics);

  renderCompareBar();

  // Charts
  if (rawData.length > 0) {
    const chartsWrap = createEl('div', { class: 'stocks-page__charts', style: { marginTop: 'var(--s-5)' } });
    if (stockState.compareMode && stockState.compareTickers.length > 0) {
      const compareLegend = [{ label: a.ticker, color: COMPARE_COLORS[0] }, ...stockState.compareTickers.map((t, i) => ({ label: t, color: COMPARE_COLORS[(i + 1) % COMPARE_COLORS.length] }))];
      chartsWrap.appendChild(chartPanel('Price Comparison (Normalized)', 'Percentage change from the first day', compareLegend, 300));
      chartsWrap.appendChild(chartPanel('BII Score Comparison', 'Accumulation score (0-100), relative per stock', compareLegend, 210));
    } else {
      chartsWrap.appendChild(chartPanel('Price Movement', 'Daily closing price', [{ label: 'Closing price', color: '#00A86B' }], 270));
    }
    chartsWrap.appendChild(chartPanel('Total Transaction Value', 'Regular value per day', [{ label: 'Transaction value', color: '#F6903D' }], 200));
    chartsWrap.appendChild(chartPanel('Trading Volume', 'Lots traded', [{ label: 'Volume', color: '#6DC8EC' }], 200));
    chartsWrap.appendChild(chartPanel('Foreign Flow', 'Net foreign buy / sell', [{ label: 'Net buy', color: '#00A86B' }, { label: 'Net sell', color: '#D94B4B' }], 210));
    const fp = stockState.foreignPos;
    if (fp && fp.series && fp.series.length) {
      chartsWrap.appendChild(chartPanel('Cumulative Foreign Position', `Cumulative net foreign since ${fp.data_start} · each point = ${fp.bucket_days}-day accumulation`, [{ label: 'Position', color: '#0EA5A4' }], 230));
      chartsWrap.appendChild(buildPositionStats(fp));
    }
    const fo = stockState.foreignOwn;
    if (fo && fo.series && fo.series.length) {
      const fa = stockState.foreignAnchor;
      const sub = fa && fa.series && fa.series.length
        ? `Daily estimate (shares) anchored to official KSEI snapshots · last anchor ${fa.last_anchor ? fa.last_anchor.date : '-'}`
        : `Official monthly KSEI snapshots since ${fo.data_start} · absolute in shares`;
      chartsWrap.appendChild(chartPanel('Foreign Ownership (KSEI)', sub, [{ label: 'Foreign shares', color: '#E8A33D' }], 230));
      chartsWrap.appendChild(buildOwnershipStats(fo, fa));
      const ft = stockState.foreignTypes;
      if (ft && ft.series && ft.series.length) chartsWrap.appendChild(buildByTypeSection(ft));
    }
    const sh = stockState.shareHolders;
    if (sh && sh.holders && sh.holders.length) chartsWrap.appendChild(buildShareHoldersSection(sh));
    chartsWrap.appendChild(chartPanel('BII Score (Buying Intensity Index)', 'Accumulation score', [{ label: 'BII Score', color: '#7B61FF' }], 210));
    chartsWrap.appendChild(chartPanel('ATV (Avg Transaction Value)', 'Average transaction size', [{ label: 'ATV', color: '#9270CA' }], 200));
    chartsWrap.appendChild(chartPanel('Nego Value (Non-Regular)', 'Negotiated transactions', [{ label: 'Nego Value', color: '#F6C022' }], 200));
    chartsWrap.appendChild(chartPanel('Nego Frequency', 'Negotiated transactions per day', [{ label: 'Nego Freq', color: '#90A4AE' }], 180));
    chartsWrap.appendChild(buildSummaryTable(rawData));
    const fin = stockState.financials;
    if (fin && fin.periods && fin.periods.length) chartsWrap.appendChild(buildFinancialSection(fin));
    el.appendChild(chartsWrap);
    const chartEpoch = ++stockState.chartEpoch;
    const rootEl = stockRootEl;
    requestAnimationFrame(() => {
      if (chartEpoch === stockState.chartEpoch && stockRootEl === rootEl) mountCharts(rawData);
    });
  }
}

function metricCard(label, value, color) {
  return `<div style="flex:1 1 100px;min-width:100px;padding:var(--s-3);background:${color}1A;border:1px solid ${color}4D;border-radius:var(--radius);text-align:center;">
    <div style="color:${color};font-size:var(--text-md);font-weight:700;">${escapeHtml(value)}</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin-top:2px;">${escapeHtml(label)}</div>
  </div>`;
}

async function mountCharts(rawData) {
  if (!stockRootEl) return;
  const epoch = ++stockState.chartEpoch;
  const rootEl = stockRootEl;
  clearCharts();
  try {
    await loadApexCharts();
  } catch (e) {
    if (epoch !== stockState.chartEpoch || stockRootEl !== rootEl) return;
    console.error('[Stocks] Failed to load chart library:', e);
    rootEl.querySelectorAll('.stocks-page__chart').forEach(c => {
      c.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--c-text-3);font-size:var(--text-sm);">
        <span style="margin-right:var(--s-2);">${icons['alert-circle']}</span> Failed to load chart library
      </div>`;
    });
    return;
  }

  if (epoch !== stockState.chartEpoch || stockRootEl !== rootEl) return;
  const containers = rootEl.querySelectorAll('.stocks-page__chart');
  if (!containers.length) return;

  const normData = rawData.map(d => ({...d, date: normalizeDate(d.date)}));

  containers.forEach((container) => {
    const type = container.dataset.chartType;
    let chart = null;
    try {
      if (type === 'Price Movement') {
        chart = buildLineChartApex(container, normData, '#00A86B', { height: 270, name: 'Closing Price' });
      } else if (type === 'Price Comparison (Normalized)') {
        chart = buildCompareChartApex(container, normData, stockState.compareData, stockState.compareTickers, stockState.analysis.ticker);
      } else if (type === 'BII Score Comparison') {
        chart = buildCompareBiiChartApex(container, normData, stockState.compareData, stockState.compareTickers, stockState.analysis.ticker);
      } else if (type === 'Total Transaction Value') {
        chart = buildBarChartApex(container, normData.map(d => ({ time: d.date, value: d.value })), '#F6903D', { timeKey: 'time' });
      } else if (type === 'Trading Volume') {
        chart = buildBarChartApex(container, normData.map(d => ({ time: d.date, value: d.volume })), '#6DC8EC', { timeKey: 'time' });
      } else if (type === 'Foreign Flow') {
        chart = buildForeignChartApex(container, normData);
      } else if (type === 'Cumulative Foreign Position') {
        chart = stockState.foreignPos && stockState.foreignPos.series ? buildPositionChartApex(container, stockState.foreignPos.series) : null;
      } else if (type === 'Foreign Ownership (KSEI)') {
        const fa = stockState.foreignAnchor;
        chart = fa && fa.series && fa.series.length
          ? buildOwnershipChartApex(container, fa.series.map(p => ({ date: p.date, foreign_shares: p.shares })))
          : (stockState.foreignOwn && stockState.foreignOwn.series ? buildOwnershipChartApex(container, stockState.foreignOwn.series) : null);
      } else if (type === 'BII Score (Buying Intensity Index)') {
        chart = buildLineChartApex(container, normData.map(d => ({ time: d.date, close: d.biiScore })), '#7B61FF', { timeKey: 'time' });
      } else if (type === 'ATV (Avg Transaction Value)') {
        chart = buildBarChartApex(container, normData.map(d => ({ time: d.date, value: d.atv })), '#9270CA', { timeKey: 'time' });
      } else if (type === 'Nego Value (Non-Regular)') {
        chart = buildBarChartApex(container, normData.map(d => ({ time: d.date, value: d.nonRegValue })), '#F6C022', { timeKey: 'time' });
      } else if (type === 'Profit & Revenue Trend (Quarterly)') {
        chart = stockState.financials ? buildProfitTrendChartApex(container, stockState.financials) : null;
      } else if (type === 'Historical Valuation (PER & P/B)') {
        chart = stockState.financials ? buildValuationChartApex(container, stockState.financials) : null;
      } else if (type === 'Nego Frequency') {
        chart = buildBarChartApex(container, normData.map(d => ({ time: d.date, value: d.nonRegFreq })), '#90A4AE', { timeKey: 'time' });
      }
      if (chart) stockState.charts.push(chart);
    } catch (e) {
      console.error(`[Stocks] Chart "${type}" failed:`, e);
      container.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--c-text-3);font-size:var(--text-sm);">
        <span style="margin-right:var(--s-2);">${icons['alert-circle']}</span> Chart error
      </div>`;
    }
  });
}

function buildPositionStats(fp) {
  const wrap = createEl('div', { style: { marginBottom: 'var(--s-6)' } });
  const rangePct = fp.range_position_pct != null ? fp.range_position_pct.toFixed(1) + '%' : '-';
  const kotakStatistikHtml = (label, value, color) => `<div style="flex:1 1 110px;min-width:110px;padding:var(--s-3);background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--radius);text-align:center;">
    <div style="color:${color};font-size:var(--text-md);font-weight:700;">${value}</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin-top:2px;">${escapeHtml(label)}</div></div>`;
  const warnaArah = (v) => v >= 0 ? '#00A86B' : '#D94B4B';
  const netHtml = `<span style="color:${warnaArah(fp.net_30d)};">${formatNilaiSingkat(fp.net_30d)}</span> / <span style="color:${warnaArah(fp.net_90d)};">${formatNilaiSingkat(fp.net_90d)}</span>`;
  wrap.innerHTML = `
    <div style="font-size:var(--text-md);font-weight:700;margin-bottom:var(--s-3);">Cumulative foreign position</div>
    <div style="display:flex;gap:var(--s-2);flex-wrap:wrap;">
      ${kotakStatistikHtml('Highest · ' + dateLabelYear(fp.peak_date), formatNilaiSingkat(fp.peak), '#00A86B')}
      ${kotakStatistikHtml('Lowest · ' + dateLabelYear(fp.trough_date), formatNilaiSingkat(fp.trough), '#D94B4B')}
      ${kotakStatistikHtml('Now', formatNilaiSingkat(fp.current), fp.current >= 0 ? '#00A86B' : '#D94B4B')}
      ${kotakStatistikHtml('Position in range', rangePct, '#F2B705')}
      ${kotakStatistikHtml('Net sell since peak', formatNilaiSingkat(fp.distance_from_peak), '#90A4AE')}
      ${kotakStatistikHtml('Net 30 / 90 days', netHtml, 'inherit')}
    </div>`;
  return wrap;
}

function buildOwnershipStats(fo, fa) {
  const wrap = createEl('div', { style: { marginBottom: 'var(--s-6)' } });
  const cur = fo.current || {};
  const warnaArah = (v) => v == null ? 'inherit' : (v >= 0 ? '#00A86B' : '#D94B4B');
  const formatBertanda = (v) => v == null ? '-' : (v >= 0 ? '+' : '') + formatNilaiSingkat(v);
  const deltaHtml = `<span style="color:${warnaArah(fo.change_3m_shares)};">${formatBertanda(fo.change_3m_shares)}</span> / <span style="color:${warnaArah(fo.change_12m_shares)};">${formatBertanda(fo.change_12m_shares)}</span>`;
  const cal = fa && fa.calibration;
  const badgeMap = { 'BERSIH': ['Flow verified by KSEI', '#00A86B'], 'BOCOR': ['Off-market movements present', '#D94B4B'], 'DATA-TIPIS': ['Thin calibration data', '#8A8F98'] };
  const bm = cal ? (badgeMap[cal.kelas] || ['Calibration: ' + cal.kelas, '#8A8F98']) : null;
  const badge = bm ? `<span style="display:inline-block;margin-left:var(--s-2);padding:2px 8px;border:1px solid ${bm[1]};color:${bm[1]};border-radius:999px;font-size:var(--text-xs);font-weight:600;vertical-align:middle;">${escapeHtml(bm[0])}</span>` +
    (cal.flow_vs_delta_pct != null ? `<span style="font-size:var(--text-xs);color:var(--c-text-3);margin-left:var(--s-1);">flow captures ${escapeHtml(cal.flow_vs_delta_pct)}% of the official change</span>` : '') : '';
  const kotakStatistikHtml = (label, value, color) => `<div style="flex:1 1 110px;min-width:110px;padding:var(--s-3);background:var(--c-surface);border:1px solid var(--c-border);border-radius:var(--radius);text-align:center;">
    <div style="color:${color};font-size:var(--text-md);font-weight:700;">${value}</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin-top:2px;">${escapeHtml(label)}</div></div>`;
  wrap.innerHTML = `
    <div style="font-size:var(--text-md);font-weight:700;margin-bottom:var(--s-3);">OFFICIAL FOREIGN OWNERSHIP (KSEI)${badge}</div>
    <div style="display:flex;gap:var(--s-2);flex-wrap:wrap;">
      ${kotakStatistikHtml('Now · ' + dateLabelYear(cur.date), formatNilaiSingkat(cur.foreign_shares) + ' shares', '#E8A33D')}
      ${fa && fa.estimate ? kotakStatistikHtml('Estimate ' + dateLabelYear(fa.estimate.date) + ' · anchor ' + dateLabelYear(fa.last_anchor && fa.last_anchor.date), formatNilaiSingkat(fa.estimate.shares) + ' shares', '#E8A33D') : ''}
      ${kotakStatistikHtml('% of total shares · classified ' + (cur.foreign_pct_classified != null ? cur.foreign_pct_classified.toFixed(1) + '%' : '-'), cur.foreign_pct_total != null ? cur.foreign_pct_total.toFixed(1) + '%' : '-', '#5B8FF9')}
      ${kotakStatistikHtml('Foreign value', formatNilaiSingkat(cur.foreign_value), '#00A86B')}
      ${kotakStatistikHtml('Highest · ' + dateLabelYear(fo.peak && fo.peak.date), formatNilaiSingkat(fo.peak && fo.peak.foreign_shares) + ' shares', '#00A86B')}
      ${kotakStatistikHtml('Lowest · ' + dateLabelYear(fo.trough && fo.trough.date), formatNilaiSingkat(fo.trough && fo.trough.foreign_shares) + ' shares', '#D94B4B')}
      ${kotakStatistikHtml('Δ 3 mo / 12 mo (shares)', deltaHtml, 'inherit')}
    </div>`;
  return wrap;
}

const GOLONGAN_LABELS = { IS: 'Insurance', CP: 'Corporate', PF: 'Pension Fund', IB: 'Investment Bank', ID: 'Individual', MF: 'Mutual Fund', SC: 'Securities', FD: 'Foundation', OT: 'Others' };
const GOLONGAN_COLORS = { IS: '#5B8FF9', CP: '#F6903D', PF: '#9270CA', IB: '#6DC8EC', ID: '#00A86B', MF: '#E8A33D', SC: '#F2D13D', FD: '#7FB3D5', OT: '#9AA5B1' };
const GOLONGAN_ORDER = ['MF', 'PF', 'OT', 'IB', 'IS', 'CP', 'SC', 'ID', 'FD'];

function buildByTypeSectionHtml(ft) {
  const series = ft.series || [];
  const last = series[series.length - 1];
  const first = series[0];
  const formatBertanda = (v) => v == null ? '-' : (v >= 0 ? '+' : '') + formatNilaiSingkat(v);

  // Komposisi asing per snapshot: kolom tumpuk 100% per snapshot.
  const kolom = series.map(snap => {
    const segs = GOLONGAN_ORDER.map(code => {
      const pct = (snap.foreign_pct || {})[code] || 0;
      return pct > 0 ? `<div style="height:${pct}%;background:${GOLONGAN_COLORS[code]};" title="${escapeHtml(snap.date)} · ${GOLONGAN_LABELS[code]} ${pct.toFixed(1)}%"></div>` : '';
    }).join('');
    return `<div style="flex:1 1 0;min-width:3px;display:flex;flex-direction:column-reverse;height:100%;background:var(--c-surface-2);border-radius:2px;overflow:hidden;">${segs}</div>`;
  }).join('');
  const legenda = GOLONGAN_ORDER
    .map(code => ({ code, pct: (last.foreign_pct || {})[code] || 0 }))
    .filter(x => x.pct >= 0.05)
    .sort((a, b) => b.pct - a.pct)
    .map(x => `<span style="font-size:var(--text-xs);color:var(--c-text-2);"><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${GOLONGAN_COLORS[x.code]};margin-right:5px;"></span>${GOLONGAN_LABELS[x.code]} ${x.pct.toFixed(1)}%</span>`)
    .join('');

  // Komposisi lokal terakhir (kelompok) + irisan tak-terklasifikasi.
  const lp = last.local_pct || {};
  const grupLokal = [
    ['Corporate', lp.CP || 0], ['Retail', lp.ID || 0],
    ['Fund institutions', (lp.MF || 0) + (lp.PF || 0) + (lp.IS || 0)],
    ['Others', (lp.IB || 0) + (lp.SC || 0) + (lp.FD || 0) + (lp.OT || 0)],
  ].filter(([, v]) => v >= 0.05).sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v.toFixed(1)}%`).join(' · ');
  const unclPct = last.total_shares ? (last.unclassified_shares / last.total_shares * 100) : 0;

  // Δ antar dua snapshot terakhir (asing), dinilai pada harga snapshot akhir.
  let deltaBlock = '';
  const dl = ft.delta_last;
  if (dl) {
    const price = last.price || 0;
    const rows = Object.keys(GOLONGAN_LABELS)
      .map(code => ({ code, dShares: (dl.foreign_shares || {})[code] || 0 }))
      .map(r => ({ ...r, dValue: r.dShares * price }))
      .filter(r => r.dShares !== 0)
      .sort((a, b) => Math.abs(b.dValue) - Math.abs(a.dValue));
    const maxAbs = Math.max(1, ...rows.map(r => Math.abs(r.dValue)));
    const baris = rows.map(r => {
      const w = Math.max(2, Math.abs(r.dValue) / maxAbs * 100);
      const arah = r.dValue < 0 ? '#D94B4B' : '#00A86B';
      return `<div style="display:grid;grid-template-columns:150px 1fr 170px;align-items:center;gap:var(--s-3);margin:var(--s-1) 0;">
        <div style="font-size:var(--text-sm);"><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${GOLONGAN_COLORS[r.code]};margin-right:6px;"></span>${GOLONGAN_LABELS[r.code]}</div>
        <div style="height:14px;background:var(--c-surface-2);border-radius:4px;overflow:hidden;"><div style="height:100%;width:${w}%;background:${arah};border-radius:4px;"></div></div>
        <div style="font-size:var(--text-sm);text-align:right;"><b style="color:${arah};">${formatBertanda(r.dValue)}</b> <span style="color:var(--c-text-3);font-size:var(--text-xs);">(${formatBertanda(r.dShares)} shares)</span></div>
      </div>`;
    }).join('');
    const mf = (dl.foreign_shares || {}).MF || 0;
    const pf = (dl.foreign_shares || {}).PF || 0;
    let rotasi = '';
    if (mf !== 0 && pf !== 0 && Math.sign(mf) !== Math.sign(pf)) {
      const kata = (v) => v > 0 ? 'added' : 'sold';
      rotasi = `<div style="background:var(--c-info-bg);border:1px solid var(--c-border);border-radius:var(--radius);padding:var(--s-3);margin-top:var(--s-3);font-size:var(--text-sm);color:var(--c-text-2);line-height:1.55;">
        <b style="color:var(--c-primary);">Rotation between groups:</b> this month mutual funds ${kata(mf)} ${formatNilaiSingkat(Math.abs(mf * price))} while pension funds ${kata(pf)} ${formatNilaiSingkat(Math.abs(pf * price))} — foreign movement in this issuer is not one-directional.
      </div>`;
    }
    deltaBlock = `
    <div style="font-size:var(--text-sm);font-weight:700;margin-top:var(--s-4);">Latest Foreign Group Change</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin:2px 0 var(--s-2);">${escapeHtml(dateLabelYear(dl.from_date))} → ${escapeHtml(dateLabelYear(dl.to_date))} · valued at the final snapshot price · Δ is the ownership change (including off-market)</div>
    ${baris}${rotasi}`;
  }

  return `
    <div style="font-size:var(--text-md);font-weight:700;">OWNERSHIP BY INVESTOR GROUP (KSEI)</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin:2px 0 var(--s-3);">Foreign ownership composition by investor group · one column per snapshot · ${escapeHtml(dateLabelYear(first.date))} → ${escapeHtml(dateLabelYear(last.date))}</div>
    <div style="display:flex;gap:2px;height:96px;align-items:stretch;">${kolom}</div>
    <div style="display:flex;gap:var(--s-3);flex-wrap:wrap;margin-top:var(--s-2);">${legenda}</div>
    ${grupLokal ? `<div style="font-size:var(--text-sm);color:var(--c-text-2);margin-top:var(--s-3);">Latest local composition: ${grupLokal}.</div>` : ''}
    <div style="font-size:var(--text-sm);color:var(--c-text-2);">Unclassified slice: <b>${unclPct.toFixed(1)}%</b> of this issuer's total shares — usually controlling/strategic shares without SID classification.</div>
    ${deltaBlock}`;
}

function buildByTypeSection(ft) {
  const wrap = createEl('div', { style: { marginBottom: 'var(--s-6)' } });
  wrap.innerHTML = buildByTypeSectionHtml(ft);
  return wrap;
}

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildShareHoldersSectionHtml(sh) {
  const lf = (v) => v === 'L' ? 'Local' : v === 'F' ? 'Foreign' : '—';
  const ctrl = (v) => v === 'CONTROLLER' ? 'Controller' : v === 'AFFILIATE OF THE CONTROLLER' ? 'Affiliate' : (v ? escHtml(v) : '—');
  const rows = (sh.holders || []).map(h => {
    const pct = h.percentage == null ? '—' : h.percentage.toFixed(2) + '%';
    const shares = h.total_holding_shares == null ? '—' : formatNilaiSingkat(h.total_holding_shares) + ' shares';
    return `<tr><td>${escHtml(h.investor_name || '—')}</td><td style="text-align:right;">${pct}</td><td style="text-align:right;">${shares}</td><td>${lf(h.local_foreign)}</td><td>${escHtml(h.investor_classification || '—')}</td><td>${ctrl(h.controller_or_affiliate)}</td></tr>`;
  }).join('');
  const snaps = sh.snapshots || [];
  const range = snaps.length ? `${snaps[0]} → ${snaps[snaps.length - 1]}` : '';
  return `
    <div style="font-size:var(--text-md);font-weight:700;margin-bottom:2px;">Major Shareholders (≥1%)</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin-bottom:var(--s-3);">KSEI shareholder announcements · snapshot ${escapeHtml(dateLabelYear(sh.snapshot_date))} · ${escapeHtml(sh.holder_count)} holders${range ? ` · ${snaps.length} months available (${escapeHtml(range)})` : ''}</div>
    <div style="overflow-x:auto;">
      <table class="table">
        <thead><tr><th>Investor</th><th style="text-align:right;">% Owned</th><th style="text-align:right;">Shares</th><th>Local / Foreign</th><th>Classification</th><th>Controller</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function buildShareHoldersSection(sh) {
  const wrap = createEl('div', { style: { marginBottom: 'var(--s-6)' } });
  wrap.innerHTML = buildShareHoldersSectionHtml(sh);
  return wrap;
}

function finPeriodLabel(dstr) { return `${dateLabel(dstr)} ${String(dstr).slice(0, 4)}`; }
function fmtFracPct(v) { return v == null ? '-' : (v * 100).toFixed(1) + '%'; }
function fmtMult(v) { return v == null ? '-' : v.toFixed(2) + '×'; }
function fmtEps(v) {
  if (v == null) return '-';
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : a >= 1 ? v.toFixed(2) : v.toFixed(4);
}
function fmtMoney(v) { return v == null ? '-' : formatNilaiSingkat(v); }

function sparklineSvg(values, color) {
  const pts = values.filter(v => v != null);
  if (pts.length < 2) return '';
  const min = Math.min(...pts), max = Math.max(...pts);
  const span = (max - min) || 1;
  const w = 96, h = 26, pad = 2;
  const coords = pts.map((v, i) => `${(pad + i * (w - 2 * pad) / (pts.length - 1)).toFixed(1)},${(h - pad - (v - min) / span * (h - 2 * pad)).toFixed(1)}`).join(' ');
  return `<svg width="${w}" height="${h}" style="display:block;margin:4px auto 0;"><polyline points="${coords}" fill="none" stroke="${color}" stroke-width="1.6"/></svg>`;
}

function ratioCard(label, value, medianText, color, spark) {
  return `<div style="flex:1 1 100px;min-width:100px;padding:var(--s-3);background:${color}1A;border:1px solid ${color}4D;border-radius:var(--radius);text-align:center;">
    <div style="color:${color};font-size:var(--text-md);font-weight:700;">${escapeHtml(value)}</div>
    ${spark || ''}
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin-top:2px;">${escapeHtml(label)}</div>
    ${medianText ? `<div style="font-size:var(--text-xs);color:var(--c-text-2);">sector: ${escapeHtml(medianText)}</div>` : ''}
  </div>`;
}

function qEndBack(dstr, back) {
  const [y, m] = dstr.split('-').map(Number);
  const mm = (y * 12 + (m - 1)) - 3 * back;
  const yy = Math.floor(mm / 12), mo = (mm % 12) + 1;
  const last = new Date(yy, mo, 0).getDate();
  return `${yy}-${String(mo).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

function finTableRows(fin, mode) {
  const periods = fin.periods || [];
  if (mode === 'A') return periods.filter(p => p.period_type === 'A');
  if (mode === 'Q') return periods.filter(p => p.period_type === 'Q').slice(0, 20);
  // TTM: jumlah 4 kuartal murni kontinu per akhir kuartal
  const q = periods.filter(p => p.period_type === 'Q');
  const byEnd = new Map(q.map(p => [p.period_end, p]));
  const out = [];
  for (const p of q) {
    const win = [0, 1, 2, 3].map(k => byEnd.get(qEndBack(p.period_end, k)));
    if (win.some(w => !w)) continue;
    const sum = key => win.some(w => w[key] == null) ? null : win.reduce((a, w) => a + w[key], 0);
    out.push({
      period_end: p.period_end, period_type: 'TTM',
      revenue: sum('revenue'), gross_profit: sum('gross_profit'),
      net_income: sum('net_income'), eps_basic: sum('eps_basic'),
      incomplete_flag: win.some(w => w.incomplete_flag) ? 1 : 0, usd_flag: p.usd_flag || 0,
    });
  }
  return out;
}

function finTableHtml(fin, mode) {
  const rows = finTableRows(fin, mode);
  if (!rows.length) return `<div style="font-size:var(--text-sm);color:var(--c-text-3);padding:var(--s-3);">No data in this mode.</div>`;
  return `<div style="overflow-x:auto;">
    <table class="table">
      <thead><tr><th>Period</th><th>Revenue</th><th>Gross Profit</th><th>Net Profit</th><th>EPS</th></tr></thead>
      <tbody>
        ${rows.map(p => `<tr>
          <td style="font-size:var(--text-xs);white-space:nowrap;">${escapeHtml(finPeriodLabel(p.period_end))}${p.period_type === 'TTM' ? ' (TTM)' : ''}${p.incomplete_flag ? ' <span style="color:var(--c-text-3);">· partial</span>' : ''}${p.usd_flag ? ' <span style="color:var(--c-text-3);">· USD→IDR</span>' : ''}</td>
          <td style="font-size:var(--text-xs);">${fmtMoney(p.revenue)}</td>
          <td style="font-size:var(--text-xs);">${fmtMoney(p.gross_profit)}</td>
          <td style="font-size:var(--text-xs);font-weight:600;color:${p.net_income != null && p.net_income < 0 ? 'var(--c-danger)' : 'inherit'};">${fmtMoney(p.net_income)}</td>
          <td style="font-size:var(--text-xs);">${fmtEps(p.eps_basic)}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>`;
}

function buildFinancialSection(fin) {
  const wrap = createEl('div', { style: { marginTop: 'var(--s-6)' } });
  const rl = fin.ratios_latest;
  const v = fin.valuation || {};
  const sm = fin.sector_medians;
  const med = (sm && sm.medians) || {};
  const basisTxt = rl ? `${rl.period_type === 'Q' ? 'TTM' : 'Annual'} through ${finPeriodLabel(rl.period_end)}` : '-';
  const medNote = sm ? `Sector median = ${sm.group} (${sm.level === 'sub_sector' ? 'Sub-sector' : sm.level === 'primary_sector' ? 'Primary sector' : 'Sector'}, ${sm.peer_count} peers).` : 'Sector median unavailable (fewer than 3 peers).';
  const annualRoe = (fin.ratios || []).filter(r => r.period_type === 'A' && r.roe != null)
    .slice().sort((a, b) => a.period_end < b.period_end ? -1 : 1).slice(-6).map(r => r.roe);
  const qCount = (fin.periods || []).filter(p => p.period_type === 'Q').length;
  const hasHist = (fin.valuation_history || []).length > 0;

  wrap.innerHTML = `
    <div style="font-size:var(--text-md);font-weight:700;margin-bottom:2px;">Fundamental</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin-bottom:var(--s-3);">Ratio basis: ${escapeHtml(basisTxt)} · live PER/P/B as of ${escapeHtml(v.price_date ? dateLabel(v.price_date) : '-')} · ${escapeHtml(medNote)}</div>
    <div style="display:flex;gap:var(--s-2);flex-wrap:wrap;margin-bottom:var(--s-2);">
      ${ratioCard('ROE', fmtFracPct(rl && rl.roe), med.roe != null ? fmtFracPct(med.roe) : '', '#00A86B', sparklineSvg(annualRoe, '#00A86B'))}
      ${ratioCard('ROA', fmtFracPct(rl && rl.roa), med.roa != null ? fmtFracPct(med.roa) : '', '#5B8FF9')}
      ${ratioCard('Net Margin', fmtFracPct(rl && rl.net_margin), med.net_margin != null ? fmtFracPct(med.net_margin) : '', '#9270CA')}
    </div>
    <div style="display:flex;gap:var(--s-2);flex-wrap:wrap;margin-bottom:var(--s-4);">
      ${ratioCard('DER', fmtMult(rl && rl.der), med.der != null ? fmtMult(med.der) : '', '#F6903D')}
      ${ratioCard('PER', fmtMult(v.per), med.per != null ? fmtMult(med.per) : '', '#F2B705')}
      ${ratioCard('P/B', fmtMult(v.pbv), med.pbv != null ? fmtMult(med.pbv) : '', '#E8A33D')}
    </div>
    <div class="fin-lk-head" style="display:flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;margin:var(--s-4) 0 var(--s-3);">
      <div style="font-size:var(--text-sm);font-weight:700;">Summary Statements</div>
      <div class="fin-lk-toggle" style="display:flex;gap:var(--s-1);">
        <button class="btn btn--sm btn--secondary" data-mode="Q">Quarterly</button>
        <button class="btn btn--sm btn--secondary" data-mode="A">Annual</button>
        <button class="btn btn--sm btn--primary" data-mode="TTM">TTM</button>
      </div>
      <div style="font-size:var(--text-xs);color:var(--c-text-3);">Quarter = pure quarter (YTD de-cumulated) · values in Rp (M = billion, T = trillion)</div>
    </div>
    <div class="fin-lk-body"></div>`;

  const body = wrap.querySelector('.fin-lk-body');
  const btns = wrap.querySelectorAll('.fin-lk-toggle button');
  const setMode = (mode) => {
    body.innerHTML = finTableHtml(fin, mode);
    btns.forEach(b => { b.className = `btn btn--sm ${b.dataset.mode === mode ? 'btn--primary' : 'btn--secondary'}`; });
  };
  btns.forEach(b => on(b, 'click', () => setMode(b.dataset.mode)));
  setMode('TTM');

  if (qCount >= 2) wrap.appendChild(chartPanel('Profit & Revenue Trend (Quarterly)', 'Pure quarters, YTD de-cumulated · last 20 quarters', [{ label: 'Revenue', color: '#5B8FF9' }, { label: 'Net Profit', color: '#00A86B' }], 230));
  if (hasHist) wrap.appendChild(chartPanel('Historical Valuation (PER & P/B)', 'TTM basis per quarter-end · market-cap path · coverage follows the KSEI archive (Oct-2023+)', [{ label: 'PER', color: '#F6903D' }, { label: 'P/B', color: '#7B61FF' }], 210));
  return wrap;
}

function buildProfitTrendChartApex(container, fin) {
  const q = (fin.periods || []).filter(p => p.period_type === 'Q')
    .slice().sort((a, b) => a.period_end < b.period_end ? -1 : 1).slice(-20)
    .filter(p => p.revenue != null || p.net_income != null);
  const opts = buildBaseOptions({ height: 230, type: 'bar' });
  opts.colors = ['#5B8FF9', '#00A86B'];
  opts.plotOptions = { bar: { columnWidth: '65%', borderRadius: 2, borderRadiusApplication: 'end' } };
  opts.series = [
    { name: 'Revenue', data: q.map(p => ({ x: toTs(p.period_end), y: p.revenue })) },
    { name: 'Net Profit', data: q.map(p => ({ x: toTs(p.period_end), y: p.net_income })) },
  ];
  opts.tooltip.y = { formatter: (val) => formatNilaiSingkat(val) };
  opts.yaxis = { labels: { formatter: (val) => formatNilaiSingkat(val) } };
  return renderChart(container, opts);
}

function buildValuationChartApex(container, fin) {
  const h = fin.valuation_history || [];
  const opts = buildBaseOptions({ height: 210, type: 'line' });
  opts.colors = ['#F6903D', '#7B61FF'];
  opts.stroke.width = [2.5, 2.5];
  opts.series = [
    { name: 'PER', data: h.filter(p => p.per != null).map(p => ({ x: toTs(p.period_end), y: p.per })) },
    { name: 'P/B', data: h.filter(p => p.pbv != null).map(p => ({ x: toTs(p.period_end), y: p.pbv })) },
  ];
  opts.tooltip.y = { formatter: (val) => val == null ? '-' : val.toFixed(1) + '×' };
  return renderChart(container, opts);
}

function buildSummaryTable(rawData) {
  const rows = rawData.length > 15 ? rawData.slice(rawData.length - 15) : rawData;
  // Chg% per baris: prevPrice (kolom "sebelumnya" dari API) → fallback change
  // (selisih vs hari sebelumnya) → fallback close baris sebelumnya di data lengkap.
  const chgByRow = new Map();
  rawData.forEach((r, i) => {
    const c = r.close || 0;
    const prev = r.prevPrice > 0 ? r.prevPrice
      : (r.change ? c - r.change
      : (i > 0 ? (rawData[i - 1].close || 0) : 0));
    chgByRow.set(r, prev > 0 ? ((c - prev) / prev) * 100 : null);
  });
  const wrap = createEl('div', { style: { marginTop: 'var(--s-6)' } });
  wrap.innerHTML = `
    <div style="font-size:var(--text-md);font-weight:700;margin-bottom:2px;">Data Summary</div>
    <div style="font-size:var(--text-xs);color:var(--c-text-3);margin-bottom:var(--s-3);">${rows.length} latest days</div>
    <div style="overflow-x:auto;">
      <table class="table">
        <thead><tr><th>Date</th><th>Price</th><th>Change %</th><th>Net Foreign</th><th>ATV</th><th>BII</th><th>Foreign %</th></tr></thead>
        <tbody>
          ${rows.slice().reverse().map(r => {
            const close = r.close || 0;
            const chg = chgByRow.get(r);
            const netF = r.netForeign || 0;
            const atv = r.atv || 0;
            const bii = r.biiScore || 0;
            const fb = r.foreignBuy || 0;
            const fs = r.foreignSell || 0;
            const vol = r.volume || 0;
            const frRatio = vol > 0 ? ((fb + fs) / (vol * 2) * 100) : 0;
            const chgText = chg === null ? '—' : `${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%`;
            const chgColor = chg === null ? 'var(--c-text-3)' : (chg >= 0 ? 'var(--c-accent)' : 'var(--c-danger)');
            const netColor = netF >= 0 ? 'var(--c-accent)' : 'var(--c-danger)';
            return `<tr>
              <td style="font-size:var(--text-xs);">${escapeHtml(dateLabel(r.date))}</td>
              <td style="font-weight:600;font-size:var(--text-xs);">Rp ${fmtPrice(close)}</td>
              <td style="color:${chgColor};font-size:var(--text-xs);">${chgText}</td>
              <td style="color:${netColor};font-size:var(--text-xs);">${formatNilaiSingkat(netF)}</td>
              <td style="font-size:var(--text-xs);">${formatNilaiSingkat(atv)}</td>
              <td style="color:#7B61FF;font-weight:600;font-size:var(--text-xs);">${bii.toFixed(1)}</td>
              <td style="font-size:var(--text-xs);">${frRatio.toFixed(1)}%</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  return wrap;
}

/* ─── Cleanup ─── */
function cleanup() {
  stockState.loadEpoch++;
  stockState.searchEpoch++;
  stockState.compareEpoch++;
  stockState.chartEpoch++;
  stockState.loading = false;
  stockState.searching = false;
  stockState.compareLoading = false;
  if (closeCompareModal) closeCompareModal();
  clearCharts();
  if (stockState._searchDebounce) clearTimeout(stockState._searchDebounce);
  if (stockState._compareDebounce) clearTimeout(stockState._compareDebounce);
  stockRootEl = null; stockRefs = {};
}

/* ─── Export render ─── */
export function render() {
  // Mount baru membatalkan semua async mount sebelumnya (modul di-cache router).
  stockState.loadEpoch++;
  stockState.searchEpoch++;
  stockState.compareEpoch++;
  stockState.chartEpoch++;
  if (closeCompareModal) closeCompareModal();
  clearCharts();
  Object.assign(stockState, {
    searchTerm: '', searchResults: [], searching: false,
    selectedTicker: '', days: 30, analysis: null, loading: false,
    compareMode: false, compareTickers: [], compareData: {}, compareLoading: false,
    searchError: '', loadError: '', partialErrors: [],
    charts: [],
  });
  stockRootEl = createEl('div', { class: 'stocks-page', style: { maxWidth: '900px', margin: '0 auto', padding: 'var(--s-4)' } });
  stockRefs = {};

  if (!document.getElementById('stocks-page-keyframes')) {
    const style = createEl('style', { id: 'stocks-page-keyframes' });
    style.textContent = `@keyframes spin { to { transform: rotate(360deg); } }`;
    document.head.appendChild(style);
  }

  const header = createEl('div', { style: { marginBottom: 'var(--s-5)' } });
  header.innerHTML = `<h1 style="font-size:var(--text-lg);font-weight:700;margin-bottom:var(--s-1);">Stock Analysis</h1><p style="color:var(--c-text-2);font-size:var(--text-sm);">Technical and fundamental analysis of IDX stocks.</p>`;
  stockRootEl.appendChild(header);

  renderToolbarOnce();
  renderAnalysis();
  renderCompareBar();

  const initialTicker = localStorage.getItem('stocks_initial_ticker');
  if (initialTicker) {
    localStorage.removeItem('stocks_initial_ticker');
    stockState.searchTerm = initialTicker;
    if (stockRefs.searchInput) stockRefs.searchInput.value = initialTicker;
    loadAnalysis(initialTicker);
  }

  const tanganiKlikLuarDropdown = (e) => {
    if (stockRefs.searchDropdown && !stockRefs.searchDropdown.contains(e.target) && !stockRefs.searchInput.contains(e.target)) {
      stockRefs.searchDropdown.style.display = 'none';
    }
  };
  document.addEventListener('click', tanganiKlikLuarDropdown);
  stockRootEl._outsideClick = tanganiKlikLuarDropdown;

  stockRootEl._cleanup = () => {
    document.removeEventListener('click', tanganiKlikLuarDropdown);
    cleanup();
  };
  return stockRootEl;
}
