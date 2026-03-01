/* ============================================
   Web Scraper Pro - Content Script
   DOM scraping + Full Inspector Panel (DevTools-like)
   ============================================ */

(() => {
  // Prevent double injection
  if (window.__webScraperProInjected) return;
  window.__webScraperProInjected = true;

  let pickerActive = false;
  let inspectorPanel = null;
  let highlightedEl = null;
  let selectedEl = null;
  let highlightOverlay = null;
  let matchHighlights = [];

  // ---- Message Handler ----
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    switch (msg.action) {
      case 'scrape':
        sendResponse(scrapeData(msg.selectors, msg.options));
        break;
      case 'startPicker':
        startPicker();
        sendResponse({ ok: true });
        break;
      case 'stopPicker':
        stopPicker();
        sendResponse({ ok: true });
        break;
      case 'testSelector':
        try {
          const scope = msg.scopeSelector ? document.querySelectorAll(msg.scopeSelector) : [document];
          let count = 0;
          scope.forEach(s => { count += (s === document ? document : s).querySelectorAll(msg.selector).length; });
          sendResponse({ count });
        } catch (e) {
          sendResponse({ count: 0, error: e.message });
        }
        break;
    }
    return true;
  });

  // ============================================
  //  SCRAPING ENGINE (with scope/nested support)
  // ============================================
  function scrapeData(selectors, options) {
    try {
      if (!selectors || !selectors.length) {
        return { data: [], error: 'No selectors provided' };
      }

      const scopeSelector = options && options.scopeSelector;
      let rows = [];

      if (scopeSelector) {
        // SCOPED MODE: Find all parent containers, then extract children from each
        const containers = document.querySelectorAll(scopeSelector);
        if (!containers.length) {
          return { data: [], error: `No elements found for scope "${scopeSelector}"` };
        }

        containers.forEach(container => {
          const row = {};
          let hasValue = false;

          selectors.forEach(sel => {
            const el = container.querySelector(sel.query);
            const value = el ? extractValue(el, sel.extract) : '';
            row[sel.name] = value;
            if (value && value.trim()) hasValue = true;
          });

          if (hasValue) rows.push(row);
        });
      } else {
        // FLAT MODE: Query each selector from document root and zip by index
        let maxCount = 0;
        const selectorResults = {};

        selectors.forEach(sel => {
          const elements = document.querySelectorAll(sel.query);
          selectorResults[sel.name] = Array.from(elements).map(el => extractValue(el, sel.extract));
          maxCount = Math.max(maxCount, elements.length);
        });

        for (let i = 0; i < maxCount; i++) {
          const row = {};
          let hasValue = false;
          selectors.forEach(sel => {
            const values = selectorResults[sel.name];
            const val = i < values.length ? values[i] : '';
            row[sel.name] = val;
            if (val && val.trim()) hasValue = true;
          });
          if (hasValue) rows.push(row);
        }
      }

      return { data: rows, count: rows.length };
    } catch (err) {
      return { data: [], error: err.message };
    }
  }

  function extractValue(el, extractType) {
    switch (extractType) {
      case 'text': return (el.textContent || '').trim();
      case 'href': return el.href || el.getAttribute('href') || '';
      case 'src': return el.src || el.getAttribute('src') || '';
      case 'html': return el.innerHTML || '';
      case 'value': return el.value || el.getAttribute('value') || '';
      case 'data':
        const d = {};
        for (const a of el.attributes) {
          if (a.name.startsWith('data-')) d[a.name] = a.value;
        }
        return JSON.stringify(d);
      case 'attr':
        return el.getAttribute(el.__wspAttr || '') || '';
      default: return (el.textContent || '').trim();
    }
  }

  // ============================================
  //  INSPECTOR PANEL (DevTools-like)
  // ============================================
  function startPicker() {
    if (pickerActive) {
      // Already active - just bring panel to front
      if (inspectorPanel) inspectorPanel.style.zIndex = '2147483647';
      return;
    }
    pickerActive = true;
    selectedEl = null;

    createHighlightOverlay();
    createInspectorPanel();

    document.addEventListener('mousemove', onInspectorHover, true);
    document.addEventListener('click', onInspectorClick, true);
    document.addEventListener('keydown', onInspectorKeydown, true);
  }

  function stopPicker() {
    pickerActive = false;
    selectedEl = null;
    highlightedEl = null;

    removeHighlight();
    clearAllMatchHighlights();
    if (highlightOverlay) { highlightOverlay.remove(); highlightOverlay = null; }
    if (inspectorPanel) { inspectorPanel.remove(); inspectorPanel = null; }

    document.removeEventListener('mousemove', onInspectorHover, true);
    document.removeEventListener('click', onInspectorClick, true);
    document.removeEventListener('keydown', onInspectorKeydown, true);
  }

  // ---- Highlight Overlay ----
  function createHighlightOverlay() {
    if (highlightOverlay) highlightOverlay.remove();
    highlightOverlay = document.createElement('div');
    highlightOverlay.id = 'wsp-highlight-overlay';
    document.body.appendChild(highlightOverlay);
  }

  function updateHighlight(el) {
    if (!el || !highlightOverlay) return;
    const rect = el.getBoundingClientRect();
    Object.assign(highlightOverlay.style, {
      display: 'block',
      top: (rect.top + window.scrollY) + 'px',
      left: (rect.left + window.scrollX) + 'px',
      width: rect.width + 'px',
      height: rect.height + 'px'
    });
  }

  function removeHighlight() {
    if (highlightOverlay) highlightOverlay.style.display = 'none';
  }

  // ---- Inspector Panel ----
  function createInspectorPanel() {
    if (inspectorPanel) inspectorPanel.remove();
    inspectorPanel = document.createElement('div');
    inspectorPanel.id = 'wsp-inspector';
    inspectorPanel.innerHTML = `
      <div class="wsp-inspector-header">
        <div class="wsp-inspector-title">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#14a800" stroke-width="2">
            <path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/>
            <path d="M13 13l6 6"/>
          </svg>
          <span>Element Inspector</span>
          <span class="wsp-inspector-badge" id="wsp-mode-badge">HOVER MODE</span>
        </div>
        <div class="wsp-inspector-close" id="wsp-close-inspector">&times;</div>
      </div>

      <div class="wsp-inspector-body">
        <!-- Breadcrumb path -->
        <div class="wsp-inspector-section">
          <div class="wsp-inspector-label">Element Path</div>
          <div class="wsp-breadcrumb" id="wsp-breadcrumb">
            <span class="wsp-breadcrumb-empty">Hover over an element...</span>
          </div>
        </div>

        <!-- Element Info -->
        <div class="wsp-inspector-section">
          <div class="wsp-inspector-label">Element Info</div>
          <div class="wsp-info-grid" id="wsp-element-info">
            <div class="wsp-info-item">
              <span class="wsp-info-key">Tag</span>
              <span class="wsp-info-val" id="wsp-info-tag">-</span>
            </div>
            <div class="wsp-info-item">
              <span class="wsp-info-key">ID</span>
              <span class="wsp-info-val" id="wsp-info-id">-</span>
            </div>
            <div class="wsp-info-item">
              <span class="wsp-info-key">Classes</span>
              <span class="wsp-info-val" id="wsp-info-classes">-</span>
            </div>
            <div class="wsp-info-item">
              <span class="wsp-info-key">Size</span>
              <span class="wsp-info-val" id="wsp-info-size">-</span>
            </div>
          </div>
        </div>

        <!-- Generated Selector -->
        <div class="wsp-inspector-section">
          <div class="wsp-inspector-label">CSS Selector <span class="wsp-editable-hint">(editable)</span></div>
          <div class="wsp-selector-box">
            <input type="text" class="wsp-selector-input" id="wsp-selector-input" placeholder="Click an element to generate selector">
            <span class="wsp-match-count" id="wsp-match-count">0 matches</span>
          </div>
        </div>

        <!-- Preview -->
        <div class="wsp-inspector-section">
          <div class="wsp-inspector-label">Text Preview</div>
          <div class="wsp-preview" id="wsp-preview">-</div>
        </div>

        <!-- Column Config -->
        <div class="wsp-inspector-section" id="wsp-column-config" style="display:none;">
          <div class="wsp-inspector-label">Column Settings</div>
          <div class="wsp-config-row">
            <div class="wsp-config-field">
              <label>Column Name</label>
              <input type="text" class="wsp-config-input" id="wsp-col-name" placeholder="e.g. Job Title">
            </div>
            <div class="wsp-config-field">
              <label>Extract</label>
              <select class="wsp-config-select" id="wsp-col-extract">
                <option value="text">Text</option>
                <option value="href">Href</option>
                <option value="src">Src</option>
                <option value="html">HTML</option>
                <option value="value">Value</option>
                <option value="data">Data-*</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <div class="wsp-inspector-footer" id="wsp-inspector-footer">
        <button class="wsp-btn wsp-btn-cancel" id="wsp-btn-cancel">Cancel</button>
        <button class="wsp-btn wsp-btn-confirm" id="wsp-btn-confirm" disabled>Confirm Selection</button>
      </div>
    `;

    document.body.appendChild(inspectorPanel);

    // Make panel draggable
    makeDraggable(inspectorPanel, inspectorPanel.querySelector('.wsp-inspector-header'));

    // Make selector input editable - update match count on edit
    const selectorInput = inspectorPanel.querySelector('#wsp-selector-input');
    selectorInput.addEventListener('input', () => {
      const selector = selectorInput.value.trim();
      if (!selector) {
        inspectorPanel.querySelector('#wsp-match-count').textContent = '0 matches';
        return;
      }
      try {
        const count = document.querySelectorAll(selector).length;
        const matchEl = inspectorPanel.querySelector('#wsp-match-count');
        matchEl.textContent = `${count} match${count !== 1 ? 'es' : ''}`;
        matchEl.classList.toggle('wsp-match-many', count > 1);
        highlightAllMatches(selector);
      } catch (e) {
        inspectorPanel.querySelector('#wsp-match-count').textContent = 'invalid';
      }
    });

    // Button handlers
    inspectorPanel.querySelector('#wsp-close-inspector').addEventListener('click', (e) => {
      e.stopPropagation();
      stopPicker();
    });

    inspectorPanel.querySelector('#wsp-btn-cancel').addEventListener('click', (e) => {
      e.stopPropagation();
      stopPicker();
    });

    inspectorPanel.querySelector('#wsp-btn-confirm').addEventListener('click', (e) => {
      e.stopPropagation();
      confirmSelection();
    });

    // Prevent inspector panel clicks from triggering page clicks
    inspectorPanel.addEventListener('click', (e) => e.stopPropagation());
    inspectorPanel.addEventListener('mousemove', (e) => e.stopPropagation());
    inspectorPanel.addEventListener('mousedown', (e) => e.stopPropagation());
  }

  // ---- Draggable ----
  function makeDraggable(panel, handle) {
    let isDragging = false, offsetX = 0, offsetY = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.target.id === 'wsp-close-inspector') return;
      isDragging = true;
      offsetX = e.clientX - panel.getBoundingClientRect().left;
      offsetY = e.clientY - panel.getBoundingClientRect().top;
      panel.style.transition = 'none';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.left = Math.max(0, e.clientX - offsetX) + 'px';
      panel.style.top = Math.max(0, e.clientY - offsetY) + 'px';
    });

    document.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        if (panel) panel.style.transition = '';
      }
    });
  }

  // ---- Hover Handler ----
  function onInspectorHover(e) {
    if (!pickerActive || selectedEl) return;

    const target = e.target;
    if (target.closest('#wsp-inspector') || target.closest('#wsp-highlight-overlay')) return;

    highlightedEl = target;
    updateHighlight(target);
    updateInspectorInfo(target);
  }

  // ---- Click Handler ----
  function onInspectorClick(e) {
    if (!pickerActive) return;

    const target = e.target;
    if (target.closest('#wsp-inspector') || target.closest('#wsp-highlight-overlay')) return;

    e.preventDefault();
    e.stopPropagation();

    if (selectedEl === target) {
      // Deselect
      selectedEl = null;
      inspectorPanel.querySelector('#wsp-mode-badge').textContent = 'HOVER MODE';
      inspectorPanel.querySelector('#wsp-mode-badge').classList.remove('wsp-selected');
      inspectorPanel.querySelector('#wsp-btn-confirm').disabled = true;
      inspectorPanel.querySelector('#wsp-column-config').style.display = 'none';
      clearAllMatchHighlights();
      return;
    }

    // Select the element
    selectedEl = target;

    const badge = inspectorPanel.querySelector('#wsp-mode-badge');
    badge.textContent = 'SELECTED';
    badge.classList.add('wsp-selected');

    updateHighlight(target);
    updateInspectorInfo(target);

    // Show column config
    inspectorPanel.querySelector('#wsp-column-config').style.display = 'block';
    inspectorPanel.querySelector('#wsp-col-name').value = suggestColumnName(target);
    inspectorPanel.querySelector('#wsp-col-extract').value = suggestExtractType(target);

    // Enable confirm and make selector editable
    inspectorPanel.querySelector('#wsp-btn-confirm').disabled = false;

    // Highlight all matches
    const selector = generateSelector(target);
    highlightAllMatches(selector);
  }

  // ---- Key Handler ----
  function onInspectorKeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (selectedEl) {
        selectedEl = null;
        inspectorPanel.querySelector('#wsp-mode-badge').textContent = 'HOVER MODE';
        inspectorPanel.querySelector('#wsp-mode-badge').classList.remove('wsp-selected');
        inspectorPanel.querySelector('#wsp-btn-confirm').disabled = true;
        inspectorPanel.querySelector('#wsp-column-config').style.display = 'none';
        clearAllMatchHighlights();
      } else {
        stopPicker();
      }
    }
  }

  // ---- Update Inspector Info ----
  function updateInspectorInfo(el) {
    if (!inspectorPanel) return;

    const rect = el.getBoundingClientRect();
    const selector = generateSelector(el);
    let matchCount = 0;
    try { matchCount = document.querySelectorAll(selector).length; } catch (e) {}

    // Breadcrumb
    inspectorPanel.querySelector('#wsp-breadcrumb').innerHTML = buildBreadcrumb(el);

    // Info
    inspectorPanel.querySelector('#wsp-info-tag').textContent = el.tagName.toLowerCase();
    inspectorPanel.querySelector('#wsp-info-id').textContent = el.id || '-';

    const classes = Array.from(el.classList).filter(c => !c.startsWith('wsp-'));
    inspectorPanel.querySelector('#wsp-info-classes').textContent = classes.length ? classes.join(', ') : '-';
    inspectorPanel.querySelector('#wsp-info-size').textContent = `${Math.round(rect.width)} x ${Math.round(rect.height)}`;

    // Selector
    inspectorPanel.querySelector('#wsp-selector-input').value = selector;
    const matchEl = inspectorPanel.querySelector('#wsp-match-count');
    matchEl.textContent = `${matchCount} match${matchCount !== 1 ? 'es' : ''}`;
    matchEl.classList.toggle('wsp-match-many', matchCount > 1);

    // Preview
    const text = (el.textContent || '').trim();
    const href = el.getAttribute('href');
    const src = el.getAttribute('src');
    let preview = text.slice(0, 150);
    if (href) preview = `[href] ${href}`;
    else if (src) preview = `[src] ${src}`;
    inspectorPanel.querySelector('#wsp-preview').textContent = preview || '(empty)';
  }

  // ---- Breadcrumb ----
  function buildBreadcrumb(el) {
    const parts = [];
    let current = el;
    let depth = 0;
    while (current && current !== document.documentElement && depth < 5) {
      let label = current.tagName.toLowerCase();
      if (current.id) label += `#${current.id}`;
      else if (current.classList.length > 0) {
        const cls = Array.from(current.classList).filter(c => !c.startsWith('wsp-')).slice(0, 2);
        if (cls.length) label += '.' + cls.join('.');
      }

      const isActive = current === el;
      parts.unshift(`<span class="wsp-breadcrumb-item ${isActive ? 'wsp-active' : ''}">${escapeHtml(label)}</span>`);
      current = current.parentElement;
      depth++;
    }
    return parts.join('<span class="wsp-breadcrumb-sep">&rsaquo;</span>');
  }

  // ---- Highlight All Matches ----
  function highlightAllMatches(selector) {
    clearAllMatchHighlights();
    try {
      const els = document.querySelectorAll(selector);
      els.forEach(el => {
        if (el !== selectedEl && !el.closest('#wsp-inspector')) {
          el.classList.add('wsp-match-highlight');
          matchHighlights.push(el);
        }
      });
    } catch (e) {}
  }

  function clearAllMatchHighlights() {
    matchHighlights.forEach(el => {
      try { el.classList.remove('wsp-match-highlight'); } catch (e) {}
    });
    matchHighlights = [];
  }

  // ---- Confirm Selection ----
  function confirmSelection() {
    if (!selectedEl || !inspectorPanel) return;

    const selector = inspectorPanel.querySelector('#wsp-selector-input').value;
    const colName = inspectorPanel.querySelector('#wsp-col-name').value.trim() || 'Field';
    const extractType = inspectorPanel.querySelector('#wsp-col-extract').value;

    let matchCount = 0;
    try { matchCount = document.querySelectorAll(selector).length; } catch (e) {}

    // Send result back to popup/background
    chrome.runtime.sendMessage({
      action: 'pickerResult',
      selector,
      suggestedName: colName,
      extractType,
      sampleValue: extractValue(selectedEl, extractType),
      matchCount
    });

    clearAllMatchHighlights();
    stopPicker();
  }

  // ============================================
  //  SELECTOR GENERATION
  // ============================================
  function generateSelector(el) {
    // 1. ID selector
    if (el.id) return `#${CSS.escape(el.id)}`;

    // 2. Tag + unique classes
    if (el.classList.length > 0) {
      const classes = Array.from(el.classList)
        .filter(c => !c.startsWith('wsp-') && !c.startsWith('hover') && !c.startsWith('active') && !c.startsWith('focus'))
        .map(c => `.${CSS.escape(c)}`)
        .join('');
      if (classes) {
        const selector = `${el.tagName.toLowerCase()}${classes}`;
        try {
          const count = document.querySelectorAll(selector).length;
          if (count > 0 && count <= 50) return selector;
        } catch (e) {}
      }
    }

    // 3. Data attributes
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') && attr.name !== 'data-reactid' && attr.value) {
        const selector = `${el.tagName.toLowerCase()}[${attr.name}="${CSS.escape(attr.value)}"]`;
        try {
          if (document.querySelectorAll(selector).length <= 50) return selector;
        } catch (e) {}
      }
    }

    // 4. Role or aria attributes
    const role = el.getAttribute('role');
    if (role) {
      const selector = `${el.tagName.toLowerCase()}[role="${CSS.escape(role)}"]`;
      try {
        if (document.querySelectorAll(selector).length <= 50) return selector;
      } catch (e) {}
    }

    // 5. Build path from parent
    const path = [];
    let current = el;
    while (current && current !== document.body && path.length < 4) {
      let segment = current.tagName.toLowerCase();

      if (current.id) {
        segment = `#${CSS.escape(current.id)}`;
        path.unshift(segment);
        break;
      }

      const relevantClasses = Array.from(current.classList)
        .filter(c => !c.startsWith('wsp-') && !c.startsWith('hover'))
        .slice(0, 2);

      if (relevantClasses.length > 0) {
        segment += relevantClasses.map(c => `.${CSS.escape(c)}`).join('');
      }

      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(s => s.tagName === current.tagName);
        if (siblings.length > 1 && !relevantClasses.length) {
          const idx = Array.from(parent.children).indexOf(current) + 1;
          segment += `:nth-child(${idx})`;
        }
      }

      path.unshift(segment);
      current = current.parentElement;
    }

    return path.join(' > ');
  }

  function suggestColumnName(el) {
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').slice(0, 30);
    if (el.id) {
      const label = document.querySelector(`label[for="${el.id}"]`);
      if (label) return label.textContent.trim().slice(0, 30);
      return el.id.replace(/[-_]/g, ' ').replace(/\b\w/g, l => l.toUpperCase()).slice(0, 30);
    }
    if (el.placeholder) return el.placeholder.slice(0, 30);

    const classes = Array.from(el.classList).filter(c => !c.startsWith('wsp-'));
    if (classes.length > 0) {
      return classes[0].replace(/[-_]/g, ' ').replace(/\b\w/g, l => l.toUpperCase()).slice(0, 30);
    }

    const tagNames = {
      'h1': 'Heading', 'h2': 'Heading', 'h3': 'Heading', 'h4': 'Heading',
      'a': 'Link', 'img': 'Image', 'p': 'Paragraph',
      'span': 'Text', 'div': 'Block', 'li': 'List Item',
      'td': 'Cell', 'th': 'Header', 'input': 'Input',
      'button': 'Button', 'time': 'Time', 'price': 'Price'
    };
    return tagNames[el.tagName.toLowerCase()] || 'Field';
  }

  function suggestExtractType(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'href';
    if (tag === 'img' || tag === 'video' || tag === 'source') return 'src';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return 'value';
    if (el.dataset && Object.keys(el.dataset).length > 2) return 'data';
    return 'text';
  }

  function escapeHtml(str) {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
    return String(str).replace(/[&<>"]/g, c => map[c]);
  }
})();
