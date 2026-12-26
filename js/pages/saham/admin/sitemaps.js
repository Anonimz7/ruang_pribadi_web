/* pages/admin/sitemaps.js — Sitemap Management (Flutter parity) */
import { createEl } from '../../../utils/dom.js';
import { icons } from '../../../ui/icons.js';
import Api from '../../../core/api.js';
import { toast } from '../../../ui/toast.js';
import { createModal } from '../../../ui/modal.js';
import { renderSkeletonRows } from '../../../ui/loading.js';

const LANGS = [
  { code: 'id', label: '🇮🇩 Indonesian' },
  { code: 'en', label: '🇬🇧 English' },
  { code: 'ja', label: '🇯🇵 Japanese' },
];

function langFlag(code) {
  const hit = LANGS.find(l => l.code === code);
  return hit ? hit.label.split(' ')[0] : '?';
}

export function render() {
  const state = {
    sitemaps: [],
    langMap: {},
    loading: true,
    loadError: '',
    newUrl: '',
    newLang: 'en',
  };

  const container = createEl('div', { class: 'admin-sitemaps' }, []);

  // Header + count + add
  const header = createEl('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--s-3)', marginBottom: 'var(--s-5)', flexWrap: 'wrap' } });
  const title = createEl('h1', { style: { margin: 0 } }, ['Sitemaps']);
  const countBadge = createEl('span', { class: 'badge badge--neutral' }, []);
  const addBtn = createEl('button', { class: 'btn btn--accent', style: { marginLeft: 'auto' } }, []);
  addBtn.innerHTML = `${icons['plus']} Add`;
  addBtn.addEventListener('click', openAddModal);
  header.append(title, countBadge, addBtn);
  container.appendChild(header);

  container.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', marginBottom: 'var(--s-5)' } },
    ['Manage news sitemap sources.']));

  // Table
  const tableWrap = createEl('div', { class: 'table-wrap' });
  container.appendChild(tableWrap);

  async function loadSitemaps() {
    state.loading = true;
    renderSkeletonRows(tableWrap);

    try {
      const data = await Api.get('/sitemaps');
      if (!Array.isArray(data)) throw new Error('unexpected response (session may have expired)');
      state.sitemaps = data;
      const langData = await Api.get('/sitemaps/languages');
      if (!langData || typeof langData !== 'object') throw new Error('failed to load language mapping');
      state.langMap = langData;
      state.loadError = '';
    } catch (e) {
      state.sitemaps = [];
      state.loadError = e.message || String(e);
      toast('Failed to load sitemaps: ' + state.loadError, { type: 'error' });
    } finally {
      state.loading = false;
      countBadge.textContent = state.loadError ? '? sitemap' : `${state.sitemaps.length} sitemap`;
      renderTable();
    }
  }

  

  function renderTable() {
    tableWrap.innerHTML = '';

    if (state.sitemaps.length === 0) {
      const empty = createEl('div', { class: 'admin-sitemaps__empty' }, []);
      empty.innerHTML = `
        <div class="admin-sitemaps__empty-icon">${icons['link']}</div>
        <p style="color:${state.loadError ? 'var(--c-danger)' : 'var(--c-text-2)'};font-size:var(--text-sm);margin:0;">${state.loadError ? 'Failed to load sitemaps.' : 'No sitemaps yet.'}</p>
      `;
      if (state.loadError) {
        const retry = createEl('button', { type: 'button', class: 'btn btn--secondary btn--sm' }, ['Retry']);
        retry.addEventListener('click', loadSitemaps);
        empty.appendChild(retry);
      }
      tableWrap.appendChild(empty);
      return;
    }

    const table = createEl('table', { class: 'table' });
    table.innerHTML = `
      <thead><tr>
        <th>Domain</th><th>URL</th><th>Language</th><th></th>
      </tr></thead>
    `;
    const tbody = createEl('tbody');
    state.sitemaps.forEach(s => tbody.appendChild(buildRow(s)));
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  function buildRow(s) {
    const tr = createEl('tr', {});
    const lang = s.language || state.langMap[s.domain] || 'en';

    // Domain — avatar inisial + nama
    const tdDomain = createEl('td');
    const domainWrap = createEl('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--s-2)' } });
    const avatar = createEl('span', { class: 'admin-sitemaps__avatar' },
      [s.domain ? s.domain[0].toUpperCase() : '?']);
    domainWrap.appendChild(avatar);
    domainWrap.appendChild(createEl('span', { style: { fontWeight: 600, whiteSpace: 'nowrap' } }, [s.domain]));
    tdDomain.appendChild(domainWrap);
    tr.appendChild(tdDomain);

    // URL — mono + ellipsis + title
    const tdUrl = createEl('td');
    tdUrl.appendChild(createEl('div', { class: 'admin-sitemaps__url', title: s.url }, [s.url]));
    tr.appendChild(tdUrl);

    // Language badge — klik untuk ganti (paritas Flutter)
    const tdLang = createEl('td');
    const langBtn = createEl('button', {
      type: 'button',
      class: 'badge badge--primary admin-sitemaps__lang',
      title: 'Click to change language',
    }, [`${langFlag(lang)} ${lang}`]);
    langBtn.addEventListener('click', () => openLangModal(s.domain, lang));
    tdLang.appendChild(langBtn);
    tr.appendChild(tdLang);

    // Delete
    const tdActions = createEl('td');
    const actionsWrap = createEl('div', { class: 'table__actions' });
    const delBtn = createEl('button', {
      class: 'btn btn--ghost btn--sm',
      title: 'Delete',
      style: { color: 'var(--c-danger)' },
    }, []);
    delBtn.innerHTML = icons['trash'];
    delBtn.addEventListener('click', () => openDeleteConfirm(s));
    actionsWrap.appendChild(delBtn);
    tdActions.appendChild(actionsWrap);
    tr.appendChild(tdActions);

    return tr;
  }

  // ── Add modal (paritas Flutter: dialog + bahasa id/en/ja) ──
  function openAddModal() {
    const form = createEl('form', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    form.innerHTML = `
      <div class="field">
        <label class="field__label">Sitemap URL</label>
        <input type="url" class="field__input" name="url" placeholder="https://example.com/sitemap.xml" required>
      </div>
      <div class="field">
        <label class="field__label">Language</label>
        <select class="field__select" name="lang">
          ${LANGS.map(l => `<option value="${l.code}" ${l.code === state.newLang ? 'selected' : ''}>${l.label}</option>`).join('')}
        </select>
      </div>
      <div class="field field--inline" style="justify-content:flex-end;margin-top:var(--s-2);">
        <button type="button" class="btn btn--secondary" id="cancel">Cancel</button>
        <button type="submit" class="btn btn--primary">${icons['plus']} Add</button>
      </div>
    `;

    const modal = createModal({ title: 'Add Sitemap', content: form, width: '420px' });
    form.querySelector('#cancel').addEventListener('click', () => modal.close());

    let submitting = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting) return;
      const fd = new FormData(form);
      const url = String(fd.get('url') || '').trim();
      const language = fd.get('lang');
      if (!url) { toast('Enter a sitemap URL', { type: 'error' }); return; }
      let parsed;
      try { parsed = new URL(url); } catch { toast('Sitemap URL is not a valid URL', { type: 'error' }); return; }
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
        toast('Sitemap URL must be an http(s) URL', { type: 'error' }); return;
      }
      if (!LANGS.some(l => l.code === language)) { toast('Invalid language', { type: 'error' }); return; }
      submitting = true;
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await Api.post('/sitemaps', { url, language });
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast('Sitemap added', { type: 'success' });
        modal.close();
        loadSitemaps();
      } catch (err) {
        toast('Failed to add: ' + (err.message || err), { type: 'error' });
      } finally {
        submitting = false;
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // ── Edit language modal (paritas Flutter) ──
  function openLangModal(domain, currentLang) {
    const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    content.appendChild(createEl('div', { style: { fontSize: 'var(--text-sm)', color: 'var(--c-text-2)' } },
      [`Language for domain <b>${domain}</b>`]));

    const select = createEl('select', { class: 'field__select' });
    LANGS.forEach(l => {
      const opt = createEl('option', { value: l.code }, [l.label]);
      if (l.code === currentLang) opt.selected = true;
      select.appendChild(opt);
    });
    content.appendChild(select);

    const footer = createEl('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' } });
    const modal = createModal({ title: 'Change Language', content, width: '360px' });

    const cancelBtn = createEl('button', { class: 'btn btn--secondary', type: 'button' }, ['Cancel']);
    cancelBtn.addEventListener('click', () => modal.close());

    const saveBtn = createEl('button', { class: 'btn btn--primary', type: 'button' }, ['Save']);
    saveBtn.addEventListener('click', async () => {
      if (saveBtn.disabled) return;
      if (!domain) { toast('Sitemap domain is missing — reload the list first', { type: 'error' }); return; }
      if (!LANGS.some(l => l.code === select.value)) { toast('Invalid language', { type: 'error' }); return; }
      saveBtn.disabled = true;
      try {
        const newMapping = { ...state.langMap, [domain]: select.value };
        const res = await Api.put('/sitemaps/languages', newMapping);
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast('Language updated', { type: 'success' });
        modal.close();
        loadSitemaps();
      } catch (e) {
        toast('Failed to save language: ' + (e.message || e), { type: 'error' });
        saveBtn.disabled = false;
      }
    });

    footer.append(cancelBtn, saveBtn);
    content.appendChild(footer);
  }

  // ── Delete confirm (modal) ──
  function openDeleteConfirm(s) {
    const content = createEl('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' } });
    content.appendChild(createEl('p', { style: { color: 'var(--c-text-2)', fontSize: 'var(--text-sm)' } },
      [`Delete sitemap for "${s.domain}"?`]));

    const footer = createEl('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' } });
    const modal = createModal({ title: 'Delete Sitemap', content, width: '380px' });

    const cancelBtn = createEl('button', { class: 'btn btn--secondary' }, ['Cancel']);
    cancelBtn.addEventListener('click', () => modal.close());

    const delBtn = createEl('button', { class: 'btn btn--danger' }, ['Delete']);
    delBtn.addEventListener('click', async () => {
      if (delBtn.disabled) return;
      // Index 0 valid; yang ditolak hanya index hilang/bukan bilangan bulat
      // (tanpa ini request pergi ke /sitemaps/undefined).
      if (!Number.isInteger(s.index) || s.index < 0) {
        toast('Cannot delete: sitemap index is missing — reload the list first', { type: 'error' });
        return;
      }
      delBtn.disabled = true;
      try {
        const res = await Api.delete(`/sitemaps/${s.index}`);
        if (res?.success === false) throw new Error(res.message || 'request rejected');
        toast('Sitemap deleted', { type: 'success' });
        modal.close();
        loadSitemaps();
      } catch (e) {
        toast('Failed to delete: ' + (e.message || e), { type: 'error' });
        delBtn.disabled = false;
      }
    });

    footer.append(cancelBtn, delBtn);
    content.appendChild(footer);
  }

  container._cleanup = () => {};

  // Init
  loadSitemaps();

  return container;
}