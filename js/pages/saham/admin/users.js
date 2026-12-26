/* pages/saham/admin/users.js — User Permissions Management (tier-only) */
import { createEl, escapeHtml } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api from '../../../core/api.js';
import { toast } from '../../../ui/toast.js';
import { createModal } from '../../../ui/modal.js';
import { renderSkeletonRows } from '../../../ui/loading.js';

const MAIN_ADMIN = 'xoot';

function formatDate(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-US');
}

export function render() {
  const state = {
    users: [],
    loading: true,
    loadError: '',
    searchTerm: '',
    searchDebounce: null,
    epoch: 0,
    loadEpoch: 0,
  };
  const openModals = new Set();
  const trackModal = (m) => { if (m) openModals.add(m); return m; };

  const container = createEl('div', { class: 'admin-users' }, []);

  container.appendChild(createEl('h1', {}, ['User Permissions']));
  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['Manage users and tiers. Access for each user follows their tier (rank \u2264 minTier).']));

  // Toolbar
  const toolbar = createEl('div', { style: { display: 'flex', gap: 'var(--s-3)', marginBottom: 'var(--s-4)', flexWrap: 'wrap' } });
  toolbar.innerHTML = `
    <div class="search" style="flex:1;min-width:200px;">
      <span class="search__icon">${icons['search']}</span>
      <input type="text" class="search__input" placeholder="Search username...">
      <button type="button" class="search__clear" aria-label="Clear search">${icons['x']}</button>
    </div>
    <button class="btn btn--primary" id="create-user">${icons['plus']} Create User</button>
  `;
  container.appendChild(toolbar);

  // Table container
  const tableWrap = createEl('div', { class: 'table-wrap' });
  container.appendChild(tableWrap);

  // ---- Toolbar wiring ----
  const searchWrap = toolbar.querySelector('.search');
  const searchInput = searchWrap.querySelector('.search__input');
  const searchClear = searchWrap.querySelector('.search__clear');

  searchInput.addEventListener('input', (e) => {
    state.searchTerm = e.target.value;
    searchWrap.classList.toggle('has-clear', state.searchTerm !== '');
    clearTimeout(state.searchDebounce);
    state.searchDebounce = setTimeout(loadUsers, 300);
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.searchTerm = '';
    searchWrap.classList.remove('has-clear');
    loadUsers();
    searchInput.focus();
  });

  toolbar.querySelector('#create-user').addEventListener('click', openCreateModal);

  // ---- Users list ----
  async function loadUsers() {
    const epoch = ++state.loadEpoch;
    const pageEpoch = state.epoch;
    const stale = () => epoch !== state.loadEpoch || pageEpoch !== state.epoch;
    state.loading = true;
    renderSkeletonRows(tableWrap, { height: '56px' });

    try {
      const params = state.searchTerm ? { q: state.searchTerm } : undefined;
      const data = await Api.get('/admin/users', params);
      if (stale()) return;
      if (!Array.isArray(data)) throw new Error('unexpected response (session may have expired)');
      state.users = data;
      state.loadError = '';
    } catch (e) {
      if (stale()) return;
      state.users = [];
      state.loadError = e.message || String(e);
      toast('Failed to load users: ' + state.loadError, { type: 'error' });
    } finally {
      if (!stale()) {
        state.loading = false;
        renderTable();
      }
    }
  }

  

  function renderTable() {
    tableWrap.innerHTML = '';

    if (state.users.length === 0) {
      const empty = createEl('div', { class: 'admin-users__empty' }, []);
      empty.innerHTML = `
        <div class="admin-users__empty-icon">${icons['users']}</div>
        <p style="color:${state.loadError ? 'var(--c-danger)' : 'var(--c-text-2)'};font-size:var(--text-sm);">${state.loadError ? 'Failed to load users: ' + escapeHtml(state.loadError) : 'No users found.'}</p>
      `;
      if (state.loadError) {
        const retry = createEl('button', { type: 'button', class: 'btn btn--secondary btn--sm' }, ['Retry']);
        retry.addEventListener('click', loadUsers);
        empty.appendChild(retry);
      }
      tableWrap.appendChild(empty);
      return;
    }

    const table = createEl('table', { class: 'table' });
    table.innerHTML = `
      <thead><tr>
        <th>Username</th><th>Tier</th><th>Last Login</th><th></th>
      </tr></thead>
    `;
    const tbody = createEl('tbody');
    state.users.forEach(u => tbody.appendChild(buildRow(u)));
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  function buildRow(u) {
    const isMain = u.username === MAIN_ADMIN;
    const tr = createEl('tr', {});

    const tdUser = createEl('td');
    tdUser.innerHTML = `<span style="font-weight:500;white-space:nowrap;">${escapeHtml(u.username)}</span>${isMain ? ' <span class="badge badge--neutral" title="Main admin">main</span>' : ''}`;
    tr.appendChild(tdUser);

    const tdTier = createEl('td');
    const tierTone = { admin: 'danger', premium: 'primary', member: 'success', guest: 'neutral' }[u.tier] || 'neutral';
    tdTier.innerHTML = `<span class="badge badge--${tierTone}">${escapeHtml(u.tier || 'unknown tier')} (${escapeHtml(u.rank ?? '?')})</span>`;
    tr.appendChild(tdTier);

    const tdLogin = createEl('td');
    tdLogin.appendChild(createEl('span', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-3)' } }, [formatDate(u.last_login)]));
    tr.appendChild(tdLogin);

    // Actions — div wrapper agar td tetap table-cell
    const tdActions = createEl('td');
    const actionsWrap = createEl('div', { class: 'table__actions' });

    const editBtn = createEl('button', { class: 'btn btn--ghost btn--sm', title: 'Edit' }, []);
    editBtn.innerHTML = icons['edit'];
    editBtn.addEventListener('click', () => openEditModal(u.id));
    actionsWrap.appendChild(editBtn);

    const deleteBtn = createEl('button', {
      class: 'btn btn--ghost btn--sm',
      title: isMain ? 'Main admin cannot be deleted' : 'Delete',
    }, []);
    deleteBtn.innerHTML = icons['trash'];
    deleteBtn.style.color = 'var(--c-danger)';
    if (isMain) {
      deleteBtn.disabled = true;
      deleteBtn.style.opacity = 0.35;
    } else {
      deleteBtn.addEventListener('click', () => openDeleteConfirm(u));
    }
    actionsWrap.appendChild(deleteBtn);

    tdActions.appendChild(actionsWrap);
    tr.appendChild(tdActions);

    return tr;
  }

  // ---- Create modal (username + password + tier) ----
  function openCreateModal() {
    const form = createEl('form', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    form.innerHTML = `
      <div class="field">
        <label class="field__label">Username</label>
        <input type="text" name="username" class="field__input" required>
      </div>
      <div class="field">
        <label class="field__label">Password</label>
        <input type="password" name="password" class="field__input" placeholder="Minimum 4 characters" required>
      </div>
      <div class="field">
        <label class="field__label">Tier</label>
        <select name="tier" class="field__select">
          <option value="guest" selected>Guest (3)</option>
          <option value="member">Member (2)</option>
          <option value="premium">Premium (1)</option>
          <option value="admin">Admin (0)</option>
        </select>
      </div>
      <p class="admin-users__hint">All access follows the selected tier (rank \u2264 minTier). Raise/change the tier any time via Edit.</p>
      <div class="field field--inline" style="justify-content:space-between;margin-top:var(--s-2);">
        <button type="button" class="btn btn--secondary" id="cancel">Cancel</button>
        <button type="submit" class="btn btn--primary">${icons['plus']} Create</button>
      </div>
    `;

    const modal = trackModal(createModal({ title: 'Create New User', content: form, width: '420px' }));
    form.querySelector('#cancel').addEventListener('click', () => modal.close());

    let submitting = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting) return;
      const fd = new FormData(form);
      const data = {
        username: String(fd.get('username') || '').trim(),
        password: String(fd.get('password') || ''),
        tier: fd.get('tier'),
      };
      // required di HTML bisa dilewati (spasi saja / submit programatik):
      // validasi ulang sebelum request. Password TIDAK di-trim.
      if (!data.username) { toast('Username is required', { type: 'error' }); return; }
      if (data.password.length < 4) { toast('Password must be at least 4 characters', { type: 'error' }); return; }
      if (!['guest', 'member', 'premium', 'admin'].includes(data.tier)) { toast('Invalid tier', { type: 'error' }); return; }
      submitting = true;
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      const pageEpoch = state.epoch;
      try {
        const res = await Api.post('/admin/users', data);
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast(`User ${data.username} created successfully`, { type: 'success' });
        modal.close();
        loadUsers();
      } catch (err) {
        if (pageEpoch !== state.epoch) return;
        toast('Error: ' + (err.message || err), { type: 'error' });
      } finally {
        submitting = false;
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // ---- Edit modal (tier saja) ----
  let editEpoch = 0;
  async function openEditModal(userId) {
    const epoch = ++editEpoch;
    const pageEpoch = state.epoch;
    let user;
    try {
      user = await Api.get(`/admin/users/${userId}`);
      if (!user || typeof user !== 'object') throw new Error('empty response (session may have expired)');
    } catch (e) {
      if (epoch !== editEpoch || pageEpoch !== state.epoch) return;
      toast('Failed to load user: ' + (e.message || e), { type: 'error' });
      return;
    }
    if (epoch !== editEpoch || pageEpoch !== state.epoch) return;

    const isMain = user.username === MAIN_ADMIN;
    const KNOWN_TIERS = ['guest', 'member', 'premium', 'admin'];
    const tierKnown = KNOWN_TIERS.includes(user.tier);
    const tierVal = tierKnown ? user.tier : '';

    const form = createEl('form', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    form.innerHTML = `
      <div class="field">
        <label class="field__label">Username</label>
        <input type="text" class="field__input" value="${escapeHtml(user.username)}" readonly>
      </div>
      <div class="field">
        <label class="field__label">Tier</label>
        <select class="field__select" id="edit-tier" ${isMain ? 'disabled title="Main admin tier cannot be changed"' : ''}>
          ${tierKnown ? '' : `<option value="" selected disabled>Unknown tier: ${escapeHtml(user.tier || '(empty)')} — choose a tier to change it</option>`}
          <option value="guest" ${tierVal === 'guest' ? 'selected' : ''}>Guest (3)</option>
          <option value="member" ${tierVal === 'member' ? 'selected' : ''}>Member (2)</option>
          <option value="premium" ${tierVal === 'premium' ? 'selected' : ''}>Premium (1)</option>
          <option value="admin" ${tierVal === 'admin' ? 'selected' : ''}>Admin (0)</option>
        </select>
      </div>
      <p class="admin-users__hint">Access changes automatically to follow the new tier (rank \u2264 minTier).</p>
      <div class="field field--inline" style="justify-content:space-between;margin-top:var(--s-2);">
        <button type="button" class="btn btn--secondary" id="cancel">Cancel</button>
        <button type="submit" class="btn btn--primary">${icons['check']} Save</button>
      </div>
    `;

    const modal = trackModal(createModal({
      title: `Edit User: ${user.username}`, // judul modal dirender via textContent (A5 PR1), tanpa escape agar tidak double-escape
      content: form,
      width: '420px',
    }));
    form.querySelector('#cancel').addEventListener('click', () => modal.close());

    let submitting = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting) return;
      const tier = form.querySelector('#edit-tier').value;
      if (!tierKnown && !tier) {
        toast('Current tier is unknown — choose a tier explicitly before saving', { type: 'error' });
        return;
      }
      if (tier && !KNOWN_TIERS.includes(tier)) { toast('Invalid tier', { type: 'error' }); return; }
      submitting = true;
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      const pageEpoch = state.epoch;
      try {
        if (tier !== user.tier) {
          const res = await Api.put(`/admin/users/${userId}/tier`, { tier });
          if (res?.success === false) throw new Error(res.message || 'request rejected');
        }
        if (pageEpoch !== state.epoch) return;
        toast('User updated successfully', { type: 'success' });
        modal.close();
        loadUsers();
      } catch (err) {
        if (pageEpoch !== state.epoch) return;
        toast('Error: ' + (err.message || err), { type: 'error' });
      } finally {
        submitting = false;
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // ---- Delete confirm (modal, bukan confirm() native) ----
  function openDeleteConfirm(user) {
    const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    content.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', fontSize: 'var(--text-sm)' } },
      [`Are you sure you want to delete user "${user.username}"? This action cannot be undone.`]));

    const footer = createEl('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' } });
    const modal = trackModal(createModal({ title: 'Delete User', content, width: '400px' }));

    const cancelBtn = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancelBtn.addEventListener('click', () => modal.close());

    const delBtn = createEl('button', { class: 'btn btn--danger' }, ['Delete']);
    delBtn.addEventListener('click', async () => {
      if (delBtn.disabled) return;
      delBtn.disabled = true;
      const pageEpoch = state.epoch;
      try {
        const res = await Api.delete(`/admin/users/${user.id}`);
        if (pageEpoch !== state.epoch) return;
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast(`User ${user.username} deleted successfully`, { type: 'success' });
        modal.close();
        loadUsers();
      } catch (e) {
        if (pageEpoch !== state.epoch) return;
        toast('Error: ' + (e.message || e), { type: 'error' });
        delBtn.disabled = false;
      }
    });

    footer.append(cancelBtn, delBtn);
    content.appendChild(footer);
  }

  container._cleanup = () => {
    state.epoch++;
    state.loadEpoch++;
    editEpoch++;
    clearTimeout(state.searchDebounce);
    openModals.forEach((m) => { try { m.close(); } catch (_) {} });
    openModals.clear();
  };

  // Init
  loadUsers();

  return container;
}