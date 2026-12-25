/* ui/pagination.js — Aritmetika & markup pagination bersama.
   Kontrak global window.*Next/Prev tetap milik halaman masing-masing
   (adaptor tipis di halaman); modul ini menyediakan hitungan halamannya
   dan HTML kontrolnya. Nama global divalidasi sebagai identifier sebelum
   masuk atribut onclick; infoHtml adalah HTML tepercaya milik caller
   (mis. badge statis), bukan data API mentah. */
import { escapeHtml } from '../utils/dom.js';

export function pageInfo(page, perPage, total) {
  return {
    totalPages: Math.ceil(total / perPage),
    first: (page - 1) * perPage + 1,
    last: Math.min(page * perPage, total),
  };
}

export function pageInfoText(page, perPage, total, noun = 'stocks', suffix = '') {
  const { first, last } = pageInfo(page, perPage, total);
  return `Showing ${first}–${last} of ${Number(total) || 0} ${escapeHtml(noun)}${escapeHtml(suffix)}`;
}

const GLOBAL_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const onclickAttr = (name) => (GLOBAL_NAME.test(name || '') ? ` onclick="window.${name}()"` : '');

export function pagerHtml({ page, perPage, total, prevGlobal, nextGlobal, indicatorClass, infoHtml, infoStyle = 'font-size:var(--text-sm);color:var(--c-text-3);', buttonType = false }) {
  const { totalPages } = pageInfo(page, perPage, total);
  const typeAttr = buttonType ? ' type="button"' : '';
  const safePage = Number(page) || 0;
  const safeTotalPages = Number(totalPages) || 0;
  return `
      <span style="${escapeHtml(infoStyle)}">
        ${infoHtml}
      </span>
      <div style="display:flex;gap:var(--s-2);align-items:center;">
        <button${typeAttr} class="btn btn--ghost btn--sm" ${safePage <= 1 ? 'disabled' : ''}${onclickAttr(prevGlobal)}>Prev</button>
        <span class="${escapeHtml(indicatorClass)}" aria-label="Page ${safePage} of ${safeTotalPages}">${safePage} / ${safeTotalPages}</span>
        <button${typeAttr} class="btn btn--ghost btn--sm" ${safePage >= safeTotalPages ? 'disabled' : ''}${onclickAttr(nextGlobal)}>Next</button>
      </div>
    `;
}
