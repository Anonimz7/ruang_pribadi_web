/* core/router.js — Hash router with lazy page loading (portal-aware) */
import { $ } from '../utils/dom.js';
import { store, subscribe } from './state.js';
import { loadSession, Auth } from './auth.js';
import { fetchMenuConfig } from './menu-config.js';
import { showLogin } from '../pages/login-modal.js';

const moduleCache = new Map();
let currentPageModule = null;

/**
 * E3: tabel route -> akses, lengkap untuk setiap route di bawah.
 * Bentuk entri:
 *   { public: true }              tanpa login
 *   { login: true }               login saja, tier apa pun
 *   { minTier: n }                rank <= n (login tersirat bila n < 3)
 *   { app: key, fallbackMinTier } minTier otoritatif dari menu
 *                                 config server; fallback hanya bila
 *                                 app tidak ada di config
 * Route tanpa entri di tabel ini DITOLAK (default-deny): route
 * baru tidak otomatis terbuka untuk guest hanya karena lupa
 * didaftarkan di sini. Backend tetap otoritas akhir.
 */
export const ROUTE_ACCESS = {
  '/': { public: true },
  '/tools': { public: true },
  '/quiz': { public: true },
  '/games': { public: true },
  '/profile': { login: true },
  // Portal Saham: hub + market tier member (2), admin tier admin (0)
  '/saham': { minTier: 2 },
  '/saham/news': { app: 'news', fallbackMinTier: 2 },
  '/saham/stocks': { app: 'stocks', fallbackMinTier: 2 },
  '/saham/stock-list': { app: 'stock_list', fallbackMinTier: 2 },
  '/saham/market': { app: 'ihsg_radar', fallbackMinTier: 2 },
  '/saham/kepemilikan-asing': { app: 'kepemilikan_asing', fallbackMinTier: 2 },
  '/saham/reports': { app: 'reports', fallbackMinTier: 2 },
  '/saham/index': { minTier: 2 },
  '/saham/monte-carlo': { app: 'monte_carlo', fallbackMinTier: 2 },
  '/saham/simulasi-iseng': { app: 'simulasi_iseng', fallbackMinTier: 2 },
  '/saham/pemantauan': { app: 'pemantauan', fallbackMinTier: 2 },
  '/saham/market-data': { app: 'market_data', fallbackMinTier: 2 },
  '/saham/bkpm': { app: 'bkpm', fallbackMinTier: 2 },
  '/saham/scenario': { app: 'scenario', fallbackMinTier: 2 },
  '/saham/admin/dashboard': { app: 'server_dashboard', fallbackMinTier: 0 },
  '/saham/admin/users': { app: 'user_permissions', fallbackMinTier: 0 },
  '/saham/admin/backup': { app: 'backup', fallbackMinTier: 0 },
  '/saham/admin/sitemaps': { app: 'sitemaps', fallbackMinTier: 0 },
  '/saham/admin/proxies': { app: 'proxies', fallbackMinTier: 0 },
  '/saham/admin/reports': { minTier: 0 },
  '/saham/admin/stock-status': { app: 'stock_status', fallbackMinTier: 0 },
  '/saham/admin/idx-upload': { app: 'idx_upload', fallbackMinTier: 0 },
  '/saham/admin/data-monitoring': { app: 'data_monitoring', fallbackMinTier: 0 },
  // Tools & Quiz non-portal: tier dari menu config, fallback premium (1)
  '/math-speed': { app: 'math_speed', fallbackMinTier: 1 },
  '/math-speed-legacy': { app: 'math_speed_legacy', fallbackMinTier: 1 },
  '/password': { app: 'password_generator', fallbackMinTier: 1 },
  '/gacha': { app: 'gacha_luck', fallbackMinTier: 1 },
  '/rolling': { app: 'rolling', fallbackMinTier: 1 },
  '/diagram': { app: 'code_diagram', fallbackMinTier: 1 },
  '/bahasa': { app: 'language', fallbackMinTier: 1 },
  '/video': { app: 'video_downloader', fallbackMinTier: 1 },
  '/video-history': { app: 'video_downloader', fallbackMinTier: 1 },
  '/color-palate': { app: 'color_palate', fallbackMinTier: 1 },
  '/math-dasar': { app: 'math_dasar', fallbackMinTier: 1 },
  '/bacak': { app: 'csv_shuffler', fallbackMinTier: 1 },
  '/tint-shade': { app: 'tint_shade', fallbackMinTier: 1 },
  '/color-blind': { app: 'color_vision', fallbackMinTier: 1 },
  '/jepunese': { app: 'jepunese', fallbackMinTier: 1 },
  '/bahasa-interaktif': { app: 'bahasa_interaktif', fallbackMinTier: 1 },
  '/type-writing': { app: 'type_writing', fallbackMinTier: 1 },
};

const routes = {
  '/': () => import('../pages/saham/landing.js'),
  '/profile': () => import('../pages/saham/profile.js'),
  '/saham': () => import('../pages/saham/hub.js'),
  // Landing menu (hub Tools, Quiz, Games)
  '/tools': () => import('../pages/tools/tools.js'),
  '/quiz': () => import('../pages/quiz/quiz.js'),
  '/games': () => import('../pages/games/games.js'),
  // Tools & Quiz — tetap flat (belum di-portal-kan)
  '/math-speed': () => import('../pages/quiz/math-speed-2/math-speed.js'),
  '/password': () => import('../pages/tools/password-gen/password-gen.js'),
  '/gacha': () => import('../pages/games/gacha/gacha.js'),
  '/rolling': () => import('../pages/games/rolling/rolling.js'),
  '/diagram': () => import('../pages/tools/diagram/diagram.js'),
  '/bahasa': () => import('../pages/quiz/bahasa/bahasa.js'),
  '/video': () => import('../pages/tools/video/video.js'),
  '/video-history': () => import('../pages/tools/video/video-history.js'),
  // Portal Saham
  '/saham/news': () => import('../pages/saham/news.js'),
  '/saham/stocks': () => import('../pages/saham/stocks.js'),
  '/saham/stock-list': () => import('../pages/saham/stock-list.js'),
  '/saham/market': () => import('../pages/saham/market.js'),
  '/saham/kepemilikan-asing': () => import('../pages/saham/kepemilikan-asing.js'),
  '/saham/reports': () => import('../pages/saham/reports.js'),
  '/saham/index': () => import('../pages/saham/index-saham.js'),
  '/saham/monte-carlo': () => import('../pages/saham/monte-carlo.js'),
  '/saham/simulasi-iseng': () => import('../pages/saham/simulasi-iseng.js'),
  '/saham/pemantauan': () => import('../pages/saham/pemantauan.js'),
  '/saham/market-data': () => import('../pages/saham/market-data.js'),
  '/saham/bkpm': () => import('../pages/saham/bkpm.js'),
  '/saham/scenario': () => import('../pages/saham/scenario.js'),
  '/saham/admin/dashboard': () => import('../pages/saham/admin/dashboard.js'),
  '/saham/admin/users': () => import('../pages/saham/admin/users.js'),
  '/saham/admin/backup': () => import('../pages/saham/admin/backup.js'),
  '/saham/admin/sitemaps': () => import('../pages/saham/admin/sitemaps.js'),
  '/saham/admin/proxies': () => import('../pages/saham/admin/proxies.js'),
  '/saham/admin/reports': () => import('../pages/saham/admin/reports.js'),
  '/saham/admin/stock-status': () => import('../pages/saham/admin/stock-status.js'),
  '/saham/admin/idx-upload': () => import('../pages/saham/admin/idx-upload.js'),
  '/saham/admin/data-monitoring': () => import('../pages/saham/admin/data-monitoring.js'),
  // Tools — dikonversi dari HTML standalone ke ES module
  '/color-palate': () => import('../pages/tools/Color-Palate/color-palate.js'),
  '/math-dasar': () => import('../pages/quiz/Math-Dasar/math-dasar.js'),
  '/bacak': () => import('../pages/tools/bacak/bacak.js'),
  '/tint-shade': () => import('../pages/tools/Color-Tint-Shade/color-tint-shade.js'),
  '/color-blind': () => import('../pages/tools/color-blind/color-blind.js'),
  '/jepunese': () => import('../pages/tools/jepunese/jepunese.js'),
  '/bahasa-interaktif': () => import('../pages/tools/Pembelajaran-Bahasa-Interaktif/bahasa-interaktif.js'),
  '/type-writing': () => import('../pages/tools/type-writing/type-writing.js'),
  '/math-speed-legacy': () => import('../pages/quiz/math-speed/math-speed.js'),
};

/**
 * Normalize a path: '/saham/admin' → dashboard admin portal.
 * '/saham' sendiri = hub portal (halaman pilihan), bukan redirect otomatis.
 */
function normalizePath(path) {
  if (path === '/saham/admin') return '/saham/admin/dashboard';
  return path;
}

/**
 * Check if the current user can access the given route.
 * Returns { allowed: bool, reason: string|null }
 * Default-deny: route dikenal tanpa entri ROUTE_ACCESS ditolak.
 */
export async function checkAccess(path) {
  const routeModule = routes[path];
  if (!routeModule) return { allowed: false, reason: 'Page not found.' };

  const access = ROUTE_ACCESS[path];
  if (!access) {
    return { allowed: false, reason: 'Access Restricted' };
  }
  if (access.public) return { allowed: true, reason: null };
  if (access.login) {
    return store.token
      ? { allowed: true, reason: null }
      : { allowed: false, reason: 'login_required' };
  }

  let minTier = access.minTier;
  if (access.app) {
    const menu = await fetchMenuConfig();
    const app = menu.find((a) => a.key === access.app);
    minTier = Number.isFinite(app?.minTier)
      ? app.minTier
      : access.fallbackMinTier;
  }
  if (!Auth.canAccess(access.app || path, minTier)) {
    return {
      allowed: false,
      reason: store.token
        ? 'Access requires a higher tier.'
        : 'login_required',
    };
  }
  // Rank guest (3) bisa lolos minTier 3 tanpa login; tier di
  // bawah itu selalu butuh sesi sungguhan.
  if (minTier < 3 && !store.token) {
    return { allowed: false, reason: 'login_required' };
  }
  return { allowed: true, reason: null };
}

export async function navigate(path, push = true) {
  const app = $('#page-root');
  if (!app) return;

  // Dukungan query di hash: '#/saham/index?id=3' -> rute '/saham/index'
  // + store.routeQuery = 'id=3' untuk dibaca halaman. URL lengkap tetap
  // dipertahankan di hash & pendingRoute.
  const qIdx = path.indexOf('?');
  const rawBase = qIdx >= 0 ? path.slice(0, qIdx) : path;
  const query = qIdx >= 0 ? path.slice(qIdx + 1) : '';
  path = normalizePath(rawBase);
  const fullPath = query ? `${path}?${query}` : path;

  // Sinkronkan portal aktif (drawer menyempit saat berada di dalam portal)
  store.activePortal = path.startsWith('/saham') ? 'saham' : null;

  // Check access before proceeding
  const { allowed, reason } = await checkAccess(path);
  if (!allowed) {
    if (reason === 'login_required') {
      // Show login modal directly (no page redirect)
      store.pendingRoute = fullPath;
      store.activePortal = null;
      showLogin();
      return;
    } else {
      app.innerHTML = `<div class="empty"><div class="empty__title">Access Restricted</div><div class="empty__desc">${reason}</div></div>`;
      return;
    }
  }

  // Close login modal if open (it lives in body, not page-root)
  const existingModal = document.querySelector('.login-modal');
  if (existingModal) {
    existingModal.remove();
  }

  // Cleanup previous page module
  if (currentPageModule) {
    if (typeof currentPageModule.destroy === 'function') {
      currentPageModule.destroy();
    }
    if (app._cleanup) {
      app._cleanup();
      app._cleanup = null;
    }
  }

  app.innerHTML = '';
  const skeleton = document.createElement('div');
  skeleton.className = 'skeleton';
  skeleton.style.cssText = 'height:200px;width:100%;border-radius:10px;';
  app.appendChild(skeleton);

  const loader = routes[path] || routes['/'];
  try {
    const mod = moduleCache.has(path) ? moduleCache.get(path) : await loader();
    if (!moduleCache.has(path)) moduleCache.set(path, mod);
    currentPageModule = mod;
    app.innerHTML = '';
    store.routeQuery = query;
    const page = mod.render ? mod.render() : mod.default?.render?.();
    if (page) {
      app.appendChild(page);
      // Store cleanup if the page provides one via _cleanup
      if (typeof page._cleanup === 'function') {
        app._cleanup = page._cleanup;
      }
    } else {
      console.warn('[Router] Page render returned null or no render function');
    }
    store.currentPage = path;
    if (push) window.location.hash = fullPath;
    window.scrollTo(0, 0);
  } catch (err) {
    console.error('[Router] Page load error:', err);
    const wrap = document.createElement('div');
    wrap.className = 'empty';
    wrap.innerHTML = `
      <div class="empty__title">Page Failed to Load</div>
      <div class="empty__desc">The page module could not be loaded${err?.name ? ' (' + err.name + ')' : ''}. The browser cache may still hold an old failure — try reloading.</div>
    `;
    const btn = document.createElement('button');
    btn.className = 'btn btn--primary';
    btn.textContent = 'Muat Ulang';
    btn.addEventListener('click', () => window.location.reload());
    wrap.appendChild(btn);
    app.innerHTML = '';
    app.appendChild(wrap);
  }
}

export async function initRouter() {
  // Restore saved session on startup (mirrors Flutter's _client.loadSession())
  await loadSession();
  if (store.token) {
    await Auth.me().catch(() => {});
  }

  const tanganiRute = () => {
    const h = location.hash.slice(1) || '/';
    navigate(h, false);
  };
  window.addEventListener('hashchange', tanganiRute);
  await navigate(location.hash.slice(1) || '/', false);
}