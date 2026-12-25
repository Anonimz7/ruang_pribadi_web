/* pages/diagram.js — Code Diagram (PlantUML Local Renderer) */
import { createEl, escapeHtml } from '../../../utils/dom.js';
import { toast } from '../../../ui/toast.js';

// ═══════════════════════════════════════════════════════
// KONFIGURASI — Mencerminkan code_diagram_screen.dart & plantuml_local_renderer.dart
// ═══════════════════════════════════════════════════════
const INITIAL_SOURCE = `@startuml
Alice -> Bob: Authentication Request
Bob --> Alice: Authentication Response

Alice -> Bob: Another authentication Request
Alice <-- Bob: Another authentication Response
@enduml`;

const RENDERER_URL = 'assets/plantuml/renderer.html';
const STORAGE_KEY = 'diagram_source';

// ═══════════════════════════════════════════════════════
// UTILITIES
// ═══════════════════════════════════════════════════════
function loadSavedSource() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw && raw.length > 0 ? raw : INITIAL_SOURCE;
  } catch {
    return INITIAL_SOURCE;
  }
}

function saveSource(source) {
  try {
    localStorage.setItem(STORAGE_KEY, source);
  } catch {}
}

function downloadSvg(svgContent, filename = 'diagram.svg') {
  const blob = new Blob([svgContent], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// SVG hasil renderer adalah data tak tepercaya (sumber PlantUML bisa ditempel
// dari pihak lain), jadi parse di dokumen inert lalu buang elemen/atribut
// aktif sebelum disisipkan ke DOM atau diunduh (audit T-07). Pendekatan ini
// dipakai karena tidak ada DOMPurify di bundle; jangan sisipkan SVG mentah.
const SVG_BLOCKED_ELEMENTS = new Set([
  'script', 'foreignobject', 'iframe', 'object', 'embed', 'link', 'meta',
  'base', 'form', 'style', 'animate', 'animatetransform', 'animatemotion',
  'set', 'mpath', 'handler', 'listener', 'audio', 'video', 'image',
  // feImage/cursor memuat resource eksternal lewat href, sama seperti image.
  'feimage', 'cursor'
]);
// Dekode CSS escape (mis. u\72l( atau \6a avascript:) sebelum pola berbahaya
// dicari, supaya escape tidak bisa menyembunyikan url()/javascript: dari filter.
// CRLF sesudah escape heksadesimal adalah satu whitespace menurut CSS, dan
// backslash yang diikuti newline adalah escape yang harus ikut terdekode;
// keduanya tidak boleh jadi celah menyembunyikan pola dari filter.
function cssUnescape(value) {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?/g, (_, hex) => {
      const code = parseInt(hex, 16);
      // 0, surrogate, dan di luar rentang Unicode diganti U+FFFD seperti CSS;
      // String.fromCodePoint melempar RangeError untuk nilai > 0x10FFFF.
      return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
        ? '\ufffd' : String.fromCodePoint(code);
    })
    .replace(/\\([\s\S])/g, '$1');
}
// Browser membuang tab/newline/kontrol dari URL dan nama fungsi CSS, jadi
// pola berbahaya dicari pada teks yang sudah dibersihkan dari karakter itu.
function svgCssDecoded(value) {
  return cssUnescape(value).replace(/[\u0000-\u0020\u007f]/g, '');
}
function svgStyleIsUnsafe(value) {
  const decoded = svgCssDecoded(value);
  // image-set()/image()/cross-fade()/element() memuat resource seperti url().
  return /((?:-webkit-)?image-set|image|cross-fade|element|url|expression)\s*\(|javascript:|-moz-binding|behavior:/i.test(decoded);
}
// Atribut presentasi (fill, stroke, clip-path, mask, filter, marker-*, cursor,
// dll.) bisa memuat url() eksternal; hanya url(#fragment) internal yang boleh,
// fungsi pemuat resource lain tidak boleh sama sekali.
function svgAttrUrlIsUnsafe(value) {
  const decoded = svgCssDecoded(value);
  if (/(?:(?:-webkit-)?image-set|image|cross-fade|element)\s*\(/i.test(decoded)) return true;
  const urls = decoded.match(/url\s*\([^)]*\)?/gi) || [];
  return urls.some((u) => !/^url\(\s*['"]?#/i.test(u));
}
function sanitizeSvg(svgString) {
  const doc = new DOMParser().parseFromString(String(svgString || ''), 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg' || doc.querySelector('parsererror')) return null;
  // Filter atribut yang sama untuk root <svg> dan semua keturunannya: root
  // tidak boleh jadi celah on*/href/style yang lolos dari filter anak.
  const filterAttributes = (el) => {
    const tag = el.localName.toLowerCase();
    [...el.attributes].forEach(attr => {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith('on')) { el.removeAttribute(attr.name); return; }
      // ping pada <a> mengirim POST ke URL arbitrer saat tautan diklik.
      if (name === 'ping') { el.removeAttribute(attr.name); return; }
      if (name === 'href' || name.endsWith(':href')) {
        // href eksternal hanya untuk tautan <a>; <use> hanya boleh fragment
        // internal, elemen lain tidak boleh membawa href sama sekali.
        const allowed = tag === 'a' ? /^(#|https?:\/\/)/i.test(value)
          : tag === 'use' ? /^#/.test(value)
          : false;
        if (!allowed) el.removeAttribute(attr.name);
        return;
      }
      if (name === 'style') {
        if (svgStyleIsUnsafe(value)) el.removeAttribute(attr.name);
        return;
      }
      if (svgAttrUrlIsUnsafe(value)) el.removeAttribute(attr.name);
    });
  };
  const walk = (el) => {
    [...el.children].forEach(child => {
      if (child.namespaceURI !== 'http://www.w3.org/2000/svg' ||
          SVG_BLOCKED_ELEMENTS.has(child.localName.toLowerCase())) {
        child.remove();
        return;
      }
      filterAttributes(child);
      walk(child);
    });
  };
  filterAttributes(root);
  walk(root);
  return { element: root, text: new XMLSerializer().serializeToString(root) };
}

// ═══════════════════════════════════════════════════════
// MAIN RENDER — konsisten dengan Flutter CodeDiagramScreen
// ═══════════════════════════════════════════════════════
export function render() {
  const container = createEl('div', { class: 'diagram-page' });

  // ---- Header ----
  const header = createEl('div', { class: 'gacha-header' }, [
    createEl('h1', { class: 'gacha-title' }, ['Render Diagram']),
    createEl('p', { class: 'gacha-subtitle' }, [
      'Write PlantUML code on the side, click Render to view the diagram locally (offline).'
    ]),
  ]);
  container.appendChild(header);

  // ---- Grid: Input + Preview ----
  const grid = createEl('div', {
    class: 'grid grid--2',
    style: { alignItems: 'start' }
  });
  container.appendChild(grid);

  // ---- Input Panel ----
  const inputCard = createEl('div', { class: 'card' });
  inputCard.innerHTML = `
    <div class="card__head">
      <div class="card__title">Source (PlantUML)</div>
    </div>
  `;

  const textarea = createEl('textarea', {
    class: 'field__textarea',
    style: {
      fontFamily: 'var(--font-mono)',
      fontSize: 'var(--text-sm)',
      resize: 'vertical',
      width: '100%',
      minHeight: '280px',
    }
  });
  textarea.textContent = loadSavedSource();
  textarea.setAttribute('spellcheck', 'false');
  textarea.setAttribute('placeholder', '@startuml\n...\n@enduml');

  // Real-time save on input
  textarea.addEventListener('input', () => {
    saveSource(textarea.value);
  });

  // Button row
  const btnRow = createEl('div', {
    class: 'card__foot',
    style: { marginTop: 'var(--s-3)' }
  });

  const renderBtn = createEl('button', {
    class: 'btn btn--primary',
    style: { flex: '1' }
  }, ['Render']);

  const clearBtn = createEl('button', {
    class: 'btn btn--secondary',
    style: { flex: '1' }
  }, ['Clear']);

  const saveSvgBtn = createEl('button', {
    class: 'btn btn--secondary',
    style: { flex: '1', display: 'none' }
  }, ['💾 Save SVG']);

  btnRow.appendChild(renderBtn);
  btnRow.appendChild(clearBtn);
  btnRow.appendChild(saveSvgBtn);

  const hint = createEl('div', {
    style: { fontSize: 'var(--text-xs)', color: 'var(--c-text-3)', marginTop: 'var(--s-1)' }
  }, ['Local render (offline, no server).']);
  btnRow.appendChild(hint);

  inputCard.appendChild(textarea);
  inputCard.appendChild(btnRow);
  grid.appendChild(inputCard);

  // ---- Output Panel ----
  const outputCard = createEl('div', { class: 'card' });
  outputCard.innerHTML = `
    <div class="card__head">
      <div class="card__title">Preview</div>
      <div class="diagram-zoom-controls" style="display:none; gap: var(--s-1);">
        <button class="btn btn--ghost btn--sm" data-zoom="in" aria-label="Zoom in">+</button>
        <button class="btn btn--ghost btn--sm" data-zoom="reset" aria-label="Reset zoom">Reset</button>
        <button class="btn btn--ghost btn--sm" data-zoom="out" aria-label="Zoom out">−</button>
      </div>
    </div>
  `;

  const previewWrap = createEl('div', {
    class: 'diagram-preview-wrap',
    style: {
      minHeight: '260px',
      background: 'var(--c-surface-2)',
      borderRadius: 'var(--radius)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'auto',
      position: 'relative',
    }
  });

  const placeholder = createEl('div', {
    class: 'diagram-placeholder',
    style: { textAlign: 'center', color: 'var(--c-text-3)', fontSize: 'var(--text-sm)' }
  }, ['Press Render to see the diagram result']);
  previewWrap.appendChild(placeholder);

  outputCard.appendChild(previewWrap);
  grid.appendChild(outputCard);

  // ---- Hidden iframe renderer (replaces hidden WebView in Flutter) ----
  const iframe = createEl('iframe', {
    style: {
      position: 'fixed',
      width: '1px',
      height: '1px',
      left: '-9999px',
      top: '0',
      visibility: 'hidden',
      border: '0',
    }
  });
  // Renderer hanya boleh menjalankan script-nya sendiri di origin buram;
  // komunikasi dua arah lewat postMessage dengan cek event.source (T-07).
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('tabindex', '-1');
  iframe.setAttribute('aria-hidden', 'true');
  container.appendChild(iframe);

  // ═══════════════════════════════════════════════════════
  // STATE
  // ═══════════════════════════════════════════════════════
  let iframeLoaded = false;
  let isLoading = false;
  let currentSvg = null;
  let scale = 1;
  let renderResolver = null;
  let pendingSource = null;

  // ═══════════════════════════════════════════════════════
  // IFRAME COMMUNICATION
  // ═══════════════════════════════════════════════════════

  // Listen for messages from the iframe (both render results and load confirmation)
  const messageHandler = (event) => {
    if (event.source !== iframe.contentWindow) return;

    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }

    if (data.type === 'ready') {
      iframeLoaded = true;
      toast('Engine PlantUML siap ✅', 'success');
      if (pendingSource !== null) {
        pendingSource = null;
        // Will be re-triggered by the user or we can auto-render
      }
      return;
    }

    if (data.ok === true && data.svg) {
      const clean = sanitizeSvg(data.svg);
      if (!clean) {
        isLoading = false;
        if (renderResolver) { const resolve = renderResolver; renderResolver = null; resolve(null); }
        showError('SVG hasil render tidak valid');
        return;
      }
      isLoading = false;
      currentSvg = clean.text;

      // Resolve pending promise if any
      if (renderResolver) {
        const resolve = renderResolver;
        renderResolver = null;
        // Konsumen promise hanya menerima SVG yang sudah disanitasi,
        // bukan string mentah dari renderer.
        resolve(clean.text);
      }

      showResult(clean);
      toast('Diagram rendered successfully!', 'success');
    } else if (data.ok === false) {
      isLoading = false;
      if (renderResolver) {
        const resolve = renderResolver;
        renderResolver = null;
        resolve(null);
      }
      showError(data.err || 'Render error');
    }
  };

  window.addEventListener('message', messageHandler);

  // Set iframe source — loads renderer.html which loads the JS engines
  iframe.src = RENDERER_URL;

  // ═══════════════════════════════════════════════════════
  // RENDER HANDLERS
  // ═══════════════════════════════════════════════════════
  function doRender() {
    if (isLoading) {
      toast('Render still running, please wait...', 'warn');
      return;
    }

    const source = textarea.value.trim();
    if (!source) {
      toast('Write PlantUML code first', 'warn');
      return;
    }

    if (!source.includes('@startuml') || !source.includes('@enduml')) {
      toast('Code must start with @startuml and end with @enduml', 'warn');
      return;
    }

    isLoading = true;
    currentSvg = null;
    saveSvgBtn.style.display = 'none';

    // Show loading state using skeleton pattern
    placeholder.style.display = 'none';
    const loadingEl = createEl('div', {
      style: { textAlign: 'center', color: 'var(--c-text-3)', fontSize: 'var(--text-sm)' }
    }, ['⏳ Rendering diagram...']);
    previewWrap.innerHTML = '';
    previewWrap.appendChild(loadingEl);
    previewWrap.style.cursor = 'wait';

    // Send to iframe via postMessage; iframe tersandbox ber-origin buram,
    // jadi targetOrigin '*' dan penerima memvalidasi event.source.
    if (iframeLoaded && iframe.contentWindow) {
      const lines = source.split(/\r\n|\r|\n/);
      try {
        iframe.contentWindow.postMessage(JSON.stringify({ type: 'render', lines }), '*');
      } catch (e) {
        isLoading = false;
        showError(String(e));
      }
    } else if (!iframeLoaded && iframe.contentWindow) {
      // Iframe HTML loaded but JS engine not ready yet
      showError('PlantUML engine is not ready yet. Wait a few seconds, then try again.');
      isLoading = false;
    } else {
      showError('Failed to access renderer. Make sure the asset files are available.');
      isLoading = false;
    }
  }

  function showResult(clean) {
    previewWrap.innerHTML = '';
    previewWrap.style.cursor = 'default';

    // clean.element berasal dari dokumen inert yang sudah disanitasi.
    const svgEl = clean && clean.element ? document.importNode(clean.element, true) : null;

    if (svgEl) {
      // Make SVG responsive
      svgEl.setAttribute('width', '100%');
      svgEl.setAttribute('height', 'auto');
      svgEl.style.maxWidth = '100%';
      svgEl.style.height = 'auto';
      previewWrap.appendChild(svgEl);

      // Setup zoom
      setupZoom(svgEl);
      scale = 1;
      updateZoomControlsVisibility();

      // Show save button
      saveSvgBtn.style.display = 'inline-flex';
      saveSvgBtn.onclick = () => {
        downloadSvg(currentSvg);
        toast('SVG saved successfully!', 'success');
      };
    } else {
      showError('SVG hasil render tidak valid');
    }
  }

  function showError(msg) {
    previewWrap.innerHTML = '';
    previewWrap.style.cursor = 'default';

    const errorEl = createEl('div', {
      class: 'empty',
      style: { textAlign: 'center', padding: 'var(--s-5)' }
    });
    errorEl.innerHTML = `
      <div style="font-size:40px;margin-bottom:var(--s-2);">⚠️</div>
      <div class="empty__title">Render Error</div>
      <div class="empty__desc" style="font-family:var(--font-mono);font-size:var(--text-sm);color:var(--c-danger);margin:var(--s-2) 0;white-space:pre-wrap;">
        ${escapeHtml(msg)}
      </div>
      <button class="btn btn--secondary btn--sm">Coba Lagi</button>
    `;
    const retryBtn = errorEl.querySelector('button');
    retryBtn.addEventListener('click', doRender);
    previewWrap.appendChild(errorEl);
  }

  function clearAll() {
    if (confirm('Delete all code?')) {
      textarea.value = '';
      saveSource('');
      saveSvgBtn.style.display = 'none';
      previewWrap.innerHTML = '';
      previewWrap.style.cursor = 'default';
      placeholder.style.display = 'block';
      previewWrap.appendChild(placeholder);
      currentSvg = null;
      toast('Code deleted', 'info');
    }
  }

  // ═══════════════════════════════════════════════════════
  // ZOOM
  // ═══════════════════════════════════════════════════════
  function setupZoom(svgEl) {
    svgEl.style.transformOrigin = 'center center';
    svgEl.style.transition = 'transform 0.2s var(--ease)';
  }

  function resetZoom() {
    scale = 1;
    const svgEl = previewWrap.querySelector('svg');
    if (svgEl) {
      svgEl.style.transform = `scale(1)`;
    }
    toast('Zoom direset', 'info');
  }

  function zoomIn() {
    scale = Math.min(4, scale * 1.25);
    applyZoom();
  }

  function zoomOut() {
    scale = Math.max(0.2, scale * 0.8);
    applyZoom();
  }

  function applyZoom() {
    const svgEl = previewWrap.querySelector('svg');
    if (svgEl) {
      svgEl.style.transform = `scale(${scale})`;
    }
  }

  function updateZoomControlsVisibility() {
    const controls = outputCard.querySelector('.diagram-zoom-controls');
    if (controls) {
      controls.style.display = currentSvg ? 'flex' : 'none';
    }
  }

  // ═══════════════════════════════════════════════════════
  // EVENT LISTENERS
  // ═══════════════════════════════════════════════════════
  renderBtn.addEventListener('click', doRender);
  clearBtn.addEventListener('click', clearAll);

  // Setup zoom controls
  const zoomControls = outputCard.querySelector('.diagram-zoom-controls');
  if (zoomControls) {
    zoomControls.querySelector('[data-zoom="in"]').addEventListener('click', zoomIn);
    zoomControls.querySelector('[data-zoom="out"]').addEventListener('click', zoomOut);
    zoomControls.querySelector('[data-zoom="reset"]').addEventListener('click', resetZoom);
  }

  // ═══════════════════════════════════════════════════════
  // CLEANUP
  // ═══════════════════════════════════════════════════════
  container._cleanup = () => {
    window.removeEventListener('message', messageHandler);
    isLoading = false;
    iframeLoaded = false;
  };

  return container;
}

// ═══════════════════════════════════════════════════════
// DESTROY (called by router)
// ═══════════════════════════════════════════════════════
export async function destroy() {
  // Cleanup is handled by container._cleanup
}
