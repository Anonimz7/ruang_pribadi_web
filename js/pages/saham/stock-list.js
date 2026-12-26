/* pages/stock-list.js — Stock List with API integration */
import { createEl, escapeHtml } from '../../utils/dom.js';
import { icons } from '../../ui/icons.js';
import Api from '../../core/api.js';
import { DelistedBadge, StockSectorBadge } from '../../ui/stock-widgets.js';
import { pagerHtml, pageInfoText } from '../../ui/pagination.js';
import { toast } from '../../ui/toast.js';

export function render() {
  const state = {
    searchTerm: '',
    sector: '',
    primary: '',
    subSector: '',
    page: 1,
    perPage: 20,
    total: 0,
    stocks: [],
    loadError: '',
    sectorsError: '',
    sectors: [],
    primaryOptions: [],
    subOptions: [],
    epoch: 0,       // naik tiap load & cleanup; hasil basi dibuang
    subEpoch: 0,
    sectorsEpoch: 0,
    searchDebounce: null,
  };

  const container = createEl('div', {
    class: 'stock-list-page',
    style: { maxWidth: '900px', margin: '0 auto', padding: 'var(--s-4)' },
  });

  container.appendChild(createEl('h1', {}, ['Stock List']));
  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['Browse all IDX stocks with advanced filters.']));

  // Filters
  const filters = createEl('div', { class: 'card', style: { marginBottom: 'var(--s-4)' } });
  container.appendChild(filters);

  // Table
  const tableWrap = createEl('div', { class: 'table-wrap' });
  container.appendChild(tableWrap);

  // Pagination
  const pagination = createEl('div', { class: 'stock-list-page__pagination' });
  container.appendChild(pagination);

  // ---- Functions ----

  async function loadSectors() {
    const epoch = state.sectorsEpoch;
    try {
      const sectors = await Api.get('/idx/sectors');
      if (epoch !== state.sectorsEpoch) return;
      if (!Array.isArray(sectors)) throw new Error('unexpected response');
      state.sectors = sectors;
      state.sectorsError = '';
    } catch (e) {
      if (epoch !== state.sectorsEpoch) return;
      console.error('[StockList] Failed to load sectors:', e);
      state.sectors = [];
      state.sectorsError = e.message || String(e);
    }
    renderFilters();
  }

  function renderFilters() {
    filters.innerHTML = `
      <div style="display:flex;gap:var(--s-3);flex-wrap:wrap;align-items:flex-end;">
        <div class="search${state.searchTerm ? ' has-clear' : ''}" style="flex:1;min-width:200px;">
          <span class="search__icon">${icons['search']}</span>
          <input type="text" class="search__input" placeholder="Search ticker or name..." value="${escapeHtml(state.searchTerm)}">
          <button type="button" class="search__clear" aria-label="Clear search">${icons['x']}</button>
        </div>
        <div class="field" style="width:140px;min-width:140px;">
          <label class="field__label">Sector</label>
          <select class="field__select" id="filter-sector">
            <option value="">${state.sectorsError ? 'All (sectors failed to load)' : 'All'}</option>
            ${state.sectors.map(s => `<option value="${escapeHtml(s)}" ${s === state.sector ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
          </select>
        </div>
        <div class="field" style="width:150px;min-width:150px;">
          <label class="field__label">Primary</label>
          <select class="field__select" id="filter-primary" ${state.sector ? '' : 'disabled'}>
            <option value="">All</option>
            ${state.primaryOptions.map(s => `<option value="${escapeHtml(s)}" ${s === state.primary ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
          </select>
        </div>
        <div class="field" style="width:150px;min-width:150px;">
          <label class="field__label">Sub Sector</label>
          <select class="field__select" id="filter-sub" ${(state.sector && state.primary) ? '' : 'disabled'}>
            <option value="">All</option>
            ${state.subOptions.map(s => `<option value="${escapeHtml(s)}" ${s === state.subSector ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
          </select>
        </div>
        ${(state.sector || state.primary || state.subSector)
          ? `<button class="btn btn--ghost btn--sm" id="reset-filters" aria-label="Reset sector filter">${icons['x']} Reset</button>`
          : ''}
      </div>
    `;

    const searchWrap = filters.querySelector('.search');
    const searchInput = searchWrap.querySelector('.search__input');
    const clearBtn = searchWrap.querySelector('.search__clear');

    // Sync state langsung per ketikan (selamat dari re-render filter),
    // reload jaringan di-debounce.
    searchInput.addEventListener('input', (e) => {
      state.searchTerm = e.target.value;
      searchWrap.classList.toggle('has-clear', state.searchTerm !== '');
      clearTimeout(state.searchDebounce);
      state.searchDebounce = setTimeout(() => {
        state.page = 1;
        loadStocks();
      }, 400);
    });

    clearBtn.addEventListener('click', () => {
      state.searchTerm = '';
      searchInput.value = '';
      searchWrap.classList.remove('has-clear');
      state.page = 1;
      loadStocks();
      searchInput.focus();
    });

    const sectorSel = filters.querySelector('#filter-sector');
    sectorSel.addEventListener('change', (e) => {
      state.sector = e.target.value;
      state.primary = '';
      state.subSector = '';
      state.page = 1;
      loadSubOptions().then((ok) => { if (ok) loadStocks(); });
    });

    const primarySel = filters.querySelector('#filter-primary');
    primarySel.addEventListener('change', (e) => {
      state.primary = e.target.value;
      state.subSector = '';
      state.page = 1;
      loadSubOptions().then((ok) => { if (ok) loadStocks(); });
    });

    const subSel = filters.querySelector('#filter-sub');
    subSel.addEventListener('change', (e) => {
      state.subSector = e.target.value;
      state.page = 1;
      loadStocks();
    });

    const resetBtn = filters.querySelector('#reset-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.sector = '';
        state.primary = '';
        state.subSector = '';
        state.page = 1;
        loadSubOptions().then((ok) => { if (ok) loadStocks(); });
      });
    }
  }

  async function loadSubOptions() {
    const epoch = ++state.subEpoch;
    const sector = state.sector;
    const primary = state.primary;
    if (sector) {
      try {
        const options = await Api.get('/idx/sectors', { sector });
        if (epoch !== state.subEpoch) return false;
        state.primaryOptions = options || [];
      } catch (e) {
        if (epoch !== state.subEpoch) return false;
        state.primaryOptions = [];
        toast('Failed to load sector filters: ' + (e.message || e), { type: 'error' });
      }
    } else {
      state.primaryOptions = [];
    }

    if (sector && primary) {
      try {
        const options = await Api.get('/idx/sectors', { sector, primary_sector: primary });
        if (epoch !== state.subEpoch) return false;
        state.subOptions = options || [];
      } catch (e) {
        if (epoch !== state.subEpoch) return false;
        state.subOptions = [];
        toast('Failed to load sector filters: ' + (e.message || e), { type: 'error' });
      }
    } else {
      state.subOptions = [];
    }

    renderFilters();
    return true;
  }

  async function loadStocks() {
    const epoch = ++state.epoch;
    tableWrap.innerHTML = '<div class="skeleton" style="height:200px;width:100%;border-radius:6px;"></div>';
    pagination.innerHTML = '';

    try {
      const params = {
        limit: state.perPage,
        offset: (state.page - 1) * state.perPage,
        q: state.searchTerm,
        sector: state.sector,
        primary_sector: state.primary,
        sub_sector: state.subSector,
      };
      const data = await Api.get('/idx/stocks', params);
      if (epoch !== state.epoch) return;
      if (!data || !Array.isArray(data.stocks)) throw new Error('unexpected response (session may have expired)');
      state.stocks = data.stocks;
      state.total = data.total ?? data.stocks.length;
      state.loadError = '';
    } catch (e) {
      if (epoch !== state.epoch) return;
      state.stocks = [];
      state.total = 0;
      state.loadError = e.message || String(e);
    }
    renderTable();
    renderPagination();
  }

  function renderTable() {
    tableWrap.innerHTML = '';

    if (state.stocks.length === 0) {
      tableWrap.innerHTML = `
        <div class="empty-state" style="text-align:center;padding:var(--s-6);">
          <div style="font-size:48px;margin-bottom:var(--s-4);opacity:0.3;">${icons['trending-up']}</div>
          <p style="color:${state.loadError ? 'var(--c-danger)' : 'var(--c-text-2)'};">${state.loadError ? 'Failed to load: ' + escapeHtml(state.loadError) : 'No stocks found.'}</p>
          ${state.loadError ? '<button type="button" class="btn btn--secondary btn--sm" id="stock-list-retry">Retry</button>' : ''}
        </div>
      `;
      tableWrap.querySelector('#stock-list-retry')?.addEventListener('click', loadStocks);
      return;
    }

    const table = createEl('table', { class: 'table' });
    // URL lengkap (path + query sekarang) supaya tautan "tab baru" memuat ulang app
    // di rute yang sama — href hanya "#/..." juga bisa, tapi ini lebih eksplisit.
    const analysisUrl = `${location.pathname}${location.search}#/saham/stocks`;
    table.innerHTML = `
      <thead><tr>
        <th>Ticker</th><th>Name</th><th>Sector</th><th>Sub Sector</th><th>Status</th><th></th>
      </tr></thead>
      <tbody>
        ${state.stocks.map(s => {
          const delisted = s.label_delisted === 1;
          const statusBadge = DelistedBadge({
            labelDelisted: s.label_delisted,
            stockStatus: s.stock_status,
            statusReason: s.status_reason,
            small: true,
            nowrap: true
          });
          const sectorBadge = StockSectorBadge(s.sector, true);
          const eyeTitle = escapeHtml(delisted ? 'Stock has been delisted' : `Analyze ${s.ticker} (opens in a new tab)`);
          return `
            <tr class="stock-list-page__row${delisted ? ' stock-list-page__row--delisted' : ''}" data-ticker="${escapeHtml(s.ticker)}"${delisted ? '' : ' data-open="1"'}>
              <td>${delisted
                ? `<span class="stock-list-page__ticker stock-list-page__ticker--delisted">${escapeHtml(s.ticker)}</span>`
                : `<a href="${escapeHtml(analysisUrl)}" target="_blank" rel="noopener" class="stock-list-page__ticker" title="Analyze ${escapeHtml(s.ticker)} (opens in a new tab)" data-ticker="${escapeHtml(s.ticker)}">${escapeHtml(s.ticker)}</a>`}
              </td>
              <td style="font-weight:500;">${escapeHtml(s.company_name)}</td>
              <td>${sectorBadge ? sectorBadge.outerHTML : '<span class="badge badge--neutral">-</span>'}</td>
              <td style="font-size:var(--text-sm);color:var(--c-text-3);">${escapeHtml(s.sub_sector || '-')}</td>
              <td style="white-space:nowrap;">${statusBadge.outerHTML}</td>
              <td><div class="table__actions">
                ${delisted
                  ? `<button class="btn btn--ghost btn--sm" disabled title="${eyeTitle}" aria-label="${eyeTitle}">${icons['eye']}</button>`
                  : `<a class="btn btn--ghost btn--sm" href="${escapeHtml(analysisUrl)}" target="_blank" rel="noopener" title="${eyeTitle}" aria-label="${eyeTitle}" data-ticker="${escapeHtml(s.ticker)}">${icons['eye']}</a>`}
              </div></td>
            </tr>`;
        }).join('')}
      </tbody>
    `;
    tableWrap.appendChild(table);

    // Klik baris → buka analisis saham di TAB BARU (kecuali sudah delisted).
    // Tautan di dalam baris (ticker, tombol view) sudah punya perilakunya sendiri,
    // jadi tidak boleh ikut kena handler ini.
    table.addEventListener('click', (e) => {
      const link = e.target.closest('a[data-ticker]');
      if (link) localStorage.setItem('stocks_initial_ticker', link.dataset.ticker);
      if (e.target.closest('a, .table__actions')) return;
      const tr = e.target.closest('tr[data-open]');
      if (!tr) return;
      localStorage.setItem('stocks_initial_ticker', tr.dataset.ticker);
      const win = window.open(analysisUrl, '_blank');
      if (win) win.opener = null; // cegah tab baru mengakses window induk
      else location.hash = '#/saham/stocks'; // fallback bila popup diblokir
    });
  }

    function renderPagination() {
    if (state.total === 0) return;

    const filterActive = state.searchTerm || state.sector || state.primary || state.subSector;
    const badges = [state.sector, state.primary, state.subSector]
      .filter(Boolean)
      .map(l => { const b = StockSectorBadge(l, true); return b ? b.outerHTML : ''; })
      .join('');

    pagination.innerHTML = pagerHtml({
      page: state.page, perPage: state.perPage, total: state.total,
      prevGlobal: 'stockListPrev', nextGlobal: 'stockListNext',
      indicatorClass: 'stock-list-page__page-indicator',
      infoHtml: pageInfoText(state.page, state.perPage, state.total, 'stocks', filterActive ? ' (filter active)' : '') + (badges ? ' ' + badges : ''),
      infoStyle: 'display:inline-flex;align-items:center;gap:var(--s-2);flex-wrap:wrap;font-size:var(--text-sm);color:var(--c-text-3);',
    });
  }

  const prevFn = () => {
    if (state.page > 1) { state.page--; loadStocks(); }
  };
  const nextFn = () => {
    const totalPages = Math.ceil(state.total / state.perPage);
    if (state.page < totalPages) { state.page++; loadStocks(); }
  };
  window.stockListPrev = prevFn;
  window.stockListNext = nextFn;

  container._cleanup = () => {
    state.epoch++;
    state.subEpoch++;
    state.sectorsEpoch++;
    clearTimeout(state.searchDebounce);
    // Hanya hapus global bila masih milik mount ini (mount baru bisa
    // sudah memasang miliknya sebelum cleanup lama jalan).
    if (window.stockListPrev === prevFn) delete window.stockListPrev;
    if (window.stockListNext === nextFn) delete window.stockListNext;
  };

  // Init
  loadSectors();
  loadStocks();

  return container;
}