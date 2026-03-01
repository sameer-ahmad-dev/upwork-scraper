# Web Scraper Pro - Chrome Extension

A powerful Chrome extension for auto-refreshing tabs, scraping web data with dynamic CSS selectors, visual element picking, and exporting results via CSV or Gmail.

## Features

- **Auto-Refresh Timer** - Set custom intervals (1m to 24h) to automatically refresh any tab
- **Visual Element Picker** - Click on page elements to auto-generate CSS selectors (DevTools-like inspector panel)
- **Scope Containers** - Target repeating elements (e.g. `.job-card`, `.product-item`) for structured extraction
- **Dynamic Data Selectors** - Extract text, links, images, or HTML from multiple fields per container
- **Deduplication** - Automatically removes duplicate entries across scrape cycles
- **CSV Export** - Download scraped data as a CSV file
- **Gmail Integration** - Send scraped data directly via Gmail using Google OAuth 2.0
- **Saved Profiles** - Save and reuse scraper configurations for different sites
- **Dashboard** - Track active jobs, total scraped items, and recent activity
- **Notifications** - Get browser notifications when new data is found

## Screenshots

| Dashboard | Scraper Config | Data Preview |
|-----------|---------------|-------------|
| Active jobs overview with stats | Step-by-step scraper setup | Table view with export options |

## Installation

1. Clone this repository:
   ```bash
   git clone https://github.com/sameer-ahmad-dev/upwork-scraper.git
   ```

2. Open Chrome and navigate to `chrome://extensions/`

3. Enable **Developer mode** (toggle in top-right corner)

4. Click **Load unpacked** and select the cloned folder

5. The extension icon will appear in your toolbar

## Usage

### Basic Scraping

1. **Select a tab** - Choose which browser tab to scrape from the dropdown
2. **Set refresh timer** - Pick how often the page should auto-refresh (or scrape once)
3. **Set scope** *(optional)* - Define a container selector like `.job-card` to scrape repeating blocks
4. **Add selectors** - Define what data to extract (title, link, price, etc.) using CSS selectors or the visual picker
5. **Start scraping** - Hit the start button and let it run

### Visual Element Picker

- Click **Pick Element** to activate the inspector overlay on the page
- Hover over any element to see its selector, tag, classes, and size
- Click to confirm and auto-add the selector to your scraper config

### Exporting Data

- **CSV** - Click the CSV button in the Data tab to download
- **Gmail** - Connect your Google account in the Email tab to send data directly

## Gmail Setup (One-Time)

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Create a new project (or select existing)
3. Navigate to **APIs & Services** > **Library** > Enable **Gmail API**
4. Go to **OAuth consent screen** > Set up as External > Add your email as a test user
5. Go to **Credentials** > **Create Credentials** > **OAuth 2.0 Client ID**
6. Application type: **Web application**
7. Add the **Authorized redirect URI** shown in the extension's Email tab (include trailing `/`)
8. Copy the **Client ID** and paste it into the extension
9. Click **Sign in with Google**

## Project Structure

```
upwork-scraper/
├── manifest.json              # Extension manifest (MV3)
├── background/
│   └── service-worker.js      # Background worker - alarms, tab refresh, scrape orchestration
├── content/
│   ├── content.js             # Content script - DOM scraping & visual element picker
│   └── content.css            # Picker overlay & inspector panel styles
├── popup/
│   ├── popup.html             # Extension popup UI (Dashboard, Scraper, Data, Email, Settings)
│   ├── popup.js               # Popup logic - state management, tabs, scraper controls
│   └── popup.css              # Popup styling
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md
```

## Tech Stack

- **Manifest V3** - Latest Chrome extension platform
- **Vanilla JavaScript** - No frameworks or build tools required
- **Chrome APIs** - Tabs, Storage, Alarms, Scripting, Identity, Notifications
- **Google OAuth 2.0** - Gmail API integration for email exports

## Permissions

| Permission | Purpose |
|-----------|---------|
| `tabs` | Access tab info for scraping target selection |
| `activeTab` | Interact with the currently active tab |
| `scripting` | Inject content scripts for DOM scraping |
| `storage` | Persist jobs, data, profiles, and settings |
| `alarms` | Schedule auto-refresh intervals |
| `notifications` | Alert when new data is scraped |
| `identity` | Google OAuth for Gmail integration |

## License

This project is for personal/educational use.

## Author

**Sameer Ahmad** - [Portfolio](https://sameer-ahmad-dev.github.io/portfolio/) | [LinkedIn](https://www.linkedin.com/in/sameer-ahmad-python-developer) | [GitHub](https://github.com/sameer-ahmad-dev)
