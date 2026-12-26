/* core/menu-config.js — Loads menu config (mirrors Flutter AppConfig.load).
 * Dua sumber:
 *   - STATIC  assets/config/menu_config.json  → metadata UI (label, icon,
 *     portal, inDrawer, urutan) + fallback minTier.
 *   - SERVER  GET /api/meta/apps               → minTier OTORITATIF dari
 *     backend apps_tier_*.json (server menang; static hanya fallback).
 */
import { icons } from '../ui/icons.js';
import { ApiConfig } from './api-config.js';

// Maps Flutter IconData names to our icon registry keys
const iconMap = {
  'Icons.person': 'user',
  'Icons.calculate': 'calculate',
  'Icons.password': 'key',
  'Icons.casino': 'dice',
  'Icons.dice': 'dice',
  'Icons.change_circle': 'target',
  'Icons.account_tree': 'git-branch',
  'Icons.translate': 'globe',
  'Icons.download': 'download',
  'Icons.article': 'newspaper',
  'Icons.candlestick_chart': 'trending-up',
  'Icons.list_alt': 'list',
  'Icons.radar': 'radar',
  'Icons.receipt_long': 'file-text',
  'Icons.admin_panel_settings': 'users',
  'Icons.dashboard': 'monitor',
  'Icons.language': 'map',
  'Icons.hub': 'link',
  'Icons.backup': 'database',
  'Icons.shield': 'shield',
  'Icons.upload_file': 'upload',
  'Icons.history': 'history',
  'Icons.visibility': 'eye',
  'Icons.help': 'help-circle',
  'Icons.grid': 'grid',
  'Icons.book_open': 'book-open',
  'Icons.layers': 'layers',
  'Icons.show_chart': 'trending-up',
};

/** Portal registry — single source of truth for portal ids */
export const PORTALS = {
  saham: {
    id: 'saham',
    label: 'Stocks',
    icon: 'trending-up',
    route: '/saham',
    defaultPage: '/saham',
    sections: ['market', 'admin'],
  },
};

export function getPortal(portalId) {
  return PORTALS[portalId] || null;
}

let menuCache = null;

export async function fetchMenuConfig() {
  if (menuCache) return menuCache;

  const [staticRes, serverRes] = await Promise.all([
    fetch('/assets/config/menu_config.json'),
    // Server = sumber tunggal aturan akses; gagal/tidak responsif → fallback static
    fetch(ApiConfig.url('/meta/apps'), { signal: AbortSignal.timeout(6000) }).catch(() => null),
  ]);

  const staticData = await staticRes.json();
  const serverApps = serverRes && serverRes.ok ? (await serverRes.json()).apps || [] : [];
  const serverMinTier = Object.fromEntries(serverApps.map((a) => [a.key, a.minTier]));

  menuCache = staticData.apps.map((app) => ({
    key: app.key,
    icon: iconMap[app.icon] || 'help-circle',
    label: app.label,
    section: app.section,
    portal: app.portal || null,
    // Item dengan inDrawer=false tidak dirender di drawer (mis. Profile
    // yang hanya dibuka lewat pop-up dari chip user di landing).
    inDrawer: app.inDrawer !== false,
    // minTier: server otoritatif; fallback static; tidak ada
    // keduanya = null dan canAccess menolak (E3 default-deny),
    // bukan tier dasar yang membuka untuk guest.
    minTier: Number.isFinite(serverMinTier[app.key])
      ? serverMinTier[app.key]
      : (Number.isFinite(app.minTier) ? app.minTier : null),
  }));
  return menuCache;
}

// Section -> human-readable label + route mapping
export const MENU_SECTIONS = [
  { value: 'system', label: 'System', path: '/' },
  { value: 'menu', label: 'TOOLS', path: '/tools' },
  { value: 'quiz', label: 'Quiz', path: '/quiz' },
  { value: 'games', label: 'Games', path: '/games' },
  { value: 'market', label: 'Market', path: '/saham/news' },
  { value: 'admin', label: 'Admin', path: '/saham/admin/dashboard' },
];

// ── Landing config (kartu portal di halaman landing) ─────────────────────────
let landingCache = null;

/**
 * Load kartu landing dari menu_config.json (array 'landing').
 * Setiap entri punya minTier — dirender dinamis oleh halaman landing.
 */
export async function fetchLandingConfig() {
  if (landingCache) return landingCache;
  const res = await fetch('/assets/config/menu_config.json');
  const data = await res.json();
  landingCache = (data.landing || []).map((m) => ({
    key: m.key,
    num: m.num,
    label: m.label,
    desc: m.desc,
    small: m.small,
    route: m.route,
    status: m.status,
    minTier: Number.isFinite(m.minTier) ? m.minTier : 3,
  }));
  return landingCache;
}

// Menu key -> route path (mirrors Flutter drawer paths)
export const ROUTE_MAP = {
  profile: '/profile',
  math_speed: '/math-speed',
  password_generator: '/password',
  gacha_luck: '/gacha',
  rolling: '/rolling',
  code_diagram: '/diagram',
  language: '/bahasa',
  news: '/saham/news',
  stocks: '/saham/stocks',
  stock_list: '/saham/stock-list',
  ihsg_radar: '/saham/market',
  kepemilikan_asing: '/saham/kepemilikan-asing',
  reports: '/saham/reports',
  index_saham: '/saham/index',
  monte_carlo: '/saham/monte-carlo',
  simulasi_iseng: '/saham/simulasi-iseng',
  pemantauan: '/saham/pemantauan',
  market_data: '/saham/market-data',
  bkpm: '/saham/bkpm',
  scenario: '/saham/scenario',
  video_downloader: '/video',
  user_permissions: '/saham/admin/users',
  server_dashboard: '/saham/admin/dashboard',
  sitemaps: '/saham/admin/sitemaps',
  proxies: '/saham/admin/proxies',
  backup: '/saham/admin/backup',
  stock_status: '/saham/admin/stock-status',
  idx_upload: '/saham/admin/idx-upload',
  data_monitoring: '/saham/admin/data-monitoring',
  // Tools baru (dikonversi dari HTML standalone)
  color_palate: '/color-palate',
  math_dasar: '/math-dasar',
  csv_shuffler: '/bacak',
  tint_shade: '/tint-shade',
  color_vision: '/color-blind',
  jepunese: '/jepunese',
  bahasa_interaktif: '/bahasa-interaktif',
  type_writing: '/type-writing',
  math_speed_legacy: '/math-speed-legacy',
};

// Menu key -> URL yang dibuka di tab baru (tool HTML standalone, tanpa konversi SPA)
export const EXTERNAL_URLS = {
  deck_of_cards: '/js/pages/games/deck-of-cards-old/index.html',
  hlr: '/js/pages/quiz/nalar-quest/hlr.html',
  math: '/js/pages/quiz/nalar-quest/math.html',
  lang: '/js/pages/quiz/nalar-quest/bahasa.html',
};