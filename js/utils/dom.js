/* utils/dom.js — DOM helpers */
export const $ = (sel, ctx = document) => ctx.querySelector(sel);
export const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
export const on = (el, evt, fn, opts) => el.addEventListener(evt, fn, opts);
export const off = (el, evt, fn) => el.removeEventListener(evt, fn);

// PENTING (audit keamanan 2026-12-22, temuan K-3):
// Semua data tak tepercaya (username, judul/URL berita hasil scraping,
// nama perusahaan) yang masuk innerHTML wajib lewat escapeHtml, dan URL
// untuk href wajib lewat safeUrl. JWT tersimpan di localStorage, jadi
// satu XSS yang lolos berarti token admin bisa dicuri utuh.
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function safeUrlRaw(value) {
  try {
    const url = new URL(String(value ?? ''), window.location.origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '#';
    return url.href;
  } catch {
    return '#';
  }
}

// Untuk interpolasi ke atribut HTML; untuk properti DOM pakai safeUrlRaw.
export function safeUrl(value) {
  return escapeHtml(safeUrlRaw(value));
}

// Nilai interpolasi di-escape secara default agar data tak tepercaya tidak
// menjadi markup; markup tepercaya harus lewat unsafeHtml agar eksplisit.
export function html(strings, ...values) {
  const tmpl = document.createElement('template');
  tmpl.innerHTML = strings.reduce(
    (acc, str, i) => acc + str + (i < values.length ? escapeHtml(values[i]) : ''),
    '',
  );
  return tmpl.content;
}

// Hanya untuk markup yang sepenuhnya tepercaya (literal dari kode sendiri);
// jangan pernah untuk data server atau pengguna.
export function unsafeHtml(strings, ...values) {
  const tmpl = document.createElement('template');
  tmpl.innerHTML = strings.reduce((acc, str, i) => acc + str + (values[i] ?? ''), '');
  return tmpl.content;
}

export function createEl(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v);
  });
  children.forEach(c => el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
  return el;
}
