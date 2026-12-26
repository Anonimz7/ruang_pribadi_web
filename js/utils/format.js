/* utils/format.js — Pemformat angka, tanggal, dan ukuran berkas bersama.
   (toTs tinggal di ui/chart.js, bersama normalizeDate.)
   Satu-satunya rumah bagi fungsi-fungsi ini; halaman tidak lagi
   menggulung salinannya sendiri. */
export function fmtPrice(v) {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return '-';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Number(v));
}

export function formatNilaiSingkat(v) {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return '-';
  const n = Number(v), s = n < 0 ? '-' : '', a = Math.abs(n);
  if (a >= 1e12) return s + (a / 1e12).toFixed(1) + 'T';
  if (a >= 1e9) return s + (a / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return s + (a / 1e6).toFixed(1) + 'M';
  return s + a.toFixed(0);
}

export function formatBytes(bytes) {
  if (bytes == null || bytes === '' || !Number.isFinite(Number(bytes)) || Number(bytes) < 0) return '-';
  bytes = Number(bytes);
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export function dateLabel(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d)) return String(dateStr);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

export function dateLabelYear(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d)) return String(dateStr);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}
