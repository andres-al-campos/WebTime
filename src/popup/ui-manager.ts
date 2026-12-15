import { CONFIG, COLORS, ViewState } from './config.js';
import { AppState } from './state.js';
import { MSG, STORAGE } from '../shared/protocol.js';
import {
  processGeneralViewData,
  processDetailViewData,
  calculateTodaysTotals,
  type GeneralViewData,
  type DetailViewData
} from './data-processor.js';
import {
  buildGeneralViewChart,
  buildDetailViewChart,
  buildPieChart,
  highlightBar,
  type DomainPieData
} from './chart-builder.js';
import { formatDuration, formatDurationHM, getLocalDateStr, formatDateWithDayOfWeek, dayResetMinutesOf, formatTimeOfDay, parseTimeOfDay, DEFAULT_START_COUNTDOWN_S, DEFAULT_START_QUESTION } from '../shared/utils.js';
import { renderSessionCard, renderSessionSettingsCard, stepper } from './session-card.js';
import { renderPastDayCards, backToTodayButton } from './past-day-cards.js';
import { sessionsFor } from '../shared/session-history.js';
import { DEFAULT_NUDGES_PER_SESSION } from '../shared/session-model.js';
import type { ChartInstance, WebTimeSettings } from '../types.js';

declare const browser: typeof chrome;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const Chart: new (ctx: CanvasRenderingContext2D, config: any) => ChartInstance;

interface ExtendedChart {
  totalTimeData?: GeneralViewData;
  _deadZoneHitbox?: HTMLDivElement;
  data?: { labels?: string[]; datasets?: unknown[] };
  options?: { scales?: { x?: Record<string, unknown> } };
  update(mode?: string): void;
  destroy(): void;
  chartArea?: { left: number; right: number; bottom: number };
}

/** Wire a click-to-capture keyboard shortcut input. */
/** What the shortcut field shows when the shortcut is off. Display only — the
 *  disabled STATE lives in `dataset.disabled` and nothing compares against this
 *  text, so it can be reworded freely. It used to be both at once, and a save
 *  path that string-matched it turned a label into a serialization boundary. */
const SHORTCUT_DISABLED_LABEL = 'Disabled';

const CAPTURING_LABEL = 'Press a key combo…';

function setupShortcutCapture(input: HTMLInputElement): void {
  if (input.dataset.captureSetup === 'true') return;
  input.dataset.captureSetup = 'true';

  let capturing = false;
  // What the field showed before capture began, so an aborted capture can put
  // it back. Restoring a hardcoded default instead would both forget a custom
  // shortcut and silently re-enable a disabled one — the displayed value would
  // then disagree with dataset.disabled, which is what save() actually reads.
  let priorValue = input.value;

  const stopCapture = (): void => {
    capturing = false;
    input.blur();
  };

  input.addEventListener('focus', () => {
    capturing = true;
    priorValue = input.value;
    input.value = CAPTURING_LABEL;
  });

  input.addEventListener('blur', () => {
    if (capturing) {
      // Aborted without pressing anything — restore previous
      capturing = false;
      // Blurred without pressing anything: restore exactly what was there.
      if (input.value === CAPTURING_LABEL) {
        input.value = priorValue;
      }
    }
  });

  input.addEventListener('keydown', (e) => {
    if (!capturing) return;
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const parts: string[] = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.metaKey) parts.push('Cmd');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    // Use e.code for letter/digit keys so Alt+E doesn't become Alt+´ on Mac
    let k: string;
    if (/^Key[A-Z]$/.test(e.code)) {
      k = e.code.slice(3); // "KeyE" -> "E"
    } else if (/^Digit\d$/.test(e.code)) {
      k = e.code.slice(5); // "Digit1" -> "1"
    } else {
      k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    }
    parts.push(k);
    input.value = parts.join('+');
    delete input.dataset.disabled;
    stopCapture();
    void saveSettings();
  });
}

/** Open the right-half settings overlay (slides in from the right edge). */
export function openSettings(): void {
  const overlay = document.getElementById('settings-overlay');
  // Closed, the sheet sits off to the side: inert keeps Tab from landing on controls nobody can see.
  if (overlay) { overlay.classList.add('open'); overlay.inert = false; }
  document.getElementById('settings-toggle-btn')?.classList.add('is-open');
  document.getElementById('settings-toggle-btn')?.setAttribute('aria-expanded', 'true');
  loadSettings();
}

/** Close the settings overlay. */
export function closeSettings(): void {
  const overlay = document.getElementById('settings-overlay');
  if (overlay) { overlay.classList.remove('open'); overlay.inert = true; }
  flushDayReset();
  document.getElementById('settings-toggle-btn')?.classList.remove('is-open');
  document.getElementById('settings-toggle-btn')?.setAttribute('aria-expanded', 'false');
}

/** Toggle the settings overlay — the topbar menu button both opens and closes
 *  it (the gear rotates while open), so there's no separate close control to reach. */
export function toggleSettings(): void {
  const overlay = document.getElementById('settings-overlay');
  if (overlay?.classList.contains('open')) closeSettings();
  else openSettings();
}

/** Update the merged topbar's nav label, site context, and hero numbers
 *  for the current view. The nav button toggles to the *other* view. */
function updateTopbar(): void {
  const isDetail = AppState.currentView === ViewState.DETAIL;

  const navBtn = document.getElementById('nav-toggle-btn');
  if (navBtn) navBtn.textContent = isDetail ? '◂  All sites' : 'This site  ▸';

  // Left context: site identity (detail) vs. "All sites" (general). On a
  // non-trackable page (no real domain) the detail view shows neither — the
  // header right stays blank, matching the "go to a real site" empty state.
  const hasDomain = isDetail && !!AppState.selectedDomain;
  const siteId = document.getElementById('topbar-site');
  const allId = document.getElementById('topbar-all');
  if (siteId) siteId.hidden = !hasDomain;
  if (allId) allId.hidden = isDetail;

  if (hasDomain) {
    const nameEl = document.getElementById('topbar-site-name');
    if (nameEl) nameEl.textContent = AppState.selectedDomain;
  }
}

/** A "NN% below/above your avg" delta phrase, colored by direction. Green when
 *  at/under the average (a win), grey — not red — when over (forgiving). Returns
 *  null when there's no average yet (first day of data). */
function deltaPhrase(delta: number | null): HTMLElement | null {
  if (delta === null) return null;
  const below = delta <= 0;
  const el = document.createElement('span');
  el.className = `usage-delta ${below ? 'good' : 'dim'}`;
  // Arrow carries direction (↓ under = good, ↑ over), so the words drop out.
  el.textContent = `${below ? '↓' : '↑'} ${Math.abs(delta)}% from avg`;
  return el;
}

/** A stat column: big value over a quiet caption, both left-aligned in the
 *  column so the caption sits directly under its number. */
function usageStat(value: string, caption: string): HTMLElement {
  const stat = document.createElement('div');
  stat.className = 'usage-stat';
  const val = document.createElement('span');
  val.className = 'usage-val';
  val.textContent = value;
  const cap = document.createElement('span');
  cap.className = 'usage-cap';
  cap.textContent = caption;
  stat.append(val, cap);
  return stat;
}

/** A headline row holding one or more stat columns. */
function usageHeadline(...stats: HTMLElement[]): HTMLElement {
  const row = document.createElement('div');
  row.className = 'usage-headline';
  row.append(...stats);
  return row;
}

/** A slash separator between two stat columns, aligned to the value row. */
function usageSlash(): HTMLElement {
  const s = document.createElement('span');
  s.className = 'usage-slash';
  s.textContent = '/';
  return s;
}

/** Detail page Usage card: this-site / all-sites side by side (value over its
 *  own caption), then how this site compares to THIS domain's 7-day average.
 *  Defaults to today; a past day passes its date and gets a back button. */
function updateDetailUsageCard(selectedDate?: string): void {
  const host = document.getElementById('detail-usage-card');
  if (!host) return;

  // No real domain (new-tab / settings / extension page) → no usage card at all;
  // the left panel's "go to a real site" message stands on its own.
  if (!AppState.selectedDomain || !AppState.allTimeHistory) {
    host.replaceChildren();
    host.hidden = true;
    return;
  }
  host.hidden = false;

  const today = getLocalDateStr(AppState.dayResetMinutes);
  const day = selectedDate || today;
  const domain = AppState.selectedDomain;
  const totals = calculateTodaysTotals(AppState.allTimeHistory, day, domain);

  const head = usageHeadline(
    usageStat(formatDurationHM(totals.domain), 'This site'),
    usageSlash(),
    usageStat(formatDurationHM(totals.total), 'All sites')
  );

  const out: HTMLElement[] = [eyebrow('Usage'), head];
  const delta = deltaPhrase(domainDayVsAverage(domain, day)?.delta ?? null);
  if (delta) {
    const sub = document.createElement('div');
    sub.className = 'usage-deltaline';
    const ctx = document.createElement('span');
    ctx.className = 'usage-deltactx';
    ctx.textContent = ' on this site';
    sub.append(delta, ctx);
    out.push(sub);
  }
  // The way back out of a past day. Unlocking re-renders the detail view, which
  // takes the today branch and restores the live cards.
  if (day !== today) {
    out.push(backToTodayButton(() => {
      // Select today rather than clearing the lock: a day is always selected in
      // this view, and the chart highlight has to follow the panel. Panel only —
      // rebuilding the chart would replay its entry animation.
      selectDetailDay(null);
    }));
  }
  host.replaceChildren(...out);
}

/** General page Usage-breakdown headline: all-sites total for the selected day +
 *  how it compares to the all-sites 7-day average. Sits atop the breakdown bars. */
function updateGeneralUsageHead(selectedDate?: string): void {
  const host = document.getElementById('usage-breakdown-head');
  if (!host || !AppState.allTimeHistory) return;

  const today = getLocalDateStr(AppState.dayResetMinutes);
  const day = selectedDate || today;
  const stats = dayVsAverage(day);
  const totals = calculateTodaysTotals(AppState.allTimeHistory, day, '');

  // Value + delta share a baseline row (so the delta sits at the big number's
  // bottom); the "all sites" caption hangs below the value.
  const stat = document.createElement('div');
  stat.className = 'usage-stat';
  const valRow = document.createElement('div');
  valRow.className = 'usage-valrow';
  const val = document.createElement('span');
  val.className = 'usage-val';
  val.textContent = formatDurationHM(totals.total);
  valRow.append(val);
  const delta = deltaPhrase(stats?.delta ?? null);
  if (delta) valRow.append(delta);
  const cap = document.createElement('span');
  cap.className = 'usage-cap';
  cap.textContent = 'All sites';
  stat.append(valRow, cap);

  const head = usageHeadline(stat);
  host.replaceChildren(eyebrow('Usage breakdown'), head);
}

/** A small uppercase section eyebrow (the shared .usage-eyebrow title style). */
function eyebrow(text: string): HTMLElement {
  const e = document.createElement('div');
  e.className = 'usage-eyebrow';
  e.textContent = text;
  return e;
}

/** The 7-day average (seconds) for a day and that day's % vs the average.
 *  `delta` is null when there's no average yet (e.g. the first day of data). */
function dayVsAverage(dateString: string): { avgSec: number | null; delta: number | null } | null {
  if (!AppState.allTimeHistory) return null;
  const data = processGeneralViewData(AppState.allTimeHistory);
  const idx = data.dailyData.findIndex(d => d.date === dateString);
  if (idx < 0) return null;
  const avg = data.movingAverageData[idx]?.averageSeconds || 0;
  if (avg <= 0) return { avgSec: null, delta: null };
  const daySec = data.dailyData[idx].totalSeconds;
  return { avgSec: avg, delta: Math.round(((daySec - avg) / avg) * 100) };
}

/** As dayVsAverage, but for a single domain: today's time on `domain` vs that
 *  domain's own 7-day moving average. */
function domainDayVsAverage(domain: string, dateString: string): { avgSec: number | null; delta: number | null } | null {
  if (!AppState.allTimeHistory || !domain) return null;
  const data = processDetailViewData(AppState.allTimeHistory, domain);
  const idx = data.dailyData.findIndex(d => d.date === dateString);
  if (idx < 0) return null;
  const avg = data.movingAverageData[idx]?.averageSeconds || 0;
  if (avg <= 0) return { avgSec: null, delta: null };
  const daySec = data.dailyData[idx].domainSeconds;
  return { avgSec: avg, delta: Math.round(((daySec - avg) / avg) * 100) };
}

export function showGeneralView(): void {
  AppState.setView(ViewState.GENERAL);
  const container = document.querySelector('.pages-container');
  if (container) {
    container.className = 'pages-container show-general';
  }

  updateTopbar();
  updateGeneralUsageHead();

  if (!AppState.generalChartCreated) {
    renderGeneralView();
    AppState.markGeneralChartCreated();
  }
}

export function showDetailView(): void {
  AppState.setView(ViewState.DETAIL);
  const container = document.querySelector('.pages-container');
  if (container) {
    container.className = 'pages-container show-detail';
  }

  updateTopbar();
  updateDetailUsageCard();
}

// Live handles for the global-settings steppers, so repeated loadSettings calls
// update the displayed value instead of stacking duplicate controls.
const settingsSteppers: Record<string, { setValue: (v: number) => void }> = {};

/** Mount (once) a styled stepper into `mountId` that mirrors its value into the
 *  hidden number `input` (the save/load data store). On later calls it just
 *  pushes the new value into the existing stepper. */
function mountSettingsStepper(
  mountId: string,
  input: HTMLInputElement | null,
  label: string,
  unit: string,
  opts: { value: number; min: number; max: number; step: number } & Partial<Parameters<typeof stepper>[0]>,
  onChange: (v: number) => void = (v) => { input!.value = String(v); void saveSettings(); },
): void {
  const mount = document.getElementById(mountId);
  if (!mount || !input) return;
  const existing = settingsSteppers[mountId];
  if (existing) { existing.setValue(opts.value); return; }
  const s = stepper({
    ...opts, label, unit,
    onChange,
  });
  mount.replaceChildren(s.el);
  settingsSteppers[mountId] = s;
}

export async function loadSettings(): Promise<void> {
  try {
    const data = await browser.storage.local.get(STORAGE.SETTINGS);
    const settings = data[STORAGE.SETTINGS] || { global: {}, domains: {} };

    const global = settings.global || {};
    // Arrows step 5 minutes, round the clock; any minute can be typed.
    const dayResetEl = document.getElementById('day-reset-minutes') as HTMLInputElement | null;
    const dayResetVal = dayResetMinutesOf(global);
    if (dayResetEl) dayResetEl.value = String(dayResetVal);
    mountSettingsStepper('day-reset-stepper', dayResetEl, 'Day resets at', '', {
      value: dayResetVal, min: 0, max: 1439, step: 5, quantum: 1, cycle: true,
      format: formatTimeOfDay, parse: parseTimeOfDay,
    }, stageDayReset);

    const inactivityEl = document.getElementById('inactivity-timeout') as HTMLInputElement | null;
    const chartScalingEl = document.getElementById('chart-scaling') as HTMLInputElement | null;
    const inactivityVal = global.inactivityTimeoutS ?? 30;
    const scalingVal = global.scalingPower ?? 1.0;
    if (inactivityEl) inactivityEl.value = String(inactivityVal);
    if (chartScalingEl) chartScalingEl.value = String(scalingVal);
    // Mount (or refresh) the styled steppers that mirror the hidden inputs, so
    // the global settings use the same control as the per-site Session rules.
    // 5s steps. The floor is 5, not 0:
    // isActive() tests `now - lastActivity < threshold`, so a 0 threshold is
    // false the moment activity is recorded — the tab reads as permanently
    // inactive and the clock never runs. There is no "instant" to express here
    // anyway; the setting is a grace period after the last input event, and a
    // zero-length grace period just means "inactive between keystrokes".
    mountSettingsStepper('inactivity-stepper', inactivityEl, 'Inactivity', 's',
      { value: inactivityVal, min: 5, max: 600, step: 5 });
    mountSettingsStepper('chart-scaling-stepper', chartScalingEl, 'Chart scale', '',
      { value: scalingVal, min: 0.3, max: 1.0, step: 0.05 });
    const countdownEl = document.getElementById('start-countdown') as HTMLInputElement | null;
    const countdownVal = global.startCountdownS ?? DEFAULT_START_COUNTDOWN_S;
    if (countdownEl) countdownEl.value = String(countdownVal);
    mountSettingsStepper('start-countdown-stepper', countdownEl, 'Start countdown', 's',
      { value: countdownVal, min: 0, max: 60, step: 1 });
    const nudgesEl = document.getElementById('nudges-per-session') as HTMLInputElement | null;
    const nudgesVal = global.nudgesPerSession ?? DEFAULT_NUDGES_PER_SESSION;
    if (nudgesEl) nudgesEl.value = String(nudgesVal);
    mountSettingsStepper('nudges-stepper', nudgesEl, 'Nudges per session', '',
      { value: nudgesVal, min: 0, max: 10, step: 1, zeroLabel: 'Off',
        hint: 'Nudges happen more often as the session gets closer to ending.' });
    const startQuestionEl = document.getElementById('start-question') as HTMLInputElement | null;
    if (startQuestionEl) {
      startQuestionEl.placeholder = DEFAULT_START_QUESTION;
      startQuestionEl.value = global.startQuestion ?? '';
      // Each keystroke: closing the popup doesn't fire a change event.
      startQuestionEl.oninput = () => void saveSettings();
    }

    // End-session shortcut: undefined = default Ctrl+E, null = disabled, string = custom
    const endSessionShortcutEl = document.getElementById('end-session-shortcut') as HTMLInputElement | null;
    if (endSessionShortcutEl) {
      const sc = global.endSessionShortcut;
      endSessionShortcutEl.value = sc === null ? SHORTCUT_DISABLED_LABEL : (sc || 'Ctrl+E');
      if (sc === null) endSessionShortcutEl.dataset.disabled = 'true';
      else delete endSessionShortcutEl.dataset.disabled;
      setupShortcutCapture(endSessionShortcutEl);
    }
    // Wire once. loadSettings runs on every open of the settings sheet, and an
    // unguarded addEventListener here stacked a fresh handler each time. It went
    // unnoticed because the handler is idempotent — N copies write the same two
    // values — but it is one edit away from mattering, and the rest of this
    // function (the steppers, the dropdown, setupShortcutCapture) is mount-once
    // for the same reason.
    const endSessionShortcutClearEl = document.getElementById('end-session-shortcut-clear');
    if (endSessionShortcutClearEl && endSessionShortcutClearEl.dataset.clearSetup !== 'true') {
      endSessionShortcutClearEl.dataset.clearSetup = 'true';
      endSessionShortcutClearEl.addEventListener('click', () => {
        // Re-query rather than closing over the element from the loadSettings
        // call that happened to wire this: the handler outlives that call, and a
        // captured node would go stale if the field were ever re-rendered.
        const field = document.getElementById('end-session-shortcut') as HTMLInputElement | null;
        if (!field) return;
        field.value = SHORTCUT_DISABLED_LABEL;
        field.dataset.disabled = 'true';
        void saveSettings();
      });
    }
    lastSettings = settings;
    // Per-site session limits moved to the in-panel "Session rules" card
    // (session-card.ts). The settings overlay is now global-only.

  } catch (error) {
    console.error('Error loading settings:', error);
  }
}

// The settings as last read or written, for a save that can't wait for a read.
let lastSettings: WebTimeSettings = { global: {}, domains: {} };
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE.SETTINGS]?.newValue) lastSettings = changes[STORAGE.SETTINGS].newValue;
});

// A day reset that moves today ends the day, so the arrows stepping past the
// current time must not each be saved: it waits for the last click.
const DAY_RESET_SETTLE_MS = 1000;
let stagedDayReset: { minutes: number; timer: ReturnType<typeof setTimeout> } | null = null;

function dayResetInput(): HTMLInputElement | null {
  return document.getElementById('day-reset-minutes') as HTMLInputElement | null;
}

function stageDayReset(minutes: number): void {
  if (stagedDayReset) clearTimeout(stagedDayReset.timer);
  stagedDayReset = null;
  const input = dayResetInput();
  if (!input) return;
  if (getLocalDateStr(minutes) === getLocalDateStr(dayResetMinutesOf(lastSettings.global))) {
    input.value = String(minutes);
    void saveSettings();
  } else {
    stagedDayReset = { minutes, timer: setTimeout(flushDayReset, DAY_RESET_SETTLE_MS) };
  }
}

/** Save a day reset that is still waiting. */
function flushDayReset(): void {
  if (!stagedDayReset) return;
  clearTimeout(stagedDayReset.timer);
  const input = dayResetInput();
  if (input) input.value = String(stagedDayReset.minutes);
  stagedDayReset = null;
  void saveSettings();
}

// Closing the popup ends this page, so nothing after an await would run.
window.addEventListener('pagehide', () => {
  if (!stagedDayReset) return;
  const input = dayResetInput();
  if (input) input.value = String(stagedDayReset.minutes);
  stagedDayReset = null;
  void writeSettings(lastSettings);
  browser.runtime.sendMessage({ type: MSG.SETTINGS_UPDATED });
});

let redrawTimer: ReturnType<typeof setTimeout> | undefined;
/** Redraw the chart once its scale settles: each redraw replays the bars growing in. */
function redrawSoon(): void {
  clearTimeout(redrawTimer);
  redrawTimer = setTimeout(() => {
    if (AppState.currentView === ViewState.GENERAL) renderGeneralView();
    else renderDetailView(AppState.selectedDomain);
  }, 300);
}

/** Save every global setting as the sheet shows it. Called on each change. */
export async function saveSettings(): Promise<void> {
  try {
    const data = await browser.storage.local.get(STORAGE.SETTINGS);
    await writeSettings(data[STORAGE.SETTINGS] || { global: {}, domains: {} });
    browser.runtime.sendMessage({ type: MSG.SETTINGS_UPDATED });
  } catch (error) {
    console.error('Error saving settings:', error);
  }
}

/** Put the sheet's values over `stored` and write it, with nothing awaited before the write. */
function writeSettings(stored: WebTimeSettings): Promise<void> {
  const settings: WebTimeSettings = { ...stored };

  const dayResetEl = document.getElementById('day-reset-minutes') as HTMLInputElement | null;
  const dayResetMinutes = Math.max(0, Math.min(1439, parseInt(dayResetEl?.value || '0', 10) || 0));
  const inactivityTimeoutEl = document.getElementById('inactivity-timeout') as HTMLInputElement | null;
  const chartScalingEl = document.getElementById('chart-scaling') as HTMLInputElement | null;
  const countdownEl = document.getElementById('start-countdown') as HTMLInputElement | null;
  const startQuestionEl = document.getElementById('start-question') as HTMLInputElement | null;
  const nudgesEl = document.getElementById('nudges-per-session') as HTMLInputElement | null;

  const scalingPower = parseFloat(chartScalingEl?.value || '1.0') || 1.0;

  const endSessionShortcutEl = document.getElementById('end-session-shortcut') as HTMLInputElement | null;
  let endSessionShortcut: string | null | undefined;
  if (endSessionShortcutEl?.dataset.disabled === 'true') {
    endSessionShortcut = null;
  } else if (endSessionShortcutEl?.value === CAPTURING_LABEL) {
    endSessionShortcut = stored.global?.endSessionShortcut; // still being pressed
  } else if (endSessionShortcutEl?.value) {
    endSessionShortcut = endSessionShortcutEl.value;
  } else {
    endSessionShortcut = undefined; // use default
  }

  const clampedScaling = Math.max(0.3, Math.min(1.0, scalingPower));
  settings.global = {
    dayResetTime: Math.floor(dayResetMinutes / 60),
    dayResetMinute: dayResetMinutes % 60,
    inactivityTimeoutS: parseInt(inactivityTimeoutEl?.value || '30') || 30,
    scalingPower: clampedScaling,
    endSessionShortcut,
    // 0 is a real choice (start at once), so it isn't replaced by the default.
    startCountdownS: Math.max(0, parseInt(countdownEl?.value ?? String(DEFAULT_START_COUNTDOWN_S), 10) || 0),
    startQuestion: startQuestionEl?.value.trim() ?? '',
    // 0 is a real choice (no nudges), so no `|| 1` here.
    nudgesPerSession: Math.max(0, Math.min(10, parseInt(nudgesEl?.value ?? '1', 10) || 0)),
  };
  // Apply the new scale to the live chart config so the currently open chart
  // reflects it — otherwise it only took effect on the NEXT popup open
  // (popup-init sets CONFIG.scalingPower on load), making the setting look
  // like it did nothing.
  if (CONFIG.scalingPower !== clampedScaling) {
    CONFIG.scalingPower = clampedScaling;
    redrawSoon();
  }
  // Per-site limits are persisted by the in-panel "Session rules" card
  // (session-card.ts) on each change, so saveSettings only writes globals
  // and preserves whatever domains map already exists.
  if (!settings.domains) settings.domains = {};

  lastSettings = settings;
  return browser.storage.local.set({ [STORAGE.SETTINGS]: settings });
}

export function renderGeneralView(): void {
  try {
    if (!AppState.allTimeHistory) return;

    const totalTimeData = processGeneralViewData(AppState.allTimeHistory);

    if (totalTimeData.dailyData.length === 0) {
      displayMessage('#general-page .page-content', 'No time data available.');
      return;
    }

    const chartConfig = buildGeneralViewChart(totalTimeData);
    const canvasElement = document.getElementById('total-time-chart') as HTMLCanvasElement | null;

    if (!canvasElement) {
      console.error('Canvas element not found!');
      return;
    }

    const ctx = canvasElement.getContext('2d');
    if (!ctx) return;

    const chart = new Chart(ctx, chartConfig) as ExtendedChart;
    chart.totalTimeData = totalTimeData;

    AppState.setChartInstance(chart);

    const todayIndex = totalTimeData.dailyData.length - 1;
    AppState.lockDay(todayIndex);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    highlightBar(chart as any, todayIndex);
    updateDailyBreakdown(totalTimeData, todayIndex);
    updatePieChart(totalTimeData, todayIndex);

    setupScrollHandling(canvasElement, totalTimeData);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createDeadZoneHitbox(canvasElement, chart as any);

    canvasElement.addEventListener('mouseleave', () => {
      // When locked, do nothing on mouse leave
    });

  } catch (error) {
    console.error('Error creating general view chart:', error);
    displayMessage('#general-page .page-content',
      `Error creating chart: ${(error as Error).message}`, 'error');
  }
}

/** The locked bar's date, or null when the panel should show today.
 *
 *  Today locked is the same as nothing locked: the live cards are what today
 *  wants, so there is no past-day panel to enter. Out-of-range indices (the
 *  general view has a different day count) fall back to today rather than
 *  rendering someone else's day. */
function lockedDetailDate(domain: string): string | null {
  const idx = AppState.lockedDayIndex;
  if (idx === null || !AppState.allTimeHistory) return null;
  const days = processDetailViewData(AppState.allTimeHistory, domain).dailyData;
  const day = days[idx];
  if (!day) return null;
  return day.date === getLocalDateStr(AppState.dayResetMinutes) ? null : day.date;
}

/** The live detail chart. AppState.chartInstance is the general view's; keeping
 *  this one separate stops a highlight meant for one landing on the other. */
let detailChart: ExtendedChart | null = null;
/** The site `detailChart` was built for. */
let detailChartDomain: string | null = null;

/**
 * Show the site view for `domain`, building its chart only if it shows another
 * site. Coming back to the same site keeps the chart, as the general view does:
 * rebuilding replayed the grow-in animation on every switch.
 */
export function showDetailFor(domain: string | null): void {
  if (domain && detailChart && detailChartDomain === domain) {
    selectDetailDay(AppState.lockedDayIndex);
  } else {
    renderDetailView(domain);
  }
  showDetailView();
}

/** Select a day in the detail view: move the lock, repaint the chart highlight,
 *  and swap the panel. `null` means today (the last bar).
 *
 *  Every selection goes through here — the bar click, the back button — so the
 *  lock, the highlight and the panel can't drift apart. This view has had two
 *  bugs from exactly that shape: two callers each doing half the update. */
export function selectDetailDay(dayIndex: number | null): void {
  const domain = AppState.selectedDomain;
  if (!domain || !AppState.allTimeHistory) return;
  const days = processDetailViewData(AppState.allTimeHistory, domain).dailyData;
  if (days.length === 0) return;

  AppState.lockDay(dayIndex ?? days.length - 1);
  // AppState.chartInstance holds the GENERAL chart, so the detail chart is kept
  // here instead — highlighting through AppState would paint the wrong canvas.
  if (detailChart) highlightBar(detailChart as any, AppState.lockedDayIndex!);
  updateDetailPanel(domain);
}

/** Swap the detail right panel between today's live cards and a past day's
 *  finished ones, per the lock. This is the ONLY thing a bar click needs to
 *  redo — the chart itself is unchanged, and rebuilding it would replay the
 *  grow-from-zero animation on every click (the general view has always
 *  updated just its panel for the same reason). */
export function updateDetailPanel(domain: string): void {
  // A locked bar means the panel shows that day instead of today. The lock is
  // shared with the general view, so entering detail with a day already locked
  // lands on that day.
  const selectedDate = lockedDetailDate(domain);
  updateDetailHeader(domain, selectedDate);

  const settingsHost = document.getElementById('session-settings-card');
  const sessionHost = document.getElementById('session-card');
  const pastHost = document.getElementById('past-day-cards');

  if (selectedDate) {
    // A past day is finished: no live session card, and no session-rules card —
    // stored rules are today's, and asserting they were the rules then is a
    // claim the data can't support. The per-session figures already say it.
    settingsHost?.replaceChildren();
    sessionHost?.replaceChildren();
    if (pastHost) {
      pastHost.replaceChildren(
        ...renderPastDayCards(sessionsFor(AppState.sessionHistory, selectedDate, domain))
      );
    }
  } else {
    pastHost?.replaceChildren();
    // Render the per-site limits card + the live session card in the detail
    // right panel (fire-and-forget; both read their own state from storage).
    renderSessionSettingsCard(domain, AppState.dayResetMinutes).catch(err =>
      console.error('Error rendering session settings card:', err));
    renderSessionCard(domain, AppState.dayResetMinutes).catch(err =>
      console.error('Error rendering session card:', err));
  }
}

export function renderDetailView(domain: string | null): void {
  if (!domain) {
    detailChart?.destroy();
    detailChart = null;
    detailChartDomain = null;
    displayMessage('#detail-page .left-panel',
      "No site to show here. Open a website (any http or https page), then reopen this popup to see its stats.");
    // Also clear the right-panel cards so nothing bogus lingers beside the message.
    updateDetailUsageCard();
    renderSessionSettingsCard(null, AppState.dayResetMinutes).catch(() => {});
    renderSessionCard(null, AppState.dayResetMinutes).catch(() => {});
    return;
  }

  // Default the selection to today (the last bar) before anything reads the
  // lock, so the panel and the highlight can't disagree on first paint.
  if (AppState.lockedDayIndex === null && AppState.allTimeHistory) {
    const days = processDetailViewData(AppState.allTimeHistory, domain).dailyData;
    if (days.length > 0) AppState.lockDay(days.length - 1);
  }

  updateDetailPanel(domain);

  const leftPanel = document.querySelector('#detail-page .left-panel');
  if (leftPanel) {
    const canvas = document.createElement('canvas');
    canvas.id = 'time-chart';
    leftPanel.replaceChildren(canvas);
  }

  if (!AppState.allTimeHistory) return;

  const processedData = processDetailViewData(AppState.allTimeHistory, domain);
  const chartConfig = buildDetailViewChart(processedData);

  const canvasElement = document.getElementById('time-chart') as HTMLCanvasElement | null;
  if (!canvasElement) return;

  const ctx = canvasElement.getContext('2d');
  if (!ctx) return;

  detailChart?.destroy();
  const chart = new Chart(ctx, chartConfig);
  detailChart = chart as unknown as ExtendedChart;
  detailChartDomain = domain;

  // A day is always selected (defaulted to today above), and a fresh Chart
  // starts with no highlight — so paint it after building.
  if (AppState.lockedDayIndex !== null) {
    highlightBar(chart as any, AppState.lockedDayIndex);
  }

  if (processedData.dailyData.length > CONFIG.daysToDisplay) {
    setupDetailViewScrolling(canvasElement, chart, processedData);
  }
}

export function updateDetailHeader(_domain: string, selectedDate?: string | null): void {
  if (!AppState.allTimeHistory) return;
  // The detail view's site name + the selected day's numbers live in the merged
  // topbar; refresh those instead of the old per-page .header-text/.time-summary.
  if (AppState.currentView === ViewState.DETAIL) {
    updateTopbar();
    const day = selectedDate || getLocalDateStr(AppState.dayResetMinutes);
    updateDetailUsageCard(selectedDate || undefined);
    // setTopbarDate labels today as "<date> · Today" and a past day as its date.
    setTopbarDate(day);
  }
}

/** The shared "No data for this day" empty-state element. */
function noDataMessage(): HTMLElement {
  const div = document.createElement('div');
  div.style.cssText = 'color: var(--text-dim); font-style: italic;';
  div.textContent = 'No data for this day';
  return div;
}

export function displayMessage(selector: string, message: string, type: string = ''): void {
  const element = document.querySelector(selector);
  if (!element) return;

  const cssClass = type ? `message ${type}` : 'message';
  const p = document.createElement('p');
  p.className = cssClass;
  p.textContent = message; // text node — can't inject markup
  element.replaceChildren(p);
}

export function updatePieChart(totalTimeData: GeneralViewData, dataIndex: number): void {
  const dayData = totalTimeData.dailyData[dataIndex];
  const pieCanvas = document.getElementById('breakdown-pie-chart') as HTMLCanvasElement | null;

  if (!pieCanvas || !AppState.allTimeHistory) return;

  const dateString = dayData.date;
  const rawDayData = AppState.allTimeHistory[dateString];

  if (!rawDayData) {
    if (AppState.pieChartInstance) {
      AppState.pieChartInstance.destroy();
      AppState.pieChartInstance = null;
    }
    return;
  }

  const domainData = calculateDomainBreakdown(rawDayData);

  if (AppState.pieChartInstance) {
    const pieConfig = buildPieChart(domainData);
    AppState.pieChartInstance.data = pieConfig.data!;
    AppState.pieChartInstance.options = pieConfig.options!;
    AppState.pieChartInstance.update('none');
  } else {
    const ctx = pieCanvas.getContext('2d');
    if (!ctx) return;

    const pieConfig = buildPieChart(domainData);
    AppState.pieChartInstance = new Chart(ctx, pieConfig);
  }
}

export function updateDailyBreakdown(totalTimeData: GeneralViewData, dataIndex: number): void {
  const dayData = totalTimeData.dailyData[dataIndex];
  const breakdownTitle = document.querySelector('.breakdown-title');
  const breakdownBars = document.querySelector('.breakdown-bars');

  if (!breakdownTitle || !breakdownBars || !AppState.allTimeHistory) return;

  (breakdownTitle as HTMLElement).style.display = 'none';

  const dateString = dayData.date;
  const rawDayData = AppState.allTimeHistory[dateString];

  if (!rawDayData) {
    breakdownBars.replaceChildren(noDataMessage());
    return;
  }

  const domainData = calculateDomainBreakdown(rawDayData);
  renderBreakdownBars(breakdownBars as HTMLElement, domainData);

  updateGeneralViewHeader(dateString);
  updateGeneralUsageHead(dateString);   // delta + total track the selected day
}

export function updateGeneralViewHeader(dateString: string): void {
  setTopbarDate(dateString);
}

/** Shared topbar date label for both views: "<date> · Today" when it's today,
 *  otherwise just the date. (Date first, "Today" suffix — same in both views.) */
function setTopbarDate(dateString: string): void {
  const dateLabel = document.getElementById('topbar-date-label');
  if (!dateLabel) return;
  const today = getLocalDateStr(AppState.dayResetMinutes);
  const formattedDate = formatDateWithDayOfWeek(dateString);
  dateLabel.textContent = dateString === today ? `${formattedDate} · Today` : formattedDate;
}

export function calculateDomainBreakdown(rawDayData: Record<string, number>): DomainPieData[] {
  const domainData: DomainPieData[] = [];
  let totalSeconds = 0;

  Object.keys(rawDayData).forEach(domain => {
    totalSeconds += rawDayData[domain] || 0;
  });

  Object.keys(rawDayData).forEach(domain => {
    const seconds = rawDayData[domain] || 0;

    if (seconds > 0) {
      domainData.push({
        domain,
        seconds,
        percentage: Math.round((seconds / totalSeconds) * 100),
        color: ''
      });
    }
  });

  const sorted = domainData.sort((a, b) => b.seconds - a.seconds);

  sorted.forEach((item, index) => {
    if (index < CONFIG.topDomainsLimit) {
      item.color = COLORS.domains[index % COLORS.domains.length];
    } else {
      item.color = COLORS.others;
    }
  });

  return sorted;
}

export function renderBreakdownBars(container: HTMLElement, domainData: DomainPieData[]): void {
  if (domainData.length === 0) {
    container.replaceChildren(noDataMessage());
    return;
  }

  const maxSeconds = domainData[0].seconds;

  // Built with the DOM API (not innerHTML): domain names are untrusted, and
  // textContent makes markup injection impossible without manual escaping.
  const rows = domainData.map(item => {
    const widthPercent = Math.max((item.seconds / maxSeconds) * 100, 2);

    const bar = document.createElement('div');
    bar.className = 'breakdown-bar';
    bar.dataset.domain = item.domain;

    const color = document.createElement('div');
    color.className = 'breakdown-color';
    color.style.background = item.color;
    // Monogram: the domain's first alphanumeric char (per the design's tiles).
    const initial = (item.domain.match(/[a-z0-9]/i)?.[0] || '?').toUpperCase();
    color.textContent = item.domain === 'Others' ? '⋯' : initial;

    const label = document.createElement('div');
    label.className = 'breakdown-label';
    label.title = item.domain;
    label.textContent = item.domain;

    const fill = document.createElement('div');
    fill.className = 'breakdown-fill';
    const fillInner = document.createElement('div');
    fillInner.className = 'breakdown-fill-inner';
    fillInner.style.background = item.color;
    fillInner.style.width = `${widthPercent}%`;
    fill.appendChild(fillInner);

    const time = document.createElement('div');
    time.className = 'breakdown-time';
    // Every row here has real usage (calculateDomainBreakdown drops zeros), so a
    // sub-minute site reads "<1m" rather than a confusing "0m" that still shows up.
    const durationLabel = item.seconds < 60 ? '<1m' : formatDuration(item.seconds);
    time.textContent = `${durationLabel} (${item.percentage}%)`;

    bar.append(color, label, fill, time);
    return bar;
  });
  container.replaceChildren(...rows);

  container.onclick = (e: MouseEvent) => {
    const bar = (e.target as HTMLElement).closest('.breakdown-bar') as HTMLElement | null;
    if (bar) {
      const domain = bar.dataset.domain;
      if (domain) {
        AppState.setSelectedDomain(domain);
        showDetailFor(domain);
      }
    }
  };
}

export function setupScrollHandling(canvasElement: HTMLCanvasElement, totalTimeData: GeneralViewData): void {
  const totalDays = totalTimeData.dailyData.length;
  const windowSize = CONFIG.daysToDisplay;

  if (totalDays <= windowSize) {
    return;
  }

  canvasElement.addEventListener('wheel', (event: WheelEvent) => {
    event.preventDefault();

    const scrollDelta = Math.sign(event.deltaY) * -3;
    const newPosition = AppState.updateScrollPosition(scrollDelta);
    updateChartViewport(totalDays, windowSize, newPosition);
  });

  canvasElement.addEventListener('keydown', (event: KeyboardEvent) => {
    let scrollDelta = 0;

    switch (event.key) {
      case 'ArrowLeft':
        scrollDelta = 5;
        break;
      case 'ArrowRight':
        scrollDelta = -5;
        break;
      default:
        return;
    }

    event.preventDefault();
    const newPosition = AppState.updateScrollPosition(scrollDelta);
    updateChartViewport(totalDays, windowSize, newPosition);
  });

  canvasElement.tabIndex = 0;
}

export function updateChartViewport(totalDays: number, windowSize: number, scrollPosition: number): void {
  const chart = AppState.chartInstance as ExtendedChart | null;
  if (!chart) return;

  const maxIndex = totalDays - 1 - scrollPosition;
  const minIndex = Math.max(0, maxIndex - windowSize + 1);

  if (chart.options?.scales?.x) {
    (chart.options.scales.x as Record<string, unknown>).min = minIndex;
    (chart.options.scales.x as Record<string, unknown>).max = maxIndex;
  }

  chart.update('none');

  if (AppState.isLocked() && AppState.lockedDayIndex !== null &&
      AppState.lockedDayIndex >= minIndex && AppState.lockedDayIndex <= maxIndex) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    highlightBar(chart as any, AppState.lockedDayIndex);
  }

  const visibleIndex = AppState.isLocked() && AppState.lockedDayIndex !== null
    ? AppState.lockedDayIndex
    : maxIndex;

  if (chart.totalTimeData) {
    updateDailyBreakdown(chart.totalTimeData, visibleIndex);
    updatePieChart(chart.totalTimeData, visibleIndex);
  }
}

export function createDeadZoneHitbox(canvasElement: HTMLCanvasElement, chart: ExtendedChart): void {
  const hitbox = document.createElement('div');
  hitbox.style.position = 'absolute';
  hitbox.style.pointerEvents = 'auto';
  hitbox.style.backgroundColor = 'transparent';
  hitbox.style.zIndex = '10';

  const updateHitboxPosition = (): void => {
    const chartArea = (chart as unknown as { chartArea: { left: number; right: number; bottom: number } }).chartArea;
    const rect = canvasElement.getBoundingClientRect();

    hitbox.style.left = `${chartArea.left}px`;
    hitbox.style.top = `${chartArea.bottom}px`;
    hitbox.style.width = `${chartArea.right - chartArea.left}px`;
    hitbox.style.height = `${rect.height - chartArea.bottom}px`;
  };

  hitbox.addEventListener('mouseenter', () => {
    // When locked, do nothing
  });

  updateHitboxPosition();

  const container = canvasElement.parentElement;
  if (container) {
    container.style.position = 'relative';
    container.appendChild(hitbox);
  }

  chart._deadZoneHitbox = hitbox;
}

export function setupDetailViewScrolling(
  canvasElement: HTMLCanvasElement,
  chart: ExtendedChart,
  processedData: DetailViewData
): void {
  const totalDays = processedData.dailyData.length;
  const windowSize = CONFIG.daysToDisplay;

  let detailScrollPosition = 0;

  canvasElement.addEventListener('wheel', (event: WheelEvent) => {
    event.preventDefault();

    const scrollDelta = Math.sign(event.deltaY) * -3;
    const maxScroll = Math.max(0, totalDays - windowSize);
    detailScrollPosition = Math.max(0, Math.min(maxScroll, detailScrollPosition + scrollDelta));

    const maxIndex = totalDays - 1 - detailScrollPosition;
    const minIndex = Math.max(0, maxIndex - windowSize + 1);

    if (chart.options?.scales?.x) {
      (chart.options.scales.x as Record<string, unknown>).min = minIndex;
      (chart.options.scales.x as Record<string, unknown>).max = maxIndex;
    }
    chart.update('none');
  });

  canvasElement.addEventListener('keydown', (event: KeyboardEvent) => {
    let scrollDelta = 0;

    switch (event.key) {
      case 'ArrowLeft':
        scrollDelta = 5;
        break;
      case 'ArrowRight':
        scrollDelta = -5;
        break;
      default:
        return;
    }

    event.preventDefault();
    const maxScroll = Math.max(0, totalDays - windowSize);
    detailScrollPosition = Math.max(0, Math.min(maxScroll, detailScrollPosition + scrollDelta));

    const maxIndex = totalDays - 1 - detailScrollPosition;
    const minIndex = Math.max(0, maxIndex - windowSize + 1);

    if (chart.options?.scales?.x) {
      (chart.options.scales.x as Record<string, unknown>).min = minIndex;
      (chart.options.scales.x as Record<string, unknown>).max = maxIndex;
    }
    chart.update('none');
  });

  canvasElement.tabIndex = 0;
}

export const UIManager = {
  showGeneralView,
  showDetailView,
  showDetailFor,
  openSettings,
  closeSettings,
  toggleSettings,
  loadSettings,
  saveSettings,
  renderGeneralView,
  renderDetailView,
  updateDetailPanel,
  selectDetailDay,
  updateDetailHeader,
  displayMessage,
  updatePieChart,
  updateDailyBreakdown,
  updateGeneralViewHeader,
  calculateDomainBreakdown,
  renderBreakdownBars,
  setupScrollHandling,
  updateChartViewport,
  createDeadZoneHitbox,
  setupDetailViewScrolling
};

export default UIManager;
