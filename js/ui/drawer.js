/* ui/drawer.js — Dynamic side navigation driven by tier (portal-aware) */
import { store, subscribe } from '../core/state.js';
import { Auth } from '../core/auth.js';
import { fetchMenuConfig, ROUTE_MAP, MENU_SECTIONS, EXTERNAL_URLS, getPortal } from '../core/menu-config.js';
import { navigate } from '../core/router.js';
import { icons } from './icons.js';
import { showLogin } from '../pages/login-modal.js';
import { escapeHtml, safeUrlRaw } from '../utils/dom.js';

let menuConfig = null;

/**
 * Map Flutter-style icon names (e.g., "Icons.book") to our icon registry keys.
 * Falls back to 'help' icon if the mapping is unknown.
 */
function getIcon(flutterName) {
  const key = flutterName.replace(/^Icons\./, '');
  return icons[key] || icons['help'];
}

function toNavItem(app) {
  return {
    key: app.key,
    label: app.label,
    icon: getIcon(app.icon),
    path: ROUTE_MAP[app.key] || '/',
    externalUrl: EXTERNAL_URLS[app.key] || null,
  };
}

/**
 * Section milik halaman aktif (mode non-portal).
 * Urutan lookup: path section di MENU_SECTIONS (hub '/quiz', '/games', '/tools')
 * → ROUTE_MAP → section aplikasi. null = halaman tidak dikenal, pakai perilaku lama.
 */
function sectionOfCurrentPage() {
  const path = store.currentPage;
  if (!path || !menuConfig) return null;

  const bySectionPath = MENU_SECTIONS.find((s) => s.path === path);
  if (bySectionPath) return bySectionPath.value === 'system' ? null : bySectionPath.value;

  const key = Object.keys(ROUTE_MAP).find((k) => ROUTE_MAP[k] === path);
  if (!key) return null;
  return menuConfig.find((app) => app.key === key)?.section || null;
}

/**
 * Filter menu items based on login status and tier (rank <= minTier).
 * Returns array of { section, label, items: [...] }
 */
function filterMenuItems() {
  if (!menuConfig) return [];

  const isLoggedIn = !!store.token;
  const activePortal = store.activePortal;

  // === Mode Portal Saham: hanya item yang `portal === 'saham'` ===
  if (activePortal === 'saham') {
    const portal = getPortal('saham');
    const sections = [];

    for (const sec of portal.sections) {
      let items = menuConfig.filter((app) => app.portal === 'saham' && app.section === sec);

      if (sec === 'admin') {
        // Admin section requires admin tier (rank tertinggi)
        if (!Auth.isAdmin()) continue;
        items = items.filter((app) => Auth.canAccess(app.key, app.minTier));
      } else {
        items = items.filter((app) => Auth.canAccess(app.key, app.minTier));
      }

      if (items.length === 0) continue;

      const secLabel = MENU_SECTIONS.find((s) => s.value === sec)?.label || sec;
      sections.push({
        label: secLabel,
        items: items.map(toNavItem),
      });
    }

    return sections;
  }

  // === Mode non-portal (dashboard & tools/quiz): perilaku lama ===
  // Systen section — selalu tampil, tapi hanya item NON-portal
  const systemItems = menuConfig
    .filter((app) => app.section === 'system' && !app.portal && app.inDrawer !== false)
    .map(toNavItem);
  const sections = [];
  if (systemItems.length) {
    sections.push({ label: 'System', items: systemItems });
  }

  if (!isLoggedIn) {
    // E3: guest di mode non-portal hanya melihat item yang memang
    // boleh diakses rank guest (minTier >= rank guest), sama
    // seperti filter user login. Item tier lebih tinggi tidak
    // ditampilkan, bukan ditampilkan lalu ditolak router.
    // Media/Market/Admin (milik portal Saham) sudah ter-exclude oleh !app.portal.
    const currentSection = sectionOfCurrentPage();
    for (const { value: sec, label: secLabel } of MENU_SECTIONS) {
      if (sec === 'system') continue;
      if (currentSection && sec !== currentSection) continue;
      const items = menuConfig.filter((app) => app.section === sec && !app.portal && app.inDrawer !== false
        && Auth.canAccess(app.key, app.minTier));
      if (items.length === 0) continue;
      sections.push({ label: secLabel, items: items.map(toNavItem) });
    }
    return sections;
  }

  // For logged-in users: filter menu, media, market, admin sections
  // Item milik portal (mis. portal === 'saham') TIDAK ditampilkan di mode non-portal,
  // karena itu eksklusif milik halaman-halaman dalam portal tersebut.
  const currentSection = sectionOfCurrentPage();
  for (const { value: sec, label: secLabel } of MENU_SECTIONS) {
    if (sec === 'system') continue;
    if (currentSection && sec !== currentSection) continue;

    let items = menuConfig.filter((app) => app.section === sec && !app.portal && app.inDrawer !== false);

    if (sec === 'admin') {
      // Admin section requires admin tier
      if (!Auth.isAdmin()) continue;
      items = items.filter((app) => Auth.canAccess(app.key, app.minTier));
    } else {
      items = items.filter((app) => Auth.canAccess(app.key, app.minTier));
    }

    if (items.length === 0) continue;

    sections.push({
      label: secLabel,
      items: items.map(toNavItem),
    });
  }

  return sections;
}

/**
 * Render the user profile card at the top of the drawer.
 */
function renderUserCard() {
  const isLoggedIn = !!store.token;
  const userCard = document.createElement('div');
  userCard.className = 'drawer__user';
  const displayName = isLoggedIn ? (store.username || 'User') : 'Guest';
  const displayTier = isLoggedIn ? store.tier : 'guest';

  // Avatar: first letter of username, or "G" for guest
  const avatarText = displayName.substring(0, 1).toUpperCase() || 'G';

  userCard.innerHTML = `
    <div class="drawer__avatar">${escapeHtml(avatarText)}</div>
    <div class="drawer__user-info">
      <div class="drawer__user-name">${escapeHtml(displayName)}</div>
      <div class="drawer__user-tier">${escapeHtml(displayTier)}</div>
    </div>
  `;

  return userCard;
}

/**
 * Render the navigation links based on filtered menu items.
 */
function renderNav(sections) {
  const nav = document.createElement('nav');
  nav.className = 'drawer__nav';
  nav.style.paddingBottom = 'var(--s-4)';

  sections.forEach((group) => {
    const label = document.createElement('div');
    label.className = 'drawer__section-label';
    label.textContent = group.label;
    nav.appendChild(label);

    group.items.forEach((item) => {
      const a = document.createElement('a');
      a.className = 'drawer__item';
      a.dataset.key = item.key;

      if (item.externalUrl) {
        a.href = safeUrlRaw(item.externalUrl);
        a.target = '_blank';
        a.rel = 'noopener';
        a.dataset.path = item.externalUrl;
      } else {
        a.href = '#' + item.path;
        a.dataset.path = item.path;
      }

      a.innerHTML = `
        <span class="drawer__icon">${item.icon}</span>
        <span class="drawer__label">${escapeHtml(item.label)}</span>
      `;
      a.addEventListener('click', () => {
        if (!item.externalUrl) navigate(item.path);
        if (window.innerWidth <= 768) store.drawerOpen = false;
      });
      nav.appendChild(a);
    });
  });

  return nav;
}

/**
 * Render the footer section: logout/login.
 */
function renderFooter() {
  const isLoggedIn = !!store.token;
  const logoutWrap = document.createElement('div');
  logoutWrap.style.marginTop = 'auto';
  logoutWrap.style.padding = 'var(--s-3) var(--s-4)';

  const btn = document.createElement('button');
  btn.className = 'drawer__item';
  btn.style.width = '100%';
  btn.style.margin = '0';

  if (isLoggedIn) {
    btn.innerHTML = `
      <span class="drawer__icon">${icons['log-out']}</span>
      <span class="drawer__label">Logout</span>
    `;
    btn.addEventListener('click', async () => {
      await Auth.logout();
      store.drawerOpen = false;
      window.location.hash = '/';
      window.location.reload();
    });
  } else {
    btn.innerHTML = `
      <span class="drawer__icon">${icons['log-in'] || icons['user']}</span>
      <span class="drawer__label">Login</span>
    `;
    btn.addEventListener('click', () => {
      showLogin();
      if (window.innerWidth <= 768) store.drawerOpen = false;
    });
  }

  logoutWrap.appendChild(btn);
  return logoutWrap;
}

/**
 * Re-render the entire drawer content based on current auth state.
 */
function renderDrawer() {
  const drawerEl = document.querySelector('.drawer');
  if (!drawerEl) return;

  // Clear entire drawer content to prevent duplicates
  drawerEl.innerHTML = '';

  // Rebuild drawer cleanly
  const userCard = renderUserCard();
  userCard.className = 'drawer__user';
  drawerEl.appendChild(userCard);

  const sections = filterMenuItems();
  const newNav = renderNav(sections);
  newNav.classList.add('drawer__nav');
  drawerEl.appendChild(newNav);

  const footer = renderFooter();
  footer.classList.add('drawer__footer');
  drawerEl.appendChild(footer);
}

/**
 * Create the complete drawer element with initial content.
 * Call this once during app bootstrap.
 */
export async function createDrawer() {
  const el = document.createElement('aside');
  el.className = 'drawer';
  el.id = 'drawer';

  // Load menu config
  menuConfig = await fetchMenuConfig();

  // Initial render
  el.appendChild(renderUserCard());

  const sections = filterMenuItems();
  const nav = renderNav(sections);
  el.appendChild(nav);

  const footer = renderFooter();
  el.appendChild(footer);

  // Listen for auth state changes and re-render
  subscribe('token', () => {
    renderDrawer();
  });
  subscribe('tier', () => {
    renderDrawer();
  });
  subscribe('rank', () => {
    renderDrawer();
  });
  subscribe('activePortal', () => {
    renderDrawer();
  });
  // Re-render daftar saat halaman berpindah agar section mengikuti halaman aktif
  subscribe('currentPage', () => {
    renderDrawer();
  });

  // Active state sync
  subscribe('currentPage', (path) => {
    el.querySelectorAll('.drawer__item').forEach((item) => {
      item.classList.toggle('drawer__item--active', item.dataset.path === path);
    });
  });

  // Touch swipe to close on mobile
  let touchStartX = 0;
  el.addEventListener('touchstart', (e) => {
    touchStartX = e.touches[0].clientX;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    const diff = e.touches[0].clientX - touchStartX;
    if (diff < -60 && window.innerWidth <= 768) {
      store.drawerOpen = false;
    }
  }, { passive: true });

  return el;
}

// Helper for internal use
function $(sel, ctx = el) {
  return ctx?.querySelector(sel);
}

// Re-export for app.js to call renderDrawer if needed
export { renderDrawer };