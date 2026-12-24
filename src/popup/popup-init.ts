import { extractDomain, dayResetMinutesOf, getLocalDateStr } from '../shared/utils.js';
import { readStored } from '../shared/session-history.js';
import { liveHistory, readTrackedTime } from '../shared/time-history.js';
import { AppState } from './state.js';
import { PORT, STORAGE } from '../shared/protocol.js';
import { UIManager } from './ui-manager.js';
import { CONFIG, ViewState } from './config.js';
import { StoragePanel } from './storage-panel.js';

declare const browser: typeof chrome;

// Expose UIManager globally for chart-builder callbacks
(window as unknown as { UIManager: typeof UIManager }).UIManager = UIManager;

export const App = {
  async initialize(): Promise<void> {
    try {
      // Held open so the background lights the toolbar icon while the dropdown is up.
      browser.runtime.connect({ name: PORT.DROPDOWN });
      this.setupEventListeners();
      await this.loadData();
      this.renderInitialView();
    } catch (error) {
      console.error("Error initializing popup:", error);
      UIManager.displayMessage('#detail-page .left-panel',
        "Could not load your time data.", 'error');
    }
  },

  setupEventListeners(): void {
    StoragePanel.attach();

    // Merged topbar: one nav button toggles between the two carousel pages.
    const navToggleBtn = document.getElementById('nav-toggle-btn');
    const settingsToggleBtn = document.getElementById('settings-toggle-btn');

    if (navToggleBtn) {
      navToggleBtn.addEventListener('click', () => {
        if (AppState.currentView === ViewState.DETAIL) {
          UIManager.showGeneralView();
        } else {
          UIManager.showDetailFor(AppState.selectedDomain);
        }
      });
    }

    // One button toggles the right-half settings overlay; the gear rotates while it is open.
    if (settingsToggleBtn) {
      settingsToggleBtn.addEventListener('click', () => UIManager.toggleSettings());
    }
  },

  async loadData(): Promise<void> {
    const activeTabs = await browser.tabs.query({ active: true, currentWindow: true });
    // Only http(s) pages are trackable (mirrors the background's isWebUrl /
    // tab-query filter). On a new-tab page, settings page, extension page, etc.
    // extractDomain would still return junk like "newtab" — gate on the scheme
    // so the detail view falls through to its "go to a real site" empty state
    // instead of showing a bogus domain + usage card.
    const activeUrl = activeTabs.length > 0 ? activeTabs[0].url : undefined;
    const isWebUrl = activeUrl?.startsWith('http://') || activeUrl?.startsWith('https://');
    const currentDomain = isWebUrl && activeUrl ? extractDomain(activeUrl) : null;

    const storedData = await browser.storage.local.get([
      STORAGE.TRACKED_TIME,
      STORAGE.SETTINGS,
      STORAGE.SESSION_HISTORY,
    ]);
    // Through the same readers the background uses, so the popup and the
    // background can never disagree about whether the stored data is readable.
    const tracked = readTrackedTime(storedData[STORAGE.TRACKED_TIME]);
    const sessions = readStored(storedData[STORAGE.SESSION_HISTORY]);
    AppState.storedByNewerVersion = tracked.fromFuture || sessions.fromFuture;
    const settings = storedData[STORAGE.SETTINGS] || { global: {}, domains: {} };

    if (settings.global?.scalingPower !== undefined) {
      CONFIG.scalingPower = Math.max(0.3, Math.min(1.0, settings.global.scalingPower));
    }

    // Mirror the background's day-reset hour so the popup's "today" agrees with
    // tracked time between midnight and the reset hour.
    AppState.dayResetMinutes = dayResetMinutesOf(settings.global);

    AppState.setCurrentDomain(currentDomain);
    AppState.setTimeHistory(liveHistory(tracked, getLocalDateStr(AppState.dayResetMinutes), Date.now()));
    AppState.sessionHistory = sessions.history;

    // After both stores are in AppState — the measurement reads them.
    StoragePanel.render();
  },

  renderInitialView(): void {
    // Before the empty check: an empty chart here would read as "your history
    // is gone", when it is intact and just unreadable by this build.
    if (AppState.storedByNewerVersion) {
      UIManager.displayMessage('#detail-page .left-panel',
        'Your data was saved by a newer version of WebTime, so this version cannot ' +
        'show it. It is safe and untouched. Update WebTime to see it again.');
      return;
    }

    if (!AppState.allTimeHistory || Object.keys(AppState.allTimeHistory).length === 0) {
      UIManager.displayMessage('#detail-page .left-panel',
        `No tracking data available yet for ${AppState.activeTabDomain || "any site"}. Start browsing to collect data.`);
      return;
    }

    UIManager.renderDetailView(AppState.selectedDomain);
    UIManager.showDetailView();
  }
};

// A field or select matches :focus-visible on a click too, so the popup's field rings hang on
// this class, set by Tab and cleared by any pointer.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') document.documentElement.classList.add('kbd');
}, true);
document.addEventListener('pointerdown', () => document.documentElement.classList.remove('kbd'), true);

document.addEventListener('DOMContentLoaded', () => App.initialize());

export default App;
