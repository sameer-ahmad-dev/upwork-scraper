/* ============================================
   Web Scraper Pro - Popup Logic
   ============================================ */

// ---- State ----
let state = {
  activeJobs: {},
  scrapedData: {},
  emailConfig: {},
  settings: {},
  profiles: {},
  activityLog: [],
  emailHistory: [],
  stats: { totalScraped: 0, emailsSent: 0 }
};

// Track if we're running as a popped-out window
const isPoppedOut = new URLSearchParams(window.location.search).has('popout');

// ---- DOM Ready ----
document.addEventListener('DOMContentLoaded', async () => {
  await loadState();
  initTabs();
  initTabSelector();
  initTimerPresets();
  initSelectors();
  initScopeSelector();
  initScrapeControls();
  initPopOut();
  initDataTab();
  await initEmailTab();
  initSettingsTab();
  updateDashboard();
  updateProfiles();

  // Check for pending picker results
  await loadPendingPickerResults();

  // Listen for live picker results while popup is open
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.action === 'pickerResult') {
      addSelectorRow(msg.suggestedName || 'Field', msg.selector, msg.extractType || 'text');
      showToast(`Selector added: ${msg.selector} (${msg.matchCount} matches)`, 'success');
      chrome.storage.local.remove('pendingPickerResults');
    }
  });

  if (isPoppedOut) {
    document.body.classList.add('popped-out');
  }
});

// ---- State Management ----
async function loadState() {
  const stored = await chrome.storage.local.get([
    'activeJobs', 'scrapedData', 'emailConfig', 'settings',
    'profiles', 'activityLog', 'emailHistory', 'stats'
  ]);
  state.activeJobs = stored.activeJobs || {};
  state.scrapedData = stored.scrapedData || {};
  state.emailConfig = stored.emailConfig || {};
  state.settings = stored.settings || { maxRows: 1000, retention: 30, sound: true, badge: true };
  state.profiles = stored.profiles || {};
  state.activityLog = stored.activityLog || [];
  state.emailHistory = stored.emailHistory || [];
  state.stats = stored.stats || { totalScraped: 0, emailsSent: 0 };

  // Apply settings to UI
  if (document.getElementById('settMaxRows')) {
    document.getElementById('settMaxRows').value = state.settings.maxRows;
    document.getElementById('settRetention').value = state.settings.retention;
    document.getElementById('settSound').checked = state.settings.sound !== false;
    document.getElementById('settBadge').checked = state.settings.badge !== false;
  }

  // Load email config
  if (state.emailConfig.recipient) {
    const el = document.getElementById('emailRecipient');
    if (el) el.value = state.emailConfig.recipient;
  }
  if (state.emailConfig.subject) {
    const el = document.getElementById('emailSubject');
    if (el) el.value = state.emailConfig.subject;
  }
}

async function saveState(keys) {
  const data = {};
  keys.forEach(k => data[k] = state[k]);
  await chrome.storage.local.set(data);
}

// ---- Tab Navigation ----
function initTabs() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`panel-${tab.dataset.tab}`).classList.add('active');

      if (tab.dataset.tab === 'dashboard') updateDashboard();
      if (tab.dataset.tab === 'data') refreshDataTab();
      if (tab.dataset.tab === 'scraper') refreshTabList();
    });
  });
}

// ---- Tab Selector ----
function initTabSelector() {
  refreshTabList();
  document.getElementById('refreshTabs').addEventListener('click', refreshTabList);
  document.getElementById('tabSelect').addEventListener('change', onTabSelected);
}

async function refreshTabList() {
  const tabs = await chrome.tabs.query({});
  const select = document.getElementById('tabSelect');
  const currentVal = select.value;
  select.innerHTML = '<option value="">-- Select a tab --</option>';

  tabs.forEach(tab => {
    if (tab.url && !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://')) {
      const opt = document.createElement('option');
      opt.value = tab.id;
      const title = tab.title.length > 50 ? tab.title.substring(0, 50) + '...' : tab.title;
      opt.textContent = title;
      opt.dataset.url = tab.url;
      opt.dataset.favicon = tab.favIconUrl || '';
      select.appendChild(opt);
    }
  });

  if (currentVal) select.value = currentVal;
  validateScrapeReady();
}

function onTabSelected() {
  const select = document.getElementById('tabSelect');
  const opt = select.selectedOptions[0];
  const preview = document.getElementById('tabPreview');

  if (opt && opt.value) {
    preview.style.display = 'flex';
    document.getElementById('tabFavicon').src = opt.dataset.favicon || '';
    document.getElementById('tabUrl').textContent = opt.dataset.url || '';
  } else {
    preview.style.display = 'none';
  }
  validateScrapeReady();
}

// ---- Timer Presets ----
function initTimerPresets() {
  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('timerMinutes').value = btn.dataset.minutes;
      document.getElementById('timerSeconds').value = btn.dataset.seconds;
    });
  });
}

// ---- Scope Selector ----
function initScopeSelector() {
  const scopeInput = document.getElementById('scopeSelector');
  const pickScopeBtn = document.getElementById('btnPickScope');

  // Live validation as user types
  scopeInput.addEventListener('input', validateScope);

  // Pick scope from page
  pickScopeBtn.addEventListener('click', () => pickScopeElement());
}

async function validateScope() {
  const scope = document.getElementById('scopeSelector').value.trim();
  const infoEl = document.getElementById('scopeMatchInfo');
  const countEl = document.getElementById('scopeMatchCount');

  if (!scope) {
    infoEl.style.display = 'none';
    return;
  }

  const tabId = parseInt(document.getElementById('tabSelect').value);
  if (!tabId) {
    infoEl.style.display = 'none';
    return;
  }

  try {
    const result = await chrome.tabs.sendMessage(tabId, {
      action: 'testSelector',
      selector: scope
    });
    infoEl.style.display = 'flex';
    countEl.textContent = result.count;
    countEl.classList.toggle('has-matches', result.count > 0);
  } catch (e) {
    infoEl.style.display = 'flex';
    countEl.textContent = '?';
  }
}

async function pickScopeElement() {
  const tabId = parseInt(document.getElementById('tabSelect').value);
  if (!tabId) {
    showToast('Select a tab first', 'error');
    return;
  }

  try {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content/content.js'] });
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content/content.css'] });
    } catch (e) {}

    await chrome.tabs.sendMessage(tabId, { action: 'startPicker' });

    // Listen for result - will be saved as scope
    const listener = (msg) => {
      if (msg.action === 'pickerResult') {
        chrome.runtime.onMessage.removeListener(listener);
        document.getElementById('scopeSelector').value = msg.selector;
        validateScope();
        showToast(`Scope set: ${msg.selector} (${msg.matchCount} containers)`, 'success');
      }
    };
    chrome.runtime.onMessage.addListener(listener);

    // Also save to pending with type=scope
    await chrome.storage.local.set({ pendingPickerType: 'scope' });

    await chrome.tabs.update(tabId, { active: true });
    const tab = await chrome.tabs.get(tabId);
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch (err) {
    showToast('Cannot access this tab. Refresh the page.', 'error');
  }
}

// ---- Selectors ----
function initSelectors() {
  document.getElementById('addSelector').addEventListener('click', () => addSelectorRow());
  document.getElementById('btnPickElement').addEventListener('click', startElementPicker);
  addSelectorRow('Title', '', 'text');
}

function addSelectorRow(name = '', selector = '', extract = 'text') {
  const list = document.getElementById('selectorsList');
  const row = document.createElement('div');
  row.className = 'selector-row';
  row.innerHTML = `
    <input type="text" placeholder="Column name" value="${escapeHtml(name)}" class="sel-name">
    <input type="text" placeholder="CSS selector" value="${escapeHtml(selector)}" class="sel-query">
    <select class="sel-extract">
      <option value="text" ${extract === 'text' ? 'selected' : ''}>Text</option>
      <option value="href" ${extract === 'href' ? 'selected' : ''}>Href</option>
      <option value="src" ${extract === 'src' ? 'selected' : ''}>Src</option>
      <option value="html" ${extract === 'html' ? 'selected' : ''}>HTML</option>
      <option value="value" ${extract === 'value' ? 'selected' : ''}>Value</option>
      <option value="data" ${extract === 'data' ? 'selected' : ''}>Data-*</option>
    </select>
    <button class="btn-remove" title="Remove">&times;</button>
  `;

  row.querySelector('.btn-remove').addEventListener('click', () => {
    row.remove();
    validateScrapeReady();
  });

  row.querySelectorAll('input').forEach(inp => {
    inp.addEventListener('input', validateScrapeReady);
  });

  list.appendChild(row);
  validateScrapeReady();
}

function getSelectors() {
  const rows = document.querySelectorAll('.selector-row');
  const selectors = [];
  rows.forEach(row => {
    const name = row.querySelector('.sel-name').value.trim();
    const query = row.querySelector('.sel-query').value.trim();
    const extract = row.querySelector('.sel-extract').value;
    if (name && query) {
      selectors.push({ name, query, extract });
    }
  });
  return selectors;
}

function validateScrapeReady() {
  const tabId = document.getElementById('tabSelect').value;
  const selectors = getSelectors();
  const ready = tabId && selectors.length > 0;
  document.getElementById('btnStartScraping').disabled = !ready;
  document.getElementById('btnScrapeOnce').disabled = !ready;
}

// ---- Pop-Out Window ----
function initPopOut() {
  document.getElementById('btnPopOut').addEventListener('click', popOutWindow);
}

async function popOutWindow() {
  if (isPoppedOut) {
    showToast('Already in standalone window mode', 'info');
    return;
  }

  const popupUrl = chrome.runtime.getURL('popup/popup.html?popout=1');
  await chrome.windows.create({
    url: popupUrl, type: 'popup',
    width: 480, height: 700, top: 80, left: 80
  });
  window.close();
}

// ---- Element Picker ----
async function startElementPicker() {
  const tabId = parseInt(document.getElementById('tabSelect').value);
  if (!tabId) {
    showToast('Select a tab first', 'error');
    return;
  }

  try {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content/content.js'] });
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content/content.css'] });
    } catch (e) {}

    await chrome.tabs.sendMessage(tabId, { action: 'startPicker' });

    const listener = (msg) => {
      if (msg.action === 'pickerResult') {
        chrome.runtime.onMessage.removeListener(listener);
        addSelectorRow(msg.suggestedName || 'Field', msg.selector, msg.extractType || 'text');
        showToast(`Selector added: ${msg.selector} (${msg.matchCount} matches)`, 'success');
      }
    };
    chrome.runtime.onMessage.addListener(listener);

    // Save pending type as selector (not scope)
    await chrome.storage.local.set({ pendingPickerType: 'selector' });

    await chrome.tabs.update(tabId, { active: true });
    const tab = await chrome.tabs.get(tabId);
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch (err) {
    showToast('Cannot access this tab. Refresh the page.', 'error');
    console.error('Picker error:', err);
  }
}

// ---- Load Pending Picker Results ----
async function loadPendingPickerResults() {
  try {
    const stored = await chrome.storage.local.get(['pendingPickerResults', 'pendingPickerType']);
    const pending = stored.pendingPickerResults || [];
    if (pending.length > 0) {
      const fiveMinAgo = Date.now() - 5 * 60 * 1000;
      const recent = pending.filter(r => r.timestamp > fiveMinAgo);

      if (stored.pendingPickerType === 'scope' && recent.length > 0) {
        // Was picking a scope element
        const result = recent[0];
        document.getElementById('scopeSelector').value = result.selector;
        validateScope();
        showToast(`Scope selector loaded: ${result.selector}`, 'success');
      } else {
        // Was picking data selectors
        recent.forEach(result => {
          addSelectorRow(result.suggestedName || 'Field', result.selector, result.extractType || 'text');
        });
        if (recent.length > 0) {
          showToast(`${recent.length} selector(s) added from picker`, 'success');
        }
      }

      // Switch to Scraper tab
      if (recent.length > 0) {
        document.querySelector('[data-tab="scraper"]')?.click();
      }

      await chrome.storage.local.remove(['pendingPickerResults', 'pendingPickerType']);
    }
  } catch (e) {
    console.error('Failed to load pending picker results:', e);
  }
}

// ---- Scrape Controls ----
function initScrapeControls() {
  document.getElementById('btnStartScraping').addEventListener('click', startScraping);
  document.getElementById('btnStopScraping').addEventListener('click', stopCurrentScraping);
  document.getElementById('btnScrapeOnce').addEventListener('click', scrapeOnce);
  document.getElementById('btnSaveProfile').addEventListener('click', saveProfile);
}

async function startScraping() {
  const tabId = parseInt(document.getElementById('tabSelect').value);
  const minutes = parseInt(document.getElementById('timerMinutes').value) || 0;
  const seconds = parseInt(document.getElementById('timerSeconds').value) || 0;
  const intervalMs = (minutes * 60 + seconds) * 1000;

  if (intervalMs < 5000) {
    showToast('Minimum interval is 5 seconds', 'error');
    return;
  }

  const selectors = getSelectors();
  if (!selectors.length) {
    showToast('Add at least one selector', 'error');
    return;
  }

  const tab = await chrome.tabs.get(tabId);
  const jobId = `job_${Date.now()}`;
  const scopeSelector = document.getElementById('scopeSelector').value.trim();

  const job = {
    id: jobId,
    tabId,
    tabTitle: tab.title,
    tabUrl: tab.url,
    intervalMs,
    selectors,
    options: {
      scopeSelector: scopeSelector || null,
      deduplicate: document.getElementById('optDeduplicate').checked,
      timestamp: document.getElementById('optTimestamp').checked,
      notify: document.getElementById('optNotify').checked,
      autoEmail: document.getElementById('optAutoEmail').checked
    },
    status: 'running',
    createdAt: Date.now(),
    lastRun: null,
    runCount: 0
  };

  state.activeJobs[jobId] = job;
  state.scrapedData[jobId] = [];
  await saveState(['activeJobs', 'scrapedData']);

  chrome.runtime.sendMessage({ action: 'startJob', job });

  addActivity(`Started scraping "${tab.title}" every ${minutes}m ${seconds}s`);
  showToast('Scraping started!', 'success');
  updateScrapeUI(true);
  updateDashboard();
}

async function stopCurrentScraping() {
  const runningJobs = Object.values(state.activeJobs).filter(j => j.status === 'running');
  for (const job of runningJobs) {
    job.status = 'stopped';
    chrome.runtime.sendMessage({ action: 'stopJob', jobId: job.id });
  }
  await saveState(['activeJobs']);
  addActivity('Stopped all scraping jobs');
  showToast('Scraping stopped', 'info');
  updateScrapeUI(false);
  updateDashboard();
}

async function scrapeOnce() {
  const tabId = parseInt(document.getElementById('tabSelect').value);
  const selectors = getSelectors();
  if (!tabId || !selectors.length) return;

  const scopeSelector = document.getElementById('scopeSelector').value.trim();
  const options = {
    scopeSelector: scopeSelector || null,
    deduplicate: document.getElementById('optDeduplicate').checked,
    timestamp: document.getElementById('optTimestamp').checked
  };

  // Show loading state
  const btn = document.getElementById('btnScrapeOnce');
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Scraping...';

  try {
    // Inject content script if needed
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content/content.js'] });
    } catch (e) {}

    const results = await chrome.tabs.sendMessage(tabId, {
      action: 'scrape', selectors, options
    });

    if (results && results.data) {
      const jobId = 'oneoff_' + Date.now();
      const tab = await chrome.tabs.get(tabId);

      // Add timestamps if enabled
      if (options.timestamp) {
        const ts = new Date().toLocaleString();
        results.data = results.data.map(row => ({ _timestamp: ts, ...row }));
      }

      state.scrapedData[jobId] = results.data;
      state.stats.totalScraped += results.data.length;
      state.activeJobs[jobId] = {
        id: jobId, tabTitle: tab.title, tabUrl: tab.url,
        status: 'completed', runCount: 1, createdAt: Date.now()
      };
      await saveState(['scrapedData', 'stats', 'activeJobs']);

      addActivity(`One-time scrape: ${results.data.length} rows from "${tab.title}"`, 'success');
      showToast(`Scraped ${results.data.length} rows`, 'success');
      updateDashboard();

      document.querySelector('[data-tab="data"]').click();
      refreshDataTab();
    } else {
      showToast(results?.error || 'No data found', 'error');
    }
  } catch (err) {
    showToast('Scrape failed. Refresh the target page.', 'error');
    console.error('Scrape error:', err);
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

function updateScrapeUI(running) {
  document.getElementById('btnStartScraping').style.display = running ? 'none' : 'inline-flex';
  document.getElementById('btnStopScraping').style.display = running ? 'inline-flex' : 'none';
  const badge = document.getElementById('globalStatus');
  if (running) {
    badge.textContent = 'Active';
    badge.classList.add('active');
  } else {
    badge.textContent = 'Idle';
    badge.classList.remove('active');
  }
}

// ---- Profiles ----
async function saveProfile() {
  const name = prompt('Profile name:');
  if (!name) return;

  const profile = {
    name,
    scopeSelector: document.getElementById('scopeSelector').value.trim(),
    selectors: getSelectors(),
    minutes: parseInt(document.getElementById('timerMinutes').value) || 0,
    seconds: parseInt(document.getElementById('timerSeconds').value) || 0,
    options: {
      deduplicate: document.getElementById('optDeduplicate').checked,
      timestamp: document.getElementById('optTimestamp').checked,
      notify: document.getElementById('optNotify').checked,
      autoEmail: document.getElementById('optAutoEmail').checked
    },
    createdAt: Date.now()
  };

  state.profiles[name] = profile;
  await saveState(['profiles']);
  showToast(`Profile "${name}" saved`, 'success');
  updateProfiles();
}

function updateProfiles() {
  const list = document.getElementById('profilesList');
  const section = document.getElementById('profilesSection');
  const profiles = Object.values(state.profiles);

  if (!profiles.length) {
    section.style.display = 'none';
    return;
  }

  section.style.display = 'block';
  list.innerHTML = '';

  profiles.forEach(p => {
    const card = document.createElement('div');
    card.className = 'profile-card';
    const scopeLabel = p.scopeSelector ? ` | scope: ${p.scopeSelector}` : '';
    card.innerHTML = `
      <div>
        <div class="profile-name">${escapeHtml(p.name)}</div>
        <div class="profile-meta">${p.selectors.length} selectors &middot; ${p.minutes}m ${p.seconds}s${escapeHtml(scopeLabel)}</div>
      </div>
      <div style="display:flex;gap:4px;">
        <button class="btn btn-sm btn-secondary load-profile">Load</button>
        <button class="btn btn-sm btn-danger del-profile" style="padding:5px 8px;">&times;</button>
      </div>
    `;

    card.querySelector('.load-profile').addEventListener('click', (e) => {
      e.stopPropagation();
      loadProfile(p);
    });

    card.querySelector('.del-profile').addEventListener('click', async (e) => {
      e.stopPropagation();
      delete state.profiles[p.name];
      await saveState(['profiles']);
      updateProfiles();
      showToast(`Profile "${p.name}" deleted`, 'info');
    });

    list.appendChild(card);
  });
}

function loadProfile(profile) {
  document.getElementById('selectorsList').innerHTML = '';
  profile.selectors.forEach(s => addSelectorRow(s.name, s.query, s.extract));

  // Load scope
  document.getElementById('scopeSelector').value = profile.scopeSelector || '';
  validateScope();

  // Load timer
  document.getElementById('timerMinutes').value = profile.minutes;
  document.getElementById('timerSeconds').value = profile.seconds;

  // Load options
  document.getElementById('optDeduplicate').checked = profile.options.deduplicate;
  document.getElementById('optTimestamp').checked = profile.options.timestamp;
  document.getElementById('optNotify').checked = profile.options.notify;
  document.getElementById('optAutoEmail').checked = profile.options.autoEmail;

  document.querySelectorAll('.preset-btn').forEach(b => {
    b.classList.toggle('active',
      parseInt(b.dataset.minutes) === profile.minutes && parseInt(b.dataset.seconds) === profile.seconds
    );
  });

  validateScrapeReady();
  showToast(`Profile "${profile.name}" loaded`, 'success');
}

// ---- Dashboard ----
function updateDashboard() {
  const jobs = Object.values(state.activeJobs);
  const runningJobs = jobs.filter(j => j.status === 'running');

  document.getElementById('statActiveJobs').textContent = runningJobs.length;
  document.getElementById('statTotalScraped').textContent = formatNumber(state.stats.totalScraped);
  document.getElementById('statEmailsSent').textContent = state.stats.emailsSent;

  const hasRunning = runningJobs.length > 0;
  updateScrapeUI(hasRunning);

  const jobsList = document.getElementById('activeJobsList');
  if (!jobs.length) {
    jobsList.innerHTML = `
      <div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#555" stroke-width="1.5">
          <circle cx="12" cy="12" r="10"/>
          <line x1="12" y1="8" x2="12" y2="12"/>
          <line x1="12" y1="16" x2="12.01" y2="16"/>
        </svg>
        <p>No active scraping jobs</p>
        <small>Go to <strong>Scraper</strong> tab to create one</small>
      </div>
    `;
  } else {
    jobsList.innerHTML = '';
    jobs.forEach(job => {
      const card = document.createElement('div');
      card.className = 'job-card';
      const statusClass = job.status === 'running' ? 'running' : job.status === 'paused' ? 'paused' : 'stopped';
      const dataCount = (state.scrapedData[job.id] || []).length;
      const interval = Math.floor((job.intervalMs || 0) / 1000);
      const intervalStr = interval >= 60 ? `${Math.floor(interval / 60)}m ${interval % 60}s` : interval > 0 ? `${interval}s` : 'once';

      card.innerHTML = `
        <div class="job-status-dot ${statusClass}"></div>
        <div class="job-info">
          <div class="job-name">${escapeHtml(job.tabTitle || 'Unknown Tab')}</div>
          <div class="job-meta">
            <span>${intervalStr}</span>
            <span>${dataCount} rows</span>
            <span>${job.runCount || 0} runs</span>
          </div>
        </div>
        <div class="job-actions">
          ${job.status !== 'completed' ? `
            <button class="toggle-job" title="${job.status === 'running' ? 'Pause' : 'Resume'}">
              ${job.status === 'running' ? '&#9646;&#9646;' : '&#9654;'}
            </button>
          ` : ''}
          <button class="view-job" title="View data">&#128269;</button>
          <button class="delete-job danger" title="Delete">&times;</button>
        </div>
      `;

      const toggleBtn = card.querySelector('.toggle-job');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', async () => {
          if (job.status === 'running') {
            job.status = 'paused';
            chrome.runtime.sendMessage({ action: 'stopJob', jobId: job.id });
          } else {
            job.status = 'running';
            chrome.runtime.sendMessage({ action: 'startJob', job });
          }
          await saveState(['activeJobs']);
          updateDashboard();
        });
      }

      card.querySelector('.view-job').addEventListener('click', () => {
        document.querySelector('[data-tab="data"]').click();
        document.getElementById('dataJobSelect').value = job.id;
        refreshDataTab();
      });

      card.querySelector('.delete-job').addEventListener('click', async () => {
        if (job.status === 'running') {
          chrome.runtime.sendMessage({ action: 'stopJob', jobId: job.id });
        }
        delete state.activeJobs[job.id];
        delete state.scrapedData[job.id];
        await saveState(['activeJobs', 'scrapedData']);
        updateDashboard();
        showToast('Job deleted', 'info');
      });

      jobsList.appendChild(card);
    });
  }

  renderActivityLog();
}

// ---- Activity Log ----
function addActivity(msg, type = 'info') {
  state.activityLog.unshift({
    time: new Date().toLocaleTimeString(),
    msg,
    type
  });
  if (state.activityLog.length > 50) state.activityLog.pop();
  saveState(['activityLog']);
  renderActivityLog();
}

function renderActivityLog() {
  const log = document.getElementById('activityLog');
  if (!state.activityLog.length) {
    log.innerHTML = '<div class="empty-state small"><p>No recent activity</p></div>';
    return;
  }
  log.innerHTML = state.activityLog.slice(0, 20).map(entry => `
    <div class="log-entry">
      <span class="log-time">${entry.time}</span>
      <span class="log-msg ${entry.type === 'success' ? 'success' : entry.type === 'error' ? 'error' : ''}">${escapeHtml(entry.msg)}</span>
    </div>
  `).join('');
}

// ---- Data Tab ----
function initDataTab() {
  document.getElementById('btnDownloadCSV').addEventListener('click', downloadCSV);
  document.getElementById('btnEmailData').addEventListener('click', emailData);
  document.getElementById('btnClearData').addEventListener('click', clearCurrentData);
  document.getElementById('dataJobSelect').addEventListener('change', renderDataTable);
}

function refreshDataTab() {
  const select = document.getElementById('dataJobSelect');
  select.innerHTML = '<option value="">-- All data --</option>';

  Object.keys(state.scrapedData).forEach(jobId => {
    const job = state.activeJobs[jobId];
    const label = job ? job.tabTitle : jobId;
    const count = (state.scrapedData[jobId] || []).length;
    if (count > 0) {
      const opt = document.createElement('option');
      opt.value = jobId;
      opt.textContent = `${label} (${count} rows)`;
      select.appendChild(opt);
    }
  });

  renderDataTable();
}

function renderDataTable() {
  const jobId = document.getElementById('dataJobSelect').value;
  let data = [];

  if (jobId) {
    data = state.scrapedData[jobId] || [];
  } else {
    Object.values(state.scrapedData).forEach(d => { if (d) data = data.concat(d); });
  }

  const thead = document.getElementById('dataTableHead');
  const tbody = document.getElementById('dataTableBody');

  document.getElementById('dataRowCount').textContent = `${formatNumber(data.length)} rows`;
  document.getElementById('dataLastUpdate').textContent = data.length
    ? `Last update: ${new Date().toLocaleTimeString()}`
    : 'Never updated';

  if (!data.length) {
    thead.innerHTML = '';
    tbody.innerHTML = `
      <tr><td class="empty-state" colspan="100">
        <p>No data scraped yet</p>
        <small>Configure selectors and start scraping</small>
      </td></tr>
    `;
    return;
  }

  const columns = Object.keys(data[0]);
  thead.innerHTML = `<tr>${columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr>`;

  // Show last 200 rows (most recent first)
  const displayData = data.slice(-200).reverse();
  tbody.innerHTML = displayData.map(row =>
    `<tr>${columns.map(c => {
      const val = String(row[c] || '');
      return `<td title="${escapeHtml(val)}">${escapeHtml(val.length > 80 ? val.slice(0, 80) + '...' : val)}</td>`;
    }).join('')}</tr>`
  ).join('');
}

function downloadCSV() {
  const jobId = document.getElementById('dataJobSelect').value;
  let data = [];
  if (jobId) {
    data = state.scrapedData[jobId] || [];
  } else {
    Object.values(state.scrapedData).forEach(d => { if (d) data = data.concat(d); });
  }

  if (!data.length) {
    showToast('No data to export', 'error');
    return;
  }

  const csv = convertToCSV(data);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `scraper_export_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('CSV downloaded!', 'success');
}

async function clearCurrentData() {
  const jobId = document.getElementById('dataJobSelect').value;
  if (!confirm('Clear this data? This cannot be undone.')) return;

  if (jobId) {
    state.scrapedData[jobId] = [];
  } else {
    state.scrapedData = {};
  }
  await saveState(['scrapedData']);
  refreshDataTab();
  showToast('Data cleared', 'info');
}

// ---- Email (Gmail OAuth2 via launchWebAuthFlow) ----

let GOOGLE_CLIENT_ID = '';
const GOOGLE_SCOPES = 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email';

async function initEmailTab() {
  document.getElementById('btnGmailSignIn').addEventListener('click', gmailSignIn);
  document.getElementById('btnGmailSignOut').addEventListener('click', gmailSignOut);
  document.getElementById('btnSaveEmail').addEventListener('click', saveEmailConfig);
  document.getElementById('btnTestEmail').addEventListener('click', sendTestEmail);
  document.getElementById('btnSaveClientId').addEventListener('click', saveClientId);

  // Load saved client_id
  try {
    const result = await chrome.storage.local.get('googleClientId');
    if (result.googleClientId) {
      GOOGLE_CLIENT_ID = result.googleClientId;
      document.getElementById('googleClientId').value = result.googleClientId;
    }
  } catch (e) {
    console.error('Failed to load client ID:', e);
  }

  // Show redirect URI
  try {
    const redirectUri = chrome.identity.getRedirectURL();
    document.querySelectorAll('#redirectUri').forEach(el => {
      el.textContent = redirectUri;
    });
    const copyBtn = document.getElementById('btnCopyRedirect');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(redirectUri).then(() => {
          showToast('Redirect URI copied!', 'success');
        }).catch(() => {
          const codeEl = document.querySelector('#redirectUriBox code');
          if (codeEl) {
            const range = document.createRange();
            range.selectNodeContents(codeEl);
            window.getSelection().removeAllRanges();
            window.getSelection().addRange(range);
            showToast('URI selected - press Ctrl+C to copy', 'info');
          }
        });
      });
    }
  } catch (e) {
    document.querySelectorAll('#redirectUri').forEach(el => {
      el.textContent = 'Error: Reload extension.';
    });
  }

  checkGmailAuth();
}

async function checkGmailAuth() {
  try {
    const stored = await chrome.storage.local.get(['gmailToken', 'gmailEmail']);
    if (stored.gmailToken && stored.gmailEmail) {
      const valid = await verifyGmailToken(stored.gmailToken);
      if (valid) {
        showGmailConnected(stored.gmailEmail);
      } else {
        await chrome.storage.local.remove(['gmailToken', 'gmailEmail']);
      }
    }
  } catch (e) {}
}

async function saveClientId() {
  const clientId = document.getElementById('googleClientId').value.trim();
  if (!clientId) {
    showToast('Enter your Google OAuth Client ID', 'error');
    return;
  }
  GOOGLE_CLIENT_ID = clientId;
  await chrome.storage.local.set({ googleClientId: clientId });

  const btn = document.getElementById('btnSaveClientId');
  const origText = btn.textContent;
  btn.textContent = 'Saved!';
  btn.style.background = '#14a800';
  btn.style.color = 'white';
  setTimeout(() => {
    btn.textContent = origText;
    btn.style.background = '';
    btn.style.color = '';
  }, 2000);

  showToast('Client ID saved!', 'success');
}

async function gmailSignIn() {
  // Multiple fallback checks for client ID
  if (!GOOGLE_CLIENT_ID) {
    const stored = await chrome.storage.local.get('googleClientId');
    if (stored.googleClientId) {
      GOOGLE_CLIENT_ID = stored.googleClientId;
      document.getElementById('googleClientId').value = stored.googleClientId;
    }
  }
  if (!GOOGLE_CLIENT_ID) {
    const inputVal = document.getElementById('googleClientId').value.trim();
    if (inputVal) {
      GOOGLE_CLIENT_ID = inputVal;
      await chrome.storage.local.set({ googleClientId: inputVal });
    }
  }
  if (!GOOGLE_CLIENT_ID) {
    showToast('Enter and save your Google OAuth Client ID first', 'error');
    return;
  }

  try {
    const redirectUrl = chrome.identity.getRedirectURL();
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', GOOGLE_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', redirectUrl);
    authUrl.searchParams.set('response_type', 'token');
    authUrl.searchParams.set('scope', GOOGLE_SCOPES);
    authUrl.searchParams.set('prompt', 'consent');

    const responseUrl = await new Promise((resolve, reject) => {
      chrome.identity.launchWebAuthFlow(
        { url: authUrl.toString(), interactive: true },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        }
      );
    });

    const hashParams = new URL(responseUrl.replace('#', '?')).searchParams;
    const token = hashParams.get('access_token');

    if (!token) {
      showToast('Sign-in failed: No token received', 'error');
      return;
    }

    const userInfo = await fetchGmailUserInfo(token);

    await chrome.storage.local.set({
      gmailToken: token,
      gmailEmail: userInfo.email
    });
    state.emailConfig.gmailEmail = userInfo.email;
    await saveState(['emailConfig']);

    showGmailConnected(userInfo.email);
    showToast('Signed in as ' + userInfo.email, 'success');

  } catch (err) {
    if (err.message.includes('canceled') || err.message.includes('closed')) {
      showToast('Sign-in cancelled', 'info');
    } else {
      showToast('Sign-in failed: ' + err.message, 'error');
      console.error('Gmail sign-in error:', err);
    }
  }
}

async function gmailSignOut() {
  try {
    const stored = await chrome.storage.local.get('gmailToken');
    if (stored.gmailToken) {
      await fetch(`https://accounts.google.com/o/oauth2/revoke?token=${stored.gmailToken}`).catch(() => {});
    }
  } catch (e) {}

  await chrome.storage.local.remove(['gmailToken', 'gmailEmail']);
  delete state.emailConfig.gmailEmail;
  await saveState(['emailConfig']);

  document.getElementById('gmailConnected').style.display = 'none';
  document.getElementById('gmailNotConnected').style.display = 'block';
  showToast('Signed out from Google', 'info');
}

function showGmailConnected(email) {
  document.getElementById('gmailNotConnected').style.display = 'none';
  document.getElementById('gmailConnected').style.display = 'block';
  document.getElementById('gmailAccountEmail').textContent = email;
  document.getElementById('gmailAvatar').textContent = email.charAt(0).toUpperCase();
}

async function getStoredGmailToken() {
  const stored = await chrome.storage.local.get('gmailToken');
  if (!stored.gmailToken) return null;
  const valid = await verifyGmailToken(stored.gmailToken);
  if (valid) return stored.gmailToken;
  await chrome.storage.local.remove(['gmailToken', 'gmailEmail']);
  showGmailConnected_reset();
  return null;
}

function showGmailConnected_reset() {
  document.getElementById('gmailConnected').style.display = 'none';
  document.getElementById('gmailNotConnected').style.display = 'block';
}

async function verifyGmailToken(token) {
  try {
    const resp = await fetch(`https://www.googleapis.com/oauth2/v1/tokeninfo?access_token=${token}`);
    return resp.ok;
  } catch (e) {
    return false;
  }
}

async function fetchGmailUserInfo(token) {
  const resp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!resp.ok) throw new Error('Failed to fetch user info');
  return resp.json();
}

async function saveEmailConfig() {
  state.emailConfig = {
    ...state.emailConfig,
    recipient: document.getElementById('emailRecipient').value.trim(),
    subject: document.getElementById('emailSubject').value.trim() || 'Scraper Data Export'
  };
  await saveState(['emailConfig']);
  showToast('Email settings saved!', 'success');
}

async function sendTestEmail() {
  const ec = state.emailConfig;
  if (!ec.recipient) {
    showToast('Enter a recipient email first', 'error');
    return;
  }

  let token = await getStoredGmailToken();
  if (!token) {
    showToast('Sign in with Google first', 'error');
    return;
  }

  try {
    const csv = 'Column1,Column2\nTest,Data\nHello,World';
    const result = await sendGmailWithCSV(
      token, ec.gmailEmail || 'me', ec.recipient,
      `${ec.subject || 'Scraper Data Export'} - Test Email`,
      'This is a test email from Web Scraper Pro.\n\nCSV data is attached.',
      csv, 'test_data.csv'
    );

    if (result.success) {
      showToast('Test email sent via Gmail!', 'success');
      addEmailHistory('Test email sent', 'success');
    } else {
      showToast('Failed: ' + result.error, 'error');
      addEmailHistory('Test email failed', 'failed');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
    addEmailHistory('Test email failed', 'failed');
  }
}

async function emailData() {
  const ec = state.emailConfig;
  if (!ec.recipient) {
    showToast('Configure recipient email first', 'error');
    document.querySelector('[data-tab="email"]').click();
    return;
  }

  let token = await getStoredGmailToken();
  if (!token) {
    showToast('Sign in with Google first', 'error');
    document.querySelector('[data-tab="email"]').click();
    return;
  }

  const jobId = document.getElementById('dataJobSelect').value;
  let data = [];
  if (jobId) {
    data = state.scrapedData[jobId] || [];
  } else {
    Object.values(state.scrapedData).forEach(d => { if (d) data = data.concat(d); });
  }

  if (!data.length) {
    showToast('No data to send', 'error');
    return;
  }

  const csv = convertToCSV(data);
  const fileName = `scraper_export_${new Date().toISOString().slice(0, 10)}.csv`;

  try {
    const result = await sendGmailWithCSV(
      token, ec.gmailEmail || 'me', ec.recipient,
      `${ec.subject || 'Scraper Data Export'} - ${data.length} rows - ${new Date().toLocaleDateString()}`,
      `Scraped data export from Web Scraper Pro.\n\nRows: ${data.length}\nDate: ${new Date().toLocaleString()}\n\nCSV file is attached.`,
      csv, fileName
    );

    if (result.success) {
      state.stats.emailsSent++;
      await saveState(['stats']);
      showToast(`Email sent! (${data.length} rows)`, 'success');
      addEmailHistory(`Sent ${data.length} rows to ${ec.recipient}`, 'success');
      updateDashboard();
    } else {
      showToast('Failed: ' + result.error, 'error');
      addEmailHistory('Send failed: ' + result.error, 'failed');
    }
  } catch (err) {
    showToast('Email error: ' + err.message, 'error');
    addEmailHistory('Send failed', 'failed');
  }
}

async function sendGmailWithCSV(token, fromEmail, toEmail, subject, body, csvContent, fileName) {
  const boundary = 'boundary_' + Date.now();
  const csvBase64 = btoa(unescape(encodeURIComponent(csvContent)));

  const mimeMessage = [
    `From: ${fromEmail}`, `To: ${toEmail}`, `Subject: ${subject}`,
    `MIME-Version: 1.0`, `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '', `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', '', body, '',
    `--${boundary}`, `Content-Type: text/csv; name="${fileName}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${fileName}"`,
    '', csvBase64, '', `--${boundary}--`
  ].join('\r\n');

  const encodedMessage = btoa(unescape(encodeURIComponent(mimeMessage)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  try {
    const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: encodedMessage })
    });

    if (resp.ok) {
      return { success: true };
    } else {
      const errData = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        await chrome.storage.local.remove(['gmailToken', 'gmailEmail']);
        showGmailConnected_reset();
        return { success: false, error: 'Token expired. Sign in again.' };
      }
      return { success: false, error: errData.error?.message || `HTTP ${resp.status}` };
    }
  } catch (err) {
    return { success: false, error: err.message };
  }
}

function addEmailHistory(msg, status) {
  state.emailHistory.unshift({ time: new Date().toLocaleString(), msg, status });
  if (state.emailHistory.length > 20) state.emailHistory.pop();
  saveState(['emailHistory']);
  renderEmailHistory();
}

function renderEmailHistory() {
  const el = document.getElementById('emailHistory');
  if (!state.emailHistory.length) {
    el.innerHTML = '<div class="empty-state small"><p>No emails sent yet</p></div>';
    return;
  }
  el.innerHTML = state.emailHistory.map(e => `
    <div class="log-entry">
      <span class="log-time">${e.time}</span>
      <span class="log-msg ${e.status === 'success' ? 'success' : 'error'}">${escapeHtml(e.msg)}</span>
    </div>
  `).join('');
}

// ---- Settings ----
function initSettingsTab() {
  document.getElementById('btnExportAll').addEventListener('click', exportAllData);
  document.getElementById('btnClearAll').addEventListener('click', clearAllData);
  document.getElementById('btnImportConfig').addEventListener('click', importConfig);

  ['settMaxRows', 'settRetention'].forEach(id => {
    document.getElementById(id).addEventListener('change', saveSettings);
  });
  ['settSound', 'settBadge'].forEach(id => {
    document.getElementById(id).addEventListener('change', saveSettings);
  });
}

async function saveSettings() {
  state.settings = {
    maxRows: parseInt(document.getElementById('settMaxRows').value) || 1000,
    retention: parseInt(document.getElementById('settRetention').value) || 30,
    sound: document.getElementById('settSound').checked,
    badge: document.getElementById('settBadge').checked
  };
  await saveState(['settings']);
}

function exportAllData() {
  const exportObj = {
    version: '1.0.0',
    exportDate: new Date().toISOString(),
    profiles: state.profiles,
    emailConfig: { recipient: state.emailConfig.recipient, subject: state.emailConfig.subject },
    settings: state.settings,
    scrapedData: state.scrapedData
  };
  const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `scraper_backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Data exported!', 'success');
}

function importConfig() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (data.profiles) state.profiles = data.profiles;
      if (data.emailConfig) state.emailConfig = { ...state.emailConfig, ...data.emailConfig };
      if (data.settings) state.settings = data.settings;
      await saveState(['profiles', 'emailConfig', 'settings']);
      await loadState();
      updateProfiles();
      showToast('Config imported!', 'success');
    } catch (err) {
      showToast('Invalid config file', 'error');
    }
  };
  input.click();
}

async function clearAllData() {
  if (!confirm('Clear ALL scraped data and jobs? This cannot be undone.')) return;

  Object.keys(state.activeJobs).forEach(jobId => {
    chrome.runtime.sendMessage({ action: 'stopJob', jobId });
  });

  state.activeJobs = {};
  state.scrapedData = {};
  state.activityLog = [];
  state.stats = { totalScraped: 0, emailsSent: 0 };

  await saveState(['activeJobs', 'scrapedData', 'activityLog', 'stats']);
  updateDashboard();
  showToast('All data cleared', 'info');
}

// ---- Utility Functions ----
function convertToCSV(data) {
  if (!data.length) return '';
  const columns = Object.keys(data[0]);
  const header = columns.map(c => `"${c.replace(/"/g, '""')}"`).join(',');
  const rows = data.map(row =>
    columns.map(c => {
      const val = String(row[c] || '').replace(/"/g, '""');
      return `"${val}"`;
    }).join(',')
  );
  return [header, ...rows].join('\n');
}

function escapeHtml(str) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(str).replace(/[&<>"']/g, c => map[c]);
}

function formatNumber(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ---- Listen for messages from background ----
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'scrapeComplete') {
    const { jobId, data, rowCount } = msg;
    if (state.activeJobs[jobId]) {
      state.activeJobs[jobId].lastRun = Date.now();
      state.activeJobs[jobId].runCount = (state.activeJobs[jobId].runCount || 0) + 1;
    }
    state.scrapedData[jobId] = data;
    state.stats.totalScraped += rowCount;
    saveState(['activeJobs', 'scrapedData', 'stats']);
    addActivity(`Scraped ${rowCount} rows`, 'success');
    updateDashboard();
  }

  if (msg.action === 'jobError') {
    addActivity(`Error: ${msg.error}`, 'error');
    showToast(msg.error, 'error');
  }
});
