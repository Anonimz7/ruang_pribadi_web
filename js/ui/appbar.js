/* ui/appbar.js — Top app bar */
import { store, subscribe } from '../core/state.js';
import { navigate } from '../core/router.js';
import { Auth } from '../core/auth.js';
import { icons } from './icons.js';
import { showLogin } from '../pages/login-modal.js';
import { createThemeToggle } from './theme-toggle.js';
import { escapeHtml } from '../utils/dom.js';

export function createAppBar() {
  const el = document.createElement('header');
  el.className = 'appbar';

  // Menu button (mobile)
  const menuBtn = document.createElement('button');
  menuBtn.className = 'appbar__menu-btn';
  menuBtn.innerHTML = icons['menu'];
  menuBtn.setAttribute('aria-label', 'Open menu');
  menuBtn.addEventListener('click', () => {
    store.drawerOpen = !store.drawerOpen;
  });
  el.appendChild(menuBtn);

  // Title
  const title = document.createElement('div');
  title.className = 'appbar__title';
  title.textContent = 'Personal Space';
  el.appendChild(title);

  // Actions
  const actions = document.createElement('div');
  actions.className = 'appbar__actions';

  // Theme toggle
  actions.appendChild(createThemeToggle().el);

  // Home button (di tengah antara theme & login)
  const homeBtn = document.createElement('button');
  homeBtn.className = 'appbar__btn tooltip';
  homeBtn.innerHTML = icons['grid'];
  homeBtn.setAttribute('aria-label', 'Home');
  homeBtn.title = 'Home';
  homeBtn.addEventListener('click', () => {
    navigate('/');
    store.drawerOpen = false;
  });
  actions.appendChild(homeBtn);

  // Login/Logout button (reactive)
  const loginBtn = document.createElement('button');
  loginBtn.className = 'btn btn--primary btn--sm';
  loginBtn.setAttribute('aria-label', 'Login / Logout');

  // Satu listener untuk seumur tombol: updateLoginBtn dipanggil tiap
  // token/username berubah, jadi addEventListener di dalamnya menumpuk
  // handler (logout/showLogin jalan berkali-kali per klik).
  let loggingOut = false;
  loginBtn.addEventListener('click', async () => {
    if (!store.token) {
      showLogin();
      return;
    }
    if (loggingOut) return;
    loggingOut = true;
    try {
      await Auth.logout();
      window.location.hash = '/';
      window.location.reload();
    } finally {
      loggingOut = false;
    }
  });

  const updateLoginBtn = () => {
    if (store.token) {
      const displayName = store.username || 'User';
      loginBtn.innerHTML = `
        <span style="font-size:13px;font-weight:500;">${escapeHtml(displayName)}</span>
        <span style="margin-left:4px;">${icons['log-out']}</span>
      `;
      loginBtn.title = 'Logout';
    } else {
      loginBtn.innerHTML = `<span class="login-text">Login</span>`;
      loginBtn.title = 'Login';
    }
  };

  updateLoginBtn();
  actions.appendChild(loginBtn);

  // React to auth changes
  subscribe('token', updateLoginBtn);
  subscribe('username', updateLoginBtn);

  el.appendChild(actions);

  // Update title based on page
  subscribe('currentPage', (path) => {
    const map = {
      '/': 'Home',
      '/profile': 'Profile',
      '/quiz': 'Quiz',
      '/games': 'Games',
      '/math-speed': 'Math Speed',
      '/password': 'Password Generator',
      '/gacha': 'Gacha Luck',
      '/rolling': 'Rolling Yes/No',
      '/diagram': 'Code Diagram',
      '/bahasa': 'Language',
      '/video': 'Video Downloader',
      '/video-history': 'Video History',
      '/color-palate': 'Color Palate',
      '/math-dasar': 'Math Dasar',
      '/bacak': 'CSV Shuffler',
      '/tint-shade': 'Tint & Shade',
      '/color-blind': 'Edukasi Warna',
      '/jepunese': 'Jepunese',
      '/bahasa-interaktif': 'Bahasa Interaktif',
      '/type-writing': 'Type Writing',
      '/math-speed-legacy': 'Math Speed (Old)',
      '/saham/news': 'News Intelligence',
      '/saham/stocks': 'IDX Stocks',
      '/saham/stock-list': 'Stock List',
      '/saham/market': 'Market Radar',
      '/saham/reports': 'Reports',
      '/saham/admin/dashboard': 'Server Dashboard',
      '/saham/admin/users': 'User Permissions',
      '/saham/admin/backup': 'Backup System',
      '/saham/admin/sitemaps': 'Sitemaps',
      '/saham/admin/proxies': 'Proxy Scraper',
      '/saham/admin/reports': 'Reports Admin',
      '/saham/admin/stock-status': 'Stock Status',
      '/saham/admin/idx-upload': 'IDX Upload',
    };
    title.textContent = map[path] || 'Personal Space';
  });

  return el;
}
