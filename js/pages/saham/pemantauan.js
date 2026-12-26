/* pages/pemantauan.js — Pemantauan: daftar saham yang sedang BER-FLAG
 * (merah / oranye) dari snapshot remarks TERBARU — bukan kejadian historis.
 *
 * - Urutan default: flag terbaru -> terlama, dengan pemisah tanggal antar grup.
 * - Kartu ringkasan (Merah / Oranye / Flag terbaru / Bersih) berfungsi juga
 *   sebagai filter cepat.
 * - Baris bisa di-expand di tempat untuk melihat seluruh flag + tombol
 *   "Buka analisis" (tab baru, pola localStorage stocks_initial_ticker).
 */
import { createEl, escapeHtml } from '../../utils/dom.js';
import { icons } from '../../ui/icons.js';
import Api from '../../core/api.js';
import { DelistedBadge, StockSectorBadge } from '../../ui/stock-widgets.js';
import { pagerHtml, pageInfoText } from '../../ui/pagination.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug',
  'Sep', 'Oct', 'Nov', 'Dec'];

/** 'YYYY-MM-DD' -> '29 Sep 2026' (komponen dibaca manual, tanpa Date/timezone). */
function fmtDate(iso) {
  if (!iso) return '-';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return String(iso);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Jarak tanggal flag ke hari ini: 'hari ini' / '3 hari lalu' / '2 bulan lalu'. */
function relLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const then = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - then) / 86400000);
  if (days <= 0) return 'today';
  if (days < 30) return days === 1 ? '1 day ago' : `${days} days ago`;
  if (days < 365) { const mo = Math.floor(days / 30); return mo === 1 ? '1 month ago' : `${mo} months ago`; }
  const yr = Math.floor(days / 365); return yr === 1 ? '1 year ago' : `${yr} years ago`;
}

export function render() {
  const state = {
    q: '',
    severity: 'flagged', // flagged | danger | warning | clean
    sort: 'recent',      // recent | most | ticker
    page: 1,
    perPage: 20,
    total: 0,
    items: [],
    counts: { danger: null, warning: null, flagged: null, clean: null },
    dataDate: null,
    latestFlag: null,
    groups: {}, // jumlah saham per tanggal utk seluruh hasil filter (bukan per halaman)
    expanded: null, // ticker yang sedang dibuka
    error: '',
    epoch: 0,
  };
  let debounce = null;

  const container = createEl('div', {
    class: 'pemantauan-page',
    style: { maxWidth: '1100px', margin: '0 auto', padding: 'var(--s-4)' },
  });

  // ── Header ──────────────────────────────────────────────────────────────
  const header = createEl('div', { class: 'pemantauan-page__header' });
  header.innerHTML = `
    <div>
      <h1>Monitoring</h1>
      <p>Stocks flagged from the latest data (not historical) — red for
         sanctions &amp; severe conditions, orange for administrative violations.</p>
    </div>
    <div class="pemantauan-page__meta">
      <span class="pemantauan-page__date" id="pm-date">Loading…</span>
      <button type="button" class="btn btn--ghost btn--sm" id="pm-refresh"
              title="Reload" aria-label="Reload monitoring data">${icons['refresh']}</button>
    </div>`;
  container.appendChild(header);

  // ── Kartu ringkasan (juga filter cepat) ─────────────────────────────────
  const summary = createEl('div', { class: 'pemantauan-page__summary' });
  container.appendChild(summary);

  // ── Toolbar: cari + urutkan + jumlah ────────────────────────────────────
  const toolbar = createEl('div', { class: 'pemantauan-page__toolbar' });
  toolbar.innerHTML = `
    <div class="search" id="pm-search-wrap">
      <span class="search__icon">${icons['search']}</span>
      <input type="text" class="search__input" id="pm-search"
             placeholder="Search ticker / company name…" aria-label="Search stocks">
      <button type="button" class="search__clear" id="pm-clear"
              aria-label="Clear search">${icons['x']}</button>
    </div>
    <div class="field" style="width:180px;min-width:180px;">
      <label class="field__label" for="pm-sort">Sort</label>
      <select class="field__select" id="pm-sort">
        <option value="recent">Newest → oldest</option>
        <option value="most">Most flags</option>
        <option value="ticker">Ticker A–Z</option>
      </select>
    </div>
    <span class="pemantauan-page__total" id="pm-total"></span>`;
  container.appendChild(toolbar);

  const tableWrap = createEl('div', { class: 'table-wrap' });
  container.appendChild(tableWrap);

  const pagination = createEl('div', { class: 'pemantauan-page__pagination' });
  container.appendChild(pagination);

  // ── Rendering ───────────────────────────────────────────────────────────

  function renderDate() {
    const el = header.querySelector('#pm-date');
    if (el) {
      el.textContent = state.dataDate
        ? `Data as of ${fmtDate(state.dataDate)}`
        : 'Latest data date unknown';
    }
  }

  function renderSummary() {
    const c = state.counts;
    const cards = [
      { key: 'danger', label: 'Red', hint: 'sanctions & severe conditions', value: c.danger, dot: 'danger' },
      { key: 'warning', label: 'Orange', hint: 'administrative violations', value: c.warning, dot: 'warn' },
      { key: '__latest__', label: 'Latest flag', hint: relLabel(state.latestFlag) || '—', value: fmtDate(state.latestFlag), dot: '' },
      { key: 'clean', label: 'Clean', hint: 'no flags at all', value: c.clean, dot: 'ok' },
    ];
    summary.innerHTML = cards.map((card) => {
      const clickable = card.key !== '__latest__';
      const active = card.key === state.severity;
      const tag = clickable ? 'button' : 'div';
      const attrs = clickable
        ? `type="button" aria-pressed="${active}" title="Filter: ${escapeHtml(card.label)}"`
        : `aria-hidden="false"`;
      return `<${tag} class="pemantauan-page__card${active ? ' pemantauan-page__card--active' : ''}${clickable ? '' : ' pemantauan-page__card--static'}" data-severity="${card.key}" ${attrs}>
        <span class="pemantauan-page__card-label">
          ${card.dot ? `<span class="pemantauan-page__dot pemantauan-page__dot--${card.dot}"></span>` : ''}
          ${escapeHtml(card.label)}
        </span>
        <span class="pemantauan-page__card-value">${escapeHtml(card.value ?? '-')}</span>
        <span class="pemantauan-page__card-hint">${escapeHtml(card.hint)}</span>
      </${tag}>`;
    }).join('');
  }

  function renderTotal() {
    const el = toolbar.querySelector('#pm-total');
    if (!el) return;
    const filter = state.q ? ` for “${state.q}”` : '';
    el.textContent = state.error ? 'Failed to load' : `${state.total} stocks${filter}`;
  }

  function flagChips(s, max) {
    const flags = s.flags || [];
    const shown = flags.slice(0, max);
    const rest = flags.length - shown.length;
    const chips = shown.map((f) => (
      `<span class="badge badge--${f.tone === 'danger' ? 'danger' : 'warn'} pemantauan-page__flag"
             title="${escapeHtml(f.text)}">${escapeHtml(f.text)}</span>`
    )).join('');
    const more = rest > 0
      ? `<span class="pemantauan-page__more">+${rest} more</span>`
      : '';
    return chips + more || '<span style="color:var(--c-text-3);">—</span>';
  }

  function detailRowHtml(s, analysisUrl) {
    const flags = s.flags || [];
    const list = flags.length
      ? `<ul class="pemantauan-page__flaglist">${flags.map((f) => `
          <li>
            <span class="badge badge--${f.tone === 'danger' ? 'danger' : 'warn'}">${escapeHtml(f.text)}</span>
            <span class="pemantauan-page__tone">${f.tone === 'danger' ? 'Sanctions & severe conditions' : 'Administrative violations'}</span>
          </li>`).join('')}</ul>`
      : '<p class="pemantauan-page__tone">No flags — stock is clean.</p>';

    return `<tr class="pemantauan-page__detail"><td colspan="4">
      <div class="pemantauan-page__detail-head">
        <span><strong>${escapeHtml(s.ticker)}</strong> — ${escapeHtml(s.company_name)}
          · ${escapeHtml(s.primary_sector || s.sector || '-')}${s.sub_sector ? ` / ${escapeHtml(s.sub_sector)}` : ''}</span>
        <span class="pemantauan-page__tone">
          ${escapeHtml(s.danger_count)} red · ${escapeHtml(s.warning_count)} orange ·
          flagged since ${escapeHtml(fmtDate(s.flag_since))} (${escapeHtml(relLabel(s.flag_since))})
        </span>
      </div>
      ${list}
      <div class="pemantauan-page__detail-actions">
        <a class="btn btn--sm" href="${escapeHtml(analysisUrl)}" target="_blank" rel="noopener"
           data-ticker="${escapeHtml(s.ticker)}">Open analysis</a>
        <span class="pemantauan-page__tone">Flag change history is on the stock card
          (IDX Stocks → Remarks section).</span>
      </div>
    </td></tr>`;
  }

  function renderTable() {
    tableWrap.innerHTML = '';

    if (state.error) {
      const box = createEl('div', {
        class: 'empty',
        style: { padding: 'var(--s-5)', textAlign: 'center', color: 'var(--c-danger)' },
      });
      box.appendChild(createEl('p', {}, [`Failed to load: ${state.error}`]));
      const retry = createEl('button', { class: 'btn btn--ghost btn--sm', type: 'button' }, ['Try again']);
      retry.addEventListener('click', () => muatPemantauan());
      box.appendChild(retry);
      tableWrap.appendChild(box);
      return;
    }

    if (state.total === 0) {
      const allClean = !state.q && state.severity === 'flagged' && state.counts.flagged === 0;
      const box = createEl('div', {
        class: 'empty-state',
        style: { textAlign: 'center', padding: 'var(--s-6)' },
      });
      const icon = createEl('div', { style: { fontSize: '48px', marginBottom: 'var(--s-4)', opacity: '0.3' } });
      icon.innerHTML = icons['shield'];
      box.appendChild(icon);
      box.appendChild(createEl('p', { style: { color: 'var(--c-text-2)' } }, [
        allClean
          ? '🎉 No flagged stocks — all clean.'
          : 'No stocks match this filter/search.',
      ]));
      tableWrap.appendChild(box);
      return;
    }

    // Pemisah tanggal hanya berguna saat urutan "terbaru → terlama".
    // `state.groups` berisi jumlah per tanggal atas SELURUH hasil filter, jadi
    // grup yang melewati batas halaman tetap menampilkan angka sebenarnya;
    // Map cadangan (hitungan dalam halaman ini) dipakai bila server lama.
    const pageGroups = new Map();
    if (state.sort === 'recent') {
      state.items.forEach((s) => {
        const key = s.flag_since || '';
        pageGroups.set(key, (pageGroups.get(key) || 0) + 1);
      });
    }
    const groupCount = (key) => state.groups[key] ?? pageGroups.get(key) ?? 0;

    // URL lengkap (path + query sekarang) supaya tautan "tab baru" memuat ulang
    // app di rute yang sama — konsisten dengan Stock List.
    const analysisUrl = `${location.pathname}${location.search}#/saham/stocks`;

    const rows = [];
    let lastGroup = null;
    state.items.forEach((s) => {
      const group = state.sort === 'recent' ? (s.flag_since || '') : null;
      if (group && group !== lastGroup) {
        lastGroup = group;
        rows.push(`<tr class="pemantauan-page__group">
          <td colspan="4">${escapeHtml(fmtDate(group))} · ${escapeHtml(groupCount(group))} stocks
            <span class="pemantauan-page__tone">(${escapeHtml(relLabel(group))})</span></td>
        </tr>`);
      }

      const delisted = s.label_delisted === 1;
      const badge = DelistedBadge({
        labelDelisted: s.label_delisted,
        stockStatus: s.stock_status,
        statusReason: s.status_reason,
        small: true,
        nowrap: true,
      });
      const statusHtml = badge ? badge.outerHTML : '';
      const sectorBadge = StockSectorBadge(s.sector, true);
      const eyeTitle = escapeHtml(delisted ? 'Stock has been delisted' : `Analysis of ${s.ticker} (opens in new tab)`);
      const open = state.expanded === s.ticker;

      rows.push(`
        <tr class="pemantauan-page__row" data-ticker="${escapeHtml(s.ticker)}">
          <td>
            ${delisted
              ? `<span class="pemantauan-page__ticker pemantauan-page__ticker--delisted">${escapeHtml(s.ticker)}</span>`
              : `<a href="${escapeHtml(analysisUrl)}" target="_blank" rel="noopener" class="pemantauan-page__ticker"
                   title="Analysis of ${escapeHtml(s.ticker)} (opens in new tab)"
                   data-ticker="${escapeHtml(s.ticker)}">${escapeHtml(s.ticker)}</a>`}
            <div class="pemantauan-page__name">${escapeHtml(s.company_name)}
              ${sectorBadge ? sectorBadge.outerHTML : ''}
              ${statusHtml ? ` ${statusHtml}` : ''}</div>
          </td>
          <td class="pemantauan-page__flags">${flagChips(s, 3)}</td>
          <td class="pemantauan-page__since">${escapeHtml(fmtDate(s.flag_since))}
            <span>${escapeHtml(relLabel(s.flag_since))}</span></td>
          <td><div class="table__actions">
            <button type="button" class="btn btn--ghost btn--sm pemantauan-page__expand"
                    data-expand="${escapeHtml(s.ticker)}" aria-expanded="${open}"
                    aria-label="${open ? 'Close' : 'Open'} details for ${escapeHtml(s.ticker)}"
                    title="${open ? 'Close details' : 'See all flags'}">${icons['chevron-down']}</button>
            ${delisted
              ? `<button class="btn btn--ghost btn--sm" disabled title="${eyeTitle}" aria-label="${eyeTitle}">${icons['eye']}</button>`
              : `<a class="btn btn--ghost btn--sm" href="${escapeHtml(analysisUrl)}" target="_blank" rel="noopener"
                   title="${eyeTitle}" aria-label="${eyeTitle}"
                   data-ticker="${escapeHtml(s.ticker)}">${icons['eye']}</a>`}
          </div></td>
        </tr>`);

      if (open) rows.push(detailRowHtml(s, analysisUrl));
    });

    const table = createEl('table', { class: 'table pemantauan-page__table' });
    table.innerHTML = `
      <thead><tr>
        <th>Stock</th><th>Flag</th><th>Since</th><th></th>
      </tr></thead>
      <tbody>${rows.join('')}</tbody>`;
    tableWrap.appendChild(table);

    // Klik baris (atau tombol ⌄) → expand/tutup detail di tempat.
    // Tautan & tombol aksi di dalam baris punya perilakunya sendiri.
    table.addEventListener('click', (e) => {
      const link = e.target.closest('a[data-ticker]');
      if (link) { localStorage.setItem('stocks_initial_ticker', link.dataset.ticker); return; }
      const exp = e.target.closest('.pemantauan-page__expand');
      if (exp) { toggleExpand(exp.dataset.expand); return; }
      if (e.target.closest('a, .table__actions, button')) return;
      const tr = e.target.closest('tr.pemantauan-page__row');
      if (tr) toggleExpand(tr.dataset.ticker);
    });
  }

  function toggleExpand(ticker) {
    state.expanded = state.expanded === ticker ? null : ticker;
    renderTable();
    // Pertahankan fokus keyboard pada baris yang sama setelah render ulang.
    const btn = [...tableWrap.querySelectorAll('[data-expand]')]
      .find((b) => b.dataset.expand === ticker);
    if (btn) btn.focus();
  }

    function renderPagination() {
    if (state.total === 0) { pagination.innerHTML = ''; return; }

    pagination.innerHTML = pagerHtml({
      page: state.page, perPage: state.perPage, total: state.total,
      prevGlobal: 'pemantauanPrev', nextGlobal: 'pemantauanNext',
      indicatorClass: 'pemantauan-page__page-indicator',
      infoHtml: pageInfoText(state.page, state.perPage, state.total),
      buttonType: true,
    });
  }

  // ── Data ────────────────────────────────────────────────────────────────

  async function muatPemantauan() {
    const epoch = ++state.epoch;
    tableWrap.innerHTML = '<div class="skeleton" style="height:240px;width:100%;border-radius:6px;"></div>';
    pagination.innerHTML = '';
    try {
      const data = await Api.get('/idx/monitoring', {
        q: state.q,
        severity: state.severity,
        sort: state.sort,
        limit: state.perPage,
        offset: (state.page - 1) * state.perPage,
      });
      if (epoch !== state.epoch) return;
      if (!data || !Array.isArray(data.items)) throw new Error('unexpected response (session may have expired)');
      state.items = data.items;
      state.total = data.total ?? data.items.length;
      state.counts = data.counts || { danger: null, warning: null, flagged: null, clean: null };
      state.dataDate = data.data_date || null;
      state.latestFlag = data.latest_flag || null;
      state.groups = data.groups || {};
      state.error = '';
    } catch (e) {
      if (epoch !== state.epoch) return;
      state.items = [];
      state.total = 0;
      state.counts = { danger: null, warning: null, flagged: null, clean: null };
      state.error = e.message || String(e);
    }
    renderDate();
    renderSummary();
    renderTotal();
    renderTable();
    renderPagination();
  }

  function setFilter(severity) {
    // Klik kartu yang sama → kembali ke tampilan semua yang ter-flag.
    state.severity = state.severity === severity ? 'flagged' : severity;
    state.page = 1;
    state.expanded = null;
    muatPemantauan();
  }

  // ── Events ──────────────────────────────────────────────────────────────

  summary.addEventListener('click', (e) => {
    const card = e.target.closest('[data-severity]');
    if (!card || card.dataset.severity === '__latest__') return;
    setFilter(card.dataset.severity);
  });

  header.querySelector('#pm-refresh').addEventListener('click', () => muatPemantauan());

  const searchWrap = toolbar.querySelector('#pm-search-wrap');
  const searchInput = toolbar.querySelector('#pm-search');
  const clearBtn = toolbar.querySelector('#pm-clear');

  searchInput.addEventListener('input', (e) => {
    state.q = e.target.value.trim();
    searchWrap.classList.toggle('has-clear', state.q !== '');
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      state.page = 1;
      state.expanded = null;
      muatPemantauan();
    }, 400);
  });

  clearBtn.addEventListener('click', () => {
    state.q = '';
    searchInput.value = '';
    searchWrap.classList.remove('has-clear');
    state.page = 1;
    state.expanded = null;
    muatPemantauan();
    searchInput.focus();
  });

  toolbar.querySelector('#pm-sort').addEventListener('change', (e) => {
    state.sort = e.target.value;
    state.page = 1;
    state.expanded = null;
    muatPemantauan();
  });

  const prevFn = () => {
    if (state.page > 1) { state.page--; state.expanded = null; muatPemantauan(); }
  };
  const nextFn = () => {
    const totalPages = Math.ceil(state.total / state.perPage);
    if (state.page < totalPages) { state.page++; state.expanded = null; muatPemantauan(); }
  };
  window.pemantauanPrev = prevFn;
  window.pemantauanNext = nextFn;

  container._cleanup = () => {
    state.epoch++;
    if (window.pemantauanPrev === prevFn) delete window.pemantauanPrev;
    if (window.pemantauanNext === nextFn) delete window.pemantauanNext;
    clearTimeout(debounce);
  };

  // Init
  renderSummary();
  muatPemantauan();

  return container;
}
