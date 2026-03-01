/* ============================================
   Web Scraper Pro - Background Service Worker
   Manages alarms, tab refresh, and scraping orchestration
   ============================================ */

// Active intervals map: jobId -> intervalId
const activeIntervals = new Map();

// ---- Message Handler ----
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.action) {
    case 'startJob':
      startJob(msg.job);
      break;
    case 'stopJob':
      stopJob(msg.jobId);
      break;
    case 'scrapeNow':
      executeScrape(msg.jobId);
      break;
    case 'pickerResult':
      // Save picker result to storage so popup can load it when reopened
      savePickerResult(msg);
      // Also try to relay to any open extension pages
      relayToExtensionPages(msg);
      break;
  }
  return true;
});

// Save picker result to storage so popup can retrieve it when reopened
async function savePickerResult(msg) {
  try {
    const stored = await chrome.storage.local.get('pendingPickerResults');
    const pending = stored.pendingPickerResults || [];
    pending.push({
      selector: msg.selector,
      suggestedName: msg.suggestedName || 'Field',
      extractType: msg.extractType || 'text',
      matchCount: msg.matchCount || 0,
      timestamp: Date.now()
    });
    await chrome.storage.local.set({ pendingPickerResults: pending });
  } catch (e) {
    console.error('[Scraper] Failed to save picker result:', e);
  }
}

// Relay messages to all extension views (popup, popped-out windows)
async function relayToExtensionPages(msg) {
  const views = await chrome.runtime.getContexts({
    contextTypes: ['POPUP', 'TAB']
  }).catch(() => []);

  // Fallback: broadcast to all runtime listeners
  try {
    chrome.runtime.sendMessage(msg).catch(() => {});
  } catch (e) {}
}

// ---- Alarm Handler (backup for service worker wake) ----
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name.startsWith('scrape_')) {
    const jobId = alarm.name.replace('scrape_', '');
    await executeScrape(jobId);
  }
});

// ---- Start a Scraping Job ----
async function startJob(job) {
  // Stop if already running
  stopJob(job.id);

  // Store job
  const stored = await chrome.storage.local.get('activeJobs');
  const jobs = stored.activeJobs || {};
  jobs[job.id] = job;
  await chrome.storage.local.set({ activeJobs: jobs });

  // Create alarm for periodic scraping (alarms have min 1 minute in MV3)
  const intervalMinutes = Math.max(job.intervalMs / 60000, 0.1);

  // Use alarms for intervals >= 1 minute
  if (intervalMinutes >= 1) {
    chrome.alarms.create(`scrape_${job.id}`, {
      delayInMinutes: intervalMinutes,
      periodInMinutes: intervalMinutes
    });
  }

  // For shorter intervals, use a self-rescheduling approach with setTimeout
  // Also do an initial scrape immediately
  await executeScrape(job.id);

  if (intervalMinutes < 1) {
    scheduleShortInterval(job.id, job.intervalMs);
  }

  console.log(`[Scraper] Started job ${job.id} with ${intervalMinutes}min interval`);
}

// ---- Short interval scheduling (< 1 minute) ----
function scheduleShortInterval(jobId, intervalMs) {
  const timeoutId = setTimeout(async () => {
    const stored = await chrome.storage.local.get('activeJobs');
    const jobs = stored.activeJobs || {};
    const job = jobs[jobId];

    if (job && job.status === 'running') {
      await executeScrape(jobId);
      scheduleShortInterval(jobId, intervalMs);
    }
  }, intervalMs);

  activeIntervals.set(jobId, timeoutId);
}

// ---- Stop a Scraping Job ----
async function stopJob(jobId) {
  // Clear alarm
  chrome.alarms.clear(`scrape_${jobId}`);

  // Clear short interval
  if (activeIntervals.has(jobId)) {
    clearTimeout(activeIntervals.get(jobId));
    activeIntervals.delete(jobId);
  }

  // Update status
  const stored = await chrome.storage.local.get('activeJobs');
  const jobs = stored.activeJobs || {};
  if (jobs[jobId]) {
    jobs[jobId].status = 'stopped';
    await chrome.storage.local.set({ activeJobs: jobs });
  }

  console.log(`[Scraper] Stopped job ${jobId}`);
}

// ---- Execute a Scrape ----
async function executeScrape(jobId) {
  try {
    const stored = await chrome.storage.local.get(['activeJobs', 'scrapedData', 'settings', 'emailConfig', 'stats']);
    const jobs = stored.activeJobs || {};
    const job = jobs[jobId];

    if (!job || job.status !== 'running') return;

    const tabId = job.tabId;

    // Check if tab still exists
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch (e) {
      // Tab was closed
      await notifyPopup('jobError', { jobId, error: `Tab was closed. Job "${job.tabTitle}" stopped.` });
      job.status = 'stopped';
      jobs[jobId] = job;
      await chrome.storage.local.set({ activeJobs: jobs });
      stopJob(jobId);
      return;
    }

    // Refresh the tab
    await chrome.tabs.reload(tabId);

    // Wait for page to load
    await waitForTabLoad(tabId);

    // Small delay to let dynamic content render
    await sleep(1500);

    // Inject content script if needed and scrape
    let results;
    try {
      results = await chrome.tabs.sendMessage(tabId, {
        action: 'scrape',
        selectors: job.selectors,
        options: job.options
      });
    } catch (e) {
      // Content script might not be loaded, inject it
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content/content.js']
      });
      await sleep(500);
      results = await chrome.tabs.sendMessage(tabId, {
        action: 'scrape',
        selectors: job.selectors,
        options: job.options
      });
    }

    if (results && results.data) {
      let allData = stored.scrapedData || {};
      let existing = allData[jobId] || [];
      let newData = results.data;

      // Add timestamp if enabled
      if (job.options.timestamp) {
        const ts = new Date().toLocaleString();
        newData = newData.map(row => ({ _timestamp: ts, ...row }));
      }

      // Deduplication
      if (job.options.deduplicate) {
        const existingSet = new Set(existing.map(r => JSON.stringify(r)));
        newData = newData.filter(r => !existingSet.has(JSON.stringify(r)));
      }

      // Append new data
      existing = existing.concat(newData);

      // Enforce max rows
      const maxRows = (stored.settings || {}).maxRows || 1000;
      if (existing.length > maxRows) {
        existing = existing.slice(-maxRows);
      }

      allData[jobId] = existing;

      // Update job stats
      job.lastRun = Date.now();
      job.runCount = (job.runCount || 0) + 1;
      jobs[jobId] = job;

      // Update total scraped
      const stats = stored.stats || { totalScraped: 0, emailsSent: 0 };
      stats.totalScraped += newData.length;

      await chrome.storage.local.set({
        activeJobs: jobs,
        scrapedData: allData,
        stats
      });

      // Notify popup
      await notifyPopup('scrapeComplete', {
        jobId,
        data: existing,
        rowCount: newData.length
      });

      // Notification if enabled
      if (job.options.notify && newData.length > 0) {
        chrome.notifications.create({
          type: 'basic',
          iconUrl: '../icons/icon128.png',
          title: 'Web Scraper Pro',
          message: `Found ${newData.length} new rows from "${job.tabTitle}"`
        });
      }

      // Auto-email if enabled
      if (job.options.autoEmail && newData.length > 0) {
        const ec = stored.emailConfig || {};
        if (ec.recipient) {
          const emailSent = await sendAutoEmailGmail(ec, existing, job.tabTitle);
          if (emailSent) {
            stats.emailsSent++;
            await chrome.storage.local.set({ stats });
          }
        }
      }

      // Update badge
      if ((stored.settings || {}).badge !== false) {
        const totalActive = Object.values(jobs).filter(j => j.status === 'running').length;
        chrome.action.setBadgeText({ text: totalActive > 0 ? String(totalActive) : '' });
        chrome.action.setBadgeBackgroundColor({ color: '#14a800' });
      }

      console.log(`[Scraper] Job ${jobId}: scraped ${newData.length} new rows (total: ${existing.length})`);
    }
  } catch (err) {
    console.error(`[Scraper] Error in job ${jobId}:`, err);
    await notifyPopup('jobError', { jobId, error: err.message });
  }
}

// ---- Wait for tab to finish loading ----
function waitForTabLoad(tabId) {
  return new Promise((resolve) => {
    const listener = (id, changeInfo) => {
      if (id === tabId && changeInfo.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);

    // Timeout after 30 seconds
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 30000);
  });
}

// ---- Send auto email via Gmail API ----
async function sendAutoEmailGmail(config, data, jobTitle) {
  try {
    // Get stored OAuth token (user must have signed in from the popup)
    const stored = await chrome.storage.local.get('gmailToken');
    const token = stored.gmailToken;

    if (!token) {
      console.log('[Scraper] No Gmail token available for auto-email');
      return false;
    }

    const csv = convertToCSV(data);
    const subject = `${config.subject || 'Scraper Export'} - ${jobTitle} - ${data.length} rows`;
    const body = `Auto-export from Web Scraper Pro\n\nJob: ${jobTitle}\nRows: ${data.length}\nTime: ${new Date().toLocaleString()}\n\nCSV file is attached.`;
    const fileName = `scraper_${jobTitle.replace(/[^a-zA-Z0-9]/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`;

    // Build MIME message
    const boundary = 'boundary_' + Date.now();
    const csvBase64 = btoa(unescape(encodeURIComponent(csv)));

    const mimeMessage = [
      `From: me`,
      `To: ${config.recipient}`,
      `Subject: ${subject}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      body,
      '',
      `--${boundary}`,
      `Content-Type: text/csv; name="${fileName}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${fileName}"`,
      '',
      csvBase64,
      '',
      `--${boundary}--`
    ].join('\r\n');

    const encodedMessage = btoa(unescape(encodeURIComponent(mimeMessage)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ raw: encodedMessage })
    });

    if (resp.ok) {
      console.log(`[Scraper] Auto-email sent to ${config.recipient}`);
      return true;
    } else {
      if (resp.status === 401) {
        // Token expired, clear it
        await chrome.storage.local.remove(['gmailToken', 'gmailEmail']);
      }
      console.error('[Scraper] Auto-email failed:', resp.status);
      return false;
    }
  } catch (err) {
    console.error('[Scraper] Auto-email error:', err);
    return false;
  }
}

// ---- Notify popup ----
async function notifyPopup(action, data) {
  try {
    chrome.runtime.sendMessage({ action, ...data });
  } catch (e) {
    // Popup might be closed
  }
}

// ---- CSV Conversion ----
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

// ---- Sleep utility ----
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ---- Startup: Resume active jobs ----
chrome.runtime.onStartup.addListener(async () => {
  const stored = await chrome.storage.local.get('activeJobs');
  const jobs = stored.activeJobs || {};

  Object.values(jobs).forEach(job => {
    if (job.status === 'running') {
      startJob(job);
    }
  });
});

// ---- Install handler ----
chrome.runtime.onInstalled.addListener(() => {
  console.log('[Scraper] Web Scraper Pro installed');
  chrome.action.setBadgeText({ text: '' });
});
