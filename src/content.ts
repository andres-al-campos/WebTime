import { createScreen, dialogsToClose } from './shared/screen-holds.js';
import { Constants } from './shared/constants.js';
import { BLUE, DARK_BLUE } from './shared/colors';
import { MSG, STORAGE } from './shared/protocol.js';
import { dayResetMinutesOf, extractDomain, formatClock, formatTimeCompact, getLocalDateStr, log } from './shared/utils.js';
import { windDownProgress } from './shared/session-model.js';
import { MIN_START, MAX_SESSIONS_PER_DAY, canStart, nextShare, sessionsView, spend, deposit, budgetRules, readBudget, heldAt, sessionsChangeLine, bankedAndToday } from './shared/session-budget.js';
import { cooldownLeft, cooldownSeconds, DEFAULT_COOLDOWN_MIN } from './shared/session-cooldowns.js';
import type { ExtensionMessage, SessionStartStats, ShowGateMessage } from './types.js';

declare const browser: typeof chrome;

let timerText: HTMLDivElement | null = null;
let timerElement: HTMLElement | null = null;
// The session timer is the resting/home state on any site with an active
// session limit. Clicking the timer "peeks" at the daily total for a few
// seconds, then it snaps back to the session view; clicking again during the
// peek snaps back at once. peekingDaily is per-tab and
// momentary (never persisted or synced); updateTimerText() still falls back to
// daily on its own when no session exists for the current site.
const DAILY_PEEK_MS = 5000;
let peekingDaily = false;
let peekRevertTimer: ReturnType<typeof setTimeout> | null = null;
let lastDailyTime = 0;
let lastSessionTime: number | undefined;
let lastSessionLimitSeconds: number | undefined;

let lastSessionNum: number | undefined;
// Set while a nudge animates. The timer's text is rewritten every second by
// startLocalTick, and at 7x scale each rewrite re-rasterizes the enlarged text
// mid-transform — a visible stutter, landing on whichever second boundary falls
// during the animation. A 1000ms animation is guaranteed to cross one.
//
// Suspending the write costs at most one second of staleness on a number that
// is already being held still for the user to read.
let nudgeAnimating = false;

let blurOverlay: HTMLElement | null = null;
let averagePopupDialog: HTMLDivElement | null = null;
let averagePopupPausedMedia: HTMLMediaElement[] = [];
let gateDialog: HTMLDivElement | null = null;
let endSessionDialog: HTMLDivElement | null = null;
let windDownOverlay: HTMLDivElement | null = null;
let endSessionShortcut: string = 'Ctrl+E'; // default; overridden by settings

// --- Display state ---------------------------------------------------------
//
// The timer renders what the background last sent, and nothing else.
//
// It used to keep a local clock and extrapolate between updates, because the
// MV3 service worker died every ~30s and updates stopped arriving. That local
// clock and the background's clock then disagreed at the edges, which is what
// produced every display bug in this port: the number drifting above the truth,
// snapping back down, hiding on a schedule unrelated to any user setting.
//
// The keep-alive document (src/offscreen.ts) keeps the worker resident, so
// updates arrive every second and there is nothing left to paper over. One
// clock, in the background, which is also the only place that can see tab
// focus, idle state and the gate.
//
// If the worker does die anyway, the displayed number freezes at its last value
// until the worker returns — at which point the background credits the elapsed
// gap (see restore() in shared/time-clock.ts) and the timer corrects itself. A
// frozen number is visible and self-correcting; that was the deliberate choice
// over hiding the timer, which cost a disappearing UI for the same outcome.
let receivedAt = 0;

// CSS reset applied to all popup/dialog root elements to prevent site styles from bleeding in
const CSS_RESET = `
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
  font-size: 14px !important;
  font-weight: 400 !important;
  font-style: normal !important;
  line-height: 1.4 !important;
  letter-spacing: normal !important;
  text-transform: none !important;
  text-decoration: none !important;
  text-align: left !important;
  color: #eee !important;
  direction: ltr !important;
  -webkit-font-smoothing: antialiased !important;
  box-sizing: border-box !important;
`;

// Every button on the on-page dialogs is one height, with text a step up from
// the 13px it started at, which read small inside the cooldown button.
const DIALOG_BUTTON_STYLE = 'height: 36px; padding: 0; box-sizing: border-box; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; line-height: 36px; font-variant-numeric: tabular-nums;';
const DIALOG_BUTTON_WIDTH = '112px';
// The end confirm's gaps, measured from the dots' box (the pill, or the same
// box left transparent for the row) so both kinds are one height: the title,
// the dots and the count are equally spaced, the two text lines sit closer.
const END_GAP_PX = 16;
const END_LINE_GAP_PX = 10;

/**
 * Build an element via the DOM API instead of innerHTML. `style` is a static
 * style string (assigned through cssText, which is not an injection vector);
 * `text` is set as a text node, so any dynamic value is inert markup-wise.
 * Used for the overlay dialogs to keep them free of innerHTML.
 */
function makeEl(
  tag: string,
  opts: { className?: string; style?: string; text?: string; children?: HTMLElement[] } = {}
): HTMLElement {
  const el = document.createElement(tag);
  if (opts.className) el.className = opts.className;
  if (opts.style) el.style.cssText = opts.style;
  if (opts.text !== undefined) el.textContent = opts.text;
  if (opts.children) el.append(...opts.children);
  return el;
}

declare const cloneInto: (<T>(obj: T, target: Window) => T) | undefined;

/**
 * `el.animate` for a content script. Every animation goes through here; the
 * firefox-xrays test fails on a direct call.
 */
function animateEl(el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  const frames = typeof cloneInto === 'function' ? cloneInto(keyframes, window) : keyframes;
  try {
    return el.animate(frames, options);
  } catch {
    return null;
  }
}

// Every blur goes through here: showBlurOverlay, hideBlurOverlay and
// blockKeyboard are its effects and nothing else calls them.
const screen = createScreen({
  show: () => {
    const overlay = showBlurOverlay();
    overlay.style.pointerEvents = 'all';
    overlay.style.opacity = '1';
  },
  hide: hideBlurOverlay,
  blockKeys: blockKeyboard,
});

/** Closes the end-session confirm while one is open. */
let closeEndSession: ((resume: boolean) => void) | null = null;

// Scroll blocking is handled by the blur overlay's wheel/touchmove event handlers
// when pointer-events is set to 'all'. No need to touch document.body.style.overflow,
// which can interfere with site layout and cause scroll/loading bugs.

/** Block keyboard events from reaching the page (e.g. space/k to play/pause on YT) */
function blockKeyboardHandler(e: KeyboardEvent): void {
  if (e.key === 'Tab') { if (e.type === 'keydown') cycleDialogFocus(e); return; }
  e.stopPropagation();
  // The page never sees a key while a dialog is up, but the dialog's own focused
  // button still answers Enter and Space, as any button does.
  if (focusInDialog() && (e.key === 'Enter' || e.key === ' ')) return;
  e.preventDefault();
}

// The on-page dialogs are modal: the page behind can't be used until they close.
// So, like the platform's own modal dialog, one takes focus when it opens, Tab
// cycles its buttons rather than wandering into the page hidden behind the blur,
// and focus goes back where it was when the dialog closes.
let focusBeforeDialog: HTMLElement | null = null;
let dialogIds = 0;

function dialogButtons(): HTMLButtonElement[] {
  return [...(dialogRoot?.querySelectorAll('button') ?? [])]
    .filter(b => !b.disabled && b.getClientRects().length > 0);
}

function focusInDialog(): boolean {
  const active = document.activeElement;
  return !!active && !!blurOverlay?.contains(active);
}

function cycleDialogFocus(e: KeyboardEvent): void {
  const buttons = dialogButtons();
  if (!buttons.length) return;
  e.preventDefault();
  e.stopPropagation();
  const at = buttons.indexOf(dialogRoot?.activeElement as HTMLButtonElement);
  const next = e.shiftKey ? (at <= 0 ? buttons.length - 1 : at - 1) : (at + 1) % buttons.length;
  blurOverlay?.classList.add('web-time-kbd');
  buttons[next].focus();
}

/** Name `el` as a modal dialog by its `title`, and put focus on its last
 *  button: the one Enter already meant before focus moved in. */
function openDialog(el: HTMLElement, title: HTMLElement): void {
  if (!title.id) title.id = `web-time-dialog-title-${++dialogIds}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', title.id);
  const own = [...el.querySelectorAll('button')].filter(b => !b.disabled && b.getClientRects().length > 0);
  blurOverlay?.classList.remove('web-time-kbd');
  own[own.length - 1]?.focus({ preventScroll: true });
}

let keyboardBlocked = false;

function blockKeyboard(block: boolean): void {
  if (block && !keyboardBlocked) {
    if (!focusInDialog()) focusBeforeDialog = document.activeElement as HTMLElement | null;
    // Capture phase so we intercept before the page's handlers
    document.addEventListener('keydown', blockKeyboardHandler, true);
    document.addEventListener('keyup', blockKeyboardHandler, true);
    document.addEventListener('keypress', blockKeyboardHandler, true);
    keyboardBlocked = true;
  } else if (!block && keyboardBlocked) {
    document.removeEventListener('keydown', blockKeyboardHandler, true);
    document.removeEventListener('keyup', blockKeyboardHandler, true);
    document.removeEventListener('keypress', blockKeyboardHandler, true);
    keyboardBlocked = false;
    if (focusInDialog()) focusBeforeDialog?.focus({ preventScroll: true });
    focusBeforeDialog = null;
  }
}

/** Pause every playing <video>/<audio> and return the ones that were paused,
 *  so callers that want to resume on close can. */
function pauseAllMedia(): HTMLMediaElement[] {
  const paused: HTMLMediaElement[] = [];
  document.querySelectorAll('video, audio').forEach(el => {
    const media = el as HTMLMediaElement;
    if (!media.paused) {
      media.pause();
      paused.push(media);
    }
  });
  return paused;
}

/** Play again what WebTime paused, but only in the tab the user is looking at.
 *  The background sends some messages (a session starting closes the gate) to
 *  every tab of a site, and a tab in the background that starts playing is
 *  sound from somewhere the user isn't. Hidden tabs drop what they paused. */
function resumeMedia(media: Iterable<HTMLMediaElement>): void {
  if (document.visibilityState !== 'visible') return;
  for (const m of media) m.play().catch(() => {});
}

function createTimerElement(): void {
  // Its text sits in a shadow root, out of a site's CSS, as the dialogs do.
  const timer = document.createElement('web-time-timer');
  timer.className = "web-time-timer";

  timerText = document.createElement("div");
  timerText.textContent = "00:00:00";
  timerText.style.cssText = "color: #f7f7f7 !important; transition: opacity 0.12s ease !important;";

  timer.attachShadow({ mode: 'open' }).appendChild(timerText);

  // Click to peek at the daily total; it reverts to the session view after a
  // few seconds, or on the next click. Only meaningful where a session exists (otherwise daily is
  // already what's shown).
  timer.addEventListener('click', peekDaily);
  timer.style.cursor = 'pointer';

  // The blur overlay lives in the browser top layer, which paints above all
  // normal DOM — so a body-child timer would sit UNDER the blur and get blurred
  // too. Make the timer a top-layer popover as well; showBlurOverlay re-asserts
  // it afterward so it always paints above the blur (top-layer order is by
  // show-time, not z-index).
  timer.setAttribute('popover', 'manual');
  document.body.appendChild(timer);
  try { timer.showPopover(); } catch { /* unsupported: stays a normal fixed element */ }
  timerElement = timer;

  log("Timer element created and added to page.");
}

/**
 * Show or hide the timer by sliding it off the top edge.
 *
 * Called on every render, so it must be cheap and idempotent — classList
 * toggle with a matching value is a no-op and won't restart the transition.
 */
function setTimerVisible(visible: boolean): void {
  if (!timerElement) return;
  timerElement.classList.toggle('web-time-timer-hidden', !visible);
}

/**
 * Local render tick.
 *
 * The timer text is driven by TIME_UPDATE, so this no longer advances it — it
 * re-renders the same value, which is a no-op once the text matches.
 */
function startLocalTick(): void {
  setInterval(updateTimerText, 1000);
}

/** Adaptive time format: MM:SS when < 1h, H:MM:SS when >= 1h */
function formatTimeAdaptive(timeInSeconds: number): string {
  timeInSeconds = Math.max(0, Math.floor(timeInSeconds));
  const hours = Math.floor(timeInSeconds / 3600);
  const minutes = Math.floor((timeInSeconds % 3600) / 60);
  const seconds = timeInSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Whether the current site has an active session to display. */
function hasSession(): boolean {
  return lastSessionTime !== undefined && !!lastSessionLimitSeconds && lastSessionLimitSeconds > 0;
}

/** How long a session started at the gate right now would run; null if none can start. */
function offeredSeconds(state: ShowGateMessage): number | null {
  const share = nextShare(state.budget, state.rules, state.budget.day);
  return share > 0 ? Math.round(state.sessionLengthSeconds * share) : null;
}

/**
 * The seconds the session view counts: what's left of the running session or,
 * at the gate, the length the next one would have. Null shows the daily total.
 * The last update's session numbers are stale behind the gate, so it decides first.
 */
function sessionViewSeconds(): number | null {
  if (gateState) return offeredSeconds(gateState);
  return hasSession() ? Math.max(0, lastSessionLimitSeconds! - lastSessionTime!) : null;
}

// 'session' = countdown view, 'daily' = total view. Tracked so we can fade only
// when the VIEW flips (peek in / revert out), not on every per-second tick.
let lastTimerMode: 'session' | 'daily' | null = null;

function updateTimerText(): void {
  if (!timerText) return;

  // Orphaned by an extension reload: this script's bridge is dead, so no update
  // can ever arrive and the number would freeze permanently with nothing to
  // correct it. That's the one case that still hides — unlike a dead worker,
  // which comes back and fixes the display itself.
  if (orphaned) {
    setTimerVisible(false);
    return;
  }

  const sessionSeconds = sessionViewSeconds();

  // Nothing received yet: no number to show.
  if (receivedAt === 0 && sessionSeconds === null) {
    setTimerVisible(false);
    return;
  }

  setTimerVisible(true);

  let text: string;
  let mode: 'session' | 'daily';
  // Session is the default view; daily only while peeking, or when there is no
  // session to show for this site at all.
  if (sessionSeconds !== null && !peekingDaily) {
    text = `⏱ ${formatTimeAdaptive(sessionSeconds)}`;
    mode = 'session';
  } else {
    text = formatTimeAdaptive(lastDailyTime);
    mode = 'daily';
  }

  if (timerText.textContent === text) return;
  // Mid-nudge: the element is scaled up and transforming. Writing text now
  // forces a re-raster of the enlarged glyphs and stutters the animation. The
  // next tick after the nudge picks the value back up.
  if (nudgeAnimating) return;

  // Same view, just the seconds advancing — swap instantly so the clock doesn't
  // flicker every tick. Only a view flip (session ⇄ daily) gets the fade.
  if (mode === lastTimerMode || lastTimerMode === null) {
    lastTimerMode = mode;
    timerText.textContent = text;
    return;
  }

  lastTimerMode = mode;
  const node = timerText;
  node.style.opacity = '0';
  setTimeout(() => {
    node.textContent = text;
    node.style.opacity = '1';
  }, 120);
}

/**
 * A click toggles: show the daily total for a moment, or, while it shows,
 * go back to the session view at once. No-op where there's no session (daily
 * is already shown).
 */
function peekDaily(): void {
  if (sessionViewSeconds() === null) return;
  if (peekRevertTimer) clearTimeout(peekRevertTimer);
  peekRevertTimer = null;
  peekingDaily = !peekingDaily;
  if (peekingDaily) {
    peekRevertTimer = setTimeout(() => {
      peekingDaily = false;
      peekRevertTimer = null;
      updateTimerText();
    }, DAILY_PEEK_MS);
  }
  updateTimerText();
}

// The dialogs live in the overlay's shadow root, where a site's CSS can't
// reach: patching what inline styles miss (pseudo-elements, !important rules)
// left padding and margins to leak, and one site drew an arrow under Start
// Session. Its stylesheet holds what inline styles can't say: the focus ring,
// and buttons taking the dialog's font, which they don't inherit by default.
let dialogRoot: ShadowRoot | null = null;
const DIALOG_ROOT_CSS = `
  button { font-family: inherit; }
  button:focus { outline: none; }
  :host(.web-time-kbd) button:focus { outline: auto; outline-offset: 2px; }
`;

function createBlurOverlay(): void {
  // A tag of our own, so a site's rules for div don't match the host either.
  const overlay = document.createElement('web-time-overlay');
  overlay.className = 'web-time-blur-overlay';
  dialogRoot = overlay.attachShadow({ mode: 'open' });
  const sheet = document.createElement('style');
  sheet.textContent = DIALOG_ROOT_CSS;
  dialogRoot.appendChild(sheet);
  // Promote into the browser TOP LAYER via the Popover API. z-index only orders
  // within a stacking context, so a site's high-z-index media layer (e.g. X's
  // inline video/GIF player) can out-paint a fixed overlay no matter how big its
  // z-index. A top-layer popover renders above ALL normal DOM, so the blur
  // actually covers those players. The UA popover styles also force a centered
  // auto-margin box, so we override inset/margin/max-* to stay full-bleed.
  overlay.setAttribute('popover', 'manual');
  overlay.style.cssText = `
    position: fixed;
    inset: 0;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    margin: 0;
    padding: 0;
    border: none;
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    background: transparent;
    z-index: 999999;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.3s ease;
    overflow: hidden;
    visibility: hidden;
  `;

  overlay.addEventListener('wheel', (e) => { e.preventDefault(); }, { passive: false });
  overlay.addEventListener('touchmove', (e) => { e.preventDefault(); }, { passive: false });

  document.body.appendChild(overlay);
  blurOverlay = overlay;
}

// Pending "flip to hidden after the fade-out" handler, so a re-show mid-fade can
// cancel it and the overlay never gets stuck hidden with opacity still animating.
let blurHideEnd: ((e: TransitionEvent) => void) | null = null;

function clearPendingBlurHide(): void {
  if (blurOverlay && blurHideEnd) {
    blurOverlay.removeEventListener('transitionend', blurHideEnd);
  }
  blurHideEnd = null;
}

// Only the gate exits fullscreen, and not because of layering —
// promoteToTopLayer lets any overlay paint over a fullscreen video. It exits
// because no session is running: leaving the video is part of stopping. Softer surfaces (nudge, average, end-session confirm) stay in
// fullscreen. The end-session confirm especially — it's a question the user may
// answer "no" to, and they should land back on a still-fullscreen video.
function exitFullscreenIfActive(): void {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => { /* denied or already exiting */ });
  }
}

// Enter, or re-enter, the browser TOP LAYER. Re-entering matters: the top layer
// is ordered by show-time, not z-index, so an element that entered before a
// fullscreen video paints UNDER it. Re-showing moves it back to the front. This
// is why the timer needs re-promoting whenever fullscreen changes — its one
// showPopover() at creation always predates the user hitting fullscreen.
function promoteToTopLayer(el: HTMLElement | null): void {
  if (!el || !el.hasAttribute('popover')) return;
  try { el.hidePopover(); } catch { /* not open */ }
  try { el.showPopover(); } catch { /* unsupported */ }
}

// A playing <video> is composited on its own GPU layer, which the overlay's
// backdrop-filter never samples — so the page blurs but the video stays sharp.
// Blur each video element DIRECTLY (in its own layer) so the whole page appears
// blurred. We stash the element's prior inline filter to restore it exactly.
const BLURRED_VIDEO_ATTR = 'data-web-time-prev-filter';

function blurPageVideos(): void {
  document.querySelectorAll('video').forEach(el => {
    const v = el as HTMLVideoElement;
    if (v.hasAttribute(BLURRED_VIDEO_ATTR)) return; // already blurred by us
    v.setAttribute(BLURRED_VIDEO_ATTR, v.style.filter || '');
    v.style.filter = `${v.style.filter ? v.style.filter + ' ' : ''}blur(10px)`;
    v.style.transition = 'filter 0.3s ease';
  });
}

function unblurPageVideos(): void {
  document.querySelectorAll(`video[${BLURRED_VIDEO_ATTR}]`).forEach(el => {
    const v = el as HTMLVideoElement;
    v.style.filter = v.getAttribute(BLURRED_VIDEO_ATTR) || '';
    v.removeAttribute(BLURRED_VIDEO_ATTR);
  });
}

// Whatever starts playing while the blur is up is paused on the spot. Each
// dialog pauses what is already playing when it opens, but a page behind the
// gate at load starts its video a moment later, and a playlist moves on by
// itself. Held here so the rule has one home for every dialog that blurs.
const blurPausedMedia = new Set<HTMLMediaElement>();
let blurPlayGuard: ((e: Event) => void) | null = null;

function guardPlaybackWhileBlurred(): void {
  if (blurPlayGuard) return;
  blurPlayGuard = (e: Event) => {
    const media = e.target;
    if (!(media instanceof HTMLMediaElement)) return;
    media.pause();
    blurPausedMedia.add(media);
  };
  // 'play' doesn't bubble; capture is the only way to hear it from here.
  document.addEventListener('play', blurPlayGuard, true);
}

function releasePlaybackGuard(resume: boolean): void {
  if (blurPlayGuard) document.removeEventListener('play', blurPlayGuard, true);
  blurPlayGuard = null;
  if (resume) resumeMedia(blurPausedMedia);
  blurPausedMedia.clear();
}

function showBlurOverlay(): HTMLElement {
  if (!blurOverlay) createBlurOverlay();
  clearPendingBlurHide();
  guardPlaybackWhileBlurred();
  // Enter the top layer so the blur paints above high-z-index site players.
  // Guard: showPopover throws if already open or unsupported; the fixed-position
  // fallback still covers most content in that case.
  try { blurOverlay!.showPopover(); } catch { /* already open or unsupported */ }
  blurOverlay!.style.visibility = 'visible';
  blurPageVideos();
  // Re-assert the timer's top-layer spot so it paints ABOVE the blur we just
  // showed (top-layer order is by most-recent showPopover).
  promoteToTopLayer(timerElement);
  return blurOverlay!;
}

function hideBlurOverlay(resume: boolean = true): void {
  if (!blurOverlay) return;
  clearPendingBlurHide();
  releasePlaybackGuard(resume);
  blurOverlay.style.pointerEvents = 'none';
  // Already faded out (or never shown): no opacity transition will fire, so flip
  // visibility now rather than waiting for a transitionend that won't come.
  const wasVisible = getComputedStyle(blurOverlay).opacity !== '0';
  blurOverlay.style.opacity = '0';
  unblurPageVideos();
  if (!wasVisible) {
    blurOverlay.style.visibility = 'hidden';
    try { blurOverlay.hidePopover(); } catch { /* not open or unsupported */ }
    // Leaving the top layer drops the timer back under any fullscreen video, so
    // re-promote it. Otherwise a nudge in fullscreen ends with the badge gone.
    promoteToTopLayer(timerElement);
    return;
  }
  // Keep the element visible until the opacity fade finishes, THEN flip
  // visibility and leave the top layer so the backdrop-filter stops compositing
  // without cutting the fade-out short. Guard on opacity in case a re-show
  // interrupted us.
  blurHideEnd = (e: TransitionEvent) => {
    if (e.propertyName !== 'opacity') return;
    if (blurOverlay && blurOverlay.style.opacity === '0') {
      blurOverlay.style.visibility = 'hidden';
      try { blurOverlay.hidePopover(); } catch { /* not open or unsupported */ }
      promoteToTopLayer(timerElement);
    }
    clearPendingBlurHide();
  };
  blurOverlay.addEventListener('transitionend', blurHideEnd);
}

function buildBarChart(days: SessionStartStats['days']): HTMLElement[] {
  const maxSeconds = Math.max(...days.map(d => d.seconds), 1);
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return days.map(({ date, seconds }) => {
    const [y, m, d] = date.split('-').map(Number);
    const dateObj = new Date(y, m - 1, d, 12, 0, 0);
    const dayName = dayNames[dateObj.getDay()];
    const dayOfMonth = dateObj.getDate();
    const barWidth = Math.round((seconds / maxSeconds) * 100);
    const label = seconds > 0 ? formatTimeCompact(seconds) : '—';

    const dayLabel = makeEl('div', {
      style: 'width: 56px; font-size: 12px; color: #888; text-align: right; flex-shrink: 0; white-space: nowrap;',
      text: `${dayName} ${dayOfMonth}`,
    });

    const trackChildren: HTMLElement[] = [];
    if (seconds > 0) {
      const fill = makeEl('div', {
        style: `height: 100%; background: ${BLUE}b3; border-radius: 3px;`,
      });
      fill.style.width = `${barWidth}%`;
      trackChildren.push(fill);
    }
    const track = makeEl('div', {
      style: 'flex: 1; height: 10px; background: #333; border-radius: 3px; overflow: hidden;',
      children: trackChildren,
    });

    const value = makeEl('div', {
      style: 'width: 44px; font-size: 12px; color: #aaa; flex-shrink: 0;',
      text: label,
    });

    return makeEl('div', {
      style: 'display: flex; align-items: center; gap: 8px; margin-bottom: 4px;',
      children: [dayLabel, track, value],
    });
  });
}

function createAveragePopupOverlay(minutesLeft: number, averageMinutes: number, stats: SessionStartStats): HTMLDivElement {
  if (averagePopupDialog) return averagePopupDialog;

  const el = document.createElement('div');
  el.className = 'web-time-average-popup-overlay';
  el.style.cssText = `
    ${CSS_RESET}
    position: fixed !important;
    top: 45% !important;
    left: 50% !important;
    transform: translate(-50%, -50%) !important;
    background: #2a2a2a !important;
    padding: 24px !important;
    border-radius: 8px !important;
    box-shadow: 0 6px 32px rgba(0, 0, 0, 0.5) !important;
    z-index: 1000001 !important;
    pointer-events: auto !important;
    width: 350px !important;
    opacity: 0 !important;
    transition: opacity 0.3s ease !important;
  `;

  const avg = formatTimeCompact(averageMinutes * 60);
  // Primary line = the actionable status; the average value gets its own
  // sub-line so it can never wrap awkwardly regardless of how large the numbers
  // get. Each line is nowrap so it stays intact on one row.
  const primaryLine = minutesLeft > 0
    ? `${minutesLeft}m Until Your 7-Day Average`
    : `You Reached Your 7-Day Average`;

  // 18px/600/#eee and Title Case — the same heading treatment as the blocker
  // and the confirm. At this size the longest primaryLine ("You Reached Your
  // 7-Day Average") measures 280px against the 302px of usable width inside the
  // 350px box, so nowrap still holds. Capitals are wide: "You've Reached Your
  // 7-Day Average" measured 304px and did not fit. Any longer wording here
  // needs re-measuring, not eyeballing.
  const primary = makeEl('div', {
    style: 'font-size: 18px; color: #eee; margin-bottom: 4px; text-align: center !important; font-weight: 600; white-space: nowrap !important;',
    text: primaryLine,
  });
  const avgLine = makeEl('div', {
    style: 'font-size: 14px; color: #ccc; margin-bottom: 14px; text-align: center !important; white-space: nowrap !important;',
    text: `(${avg})`,
  });
  const chart = makeEl('div', {
    style: 'margin-bottom: 12px;',
    children: buildBarChart(stats.days),
  });
  const continueBtn = makeEl('button', {
    className: 'web-time-avg-continue-btn',
    style: `${DIALOG_BUTTON_STYLE} width: 100%; background: #3a3a3a; color: #eee; text-align: center !important; transition: background 0.2s, opacity 0.3s;`,
    text: 'Continue',
  }) as HTMLButtonElement;

  el.replaceChildren(primary, avgLine, chart, continueBtn);

  continueBtn.addEventListener('mouseenter', () => { continueBtn.style.background = '#4a4a4a'; });
  continueBtn.addEventListener('mouseleave', () => { continueBtn.style.background = '#3a3a3a'; });
  continueBtn.addEventListener('click', () => hideAveragePopup());

  dialogRoot!.appendChild(el);
  averagePopupDialog = el;
  openDialog(el, primary);
  return el;
}

/** Scale the timer reaches at the peak of a nudge.
 *
 * The timer sits in the top-right corner and grows from that corner (see
 * transformOrigin below), so it never travels toward the user's gaze — at 5x it
 * was still small enough to miss from the far side of the screen. Size is the
 * only lever available without moving it, which would break the flow more than
 * the nudge is worth. 8x overshot and covered too much of the page. */
const NUDGE_SCALE = 7;

function showNudge(): void {
  // Re-entry would stack the shrink timeouts and leave nudgeAnimating stuck on,
  // freezing the timer text for good. The catch-up path in nextNudgeToFire can
  // hand us a backlog, so this is not merely a timing question.
  if (nudgeAnimating) return;
  // A dialog already has the user's attention.
  if (screen.dialogs().length) return;

  const { NUDGE_GROW_MS, NUDGE_SHRINK_MS } = Constants.OVERLAY_DURATIONS;
  screen.hold('nudge');

  const playingMedia = pauseAllMedia();

  const timer = document.querySelector('.web-time-timer') as HTMLElement | null;
  if (timer) {
    nudgeAnimating = true;
    timer.style.transformOrigin = 'top right';
    // Promote to its own compositor layer for the duration. Without this the
    // scaled text is re-rasterized against the backdrop-filtered page on every
    // frame; with it, the transform is a GPU operation on a finished texture.
    timer.style.willChange = 'transform';
    timer.style.backfaceVisibility = 'hidden';
    timer.style.transition = `transform ${NUDGE_GROW_MS}ms ease-in-out`;
    requestAnimationFrame(() => {
      timer.style.transform = `scale(${NUDGE_SCALE})`;

      setTimeout(() => {
        timer.style.transition = `transform ${NUDGE_SHRINK_MS}ms ease-in-out`;
        timer.style.transform = 'scale(1)';

        // Drop the layer hint and resume ticking only once the timer is back at
        // 1x — willChange left on permanently keeps a layer alive for nothing.
        setTimeout(() => {
          timer.style.willChange = '';
          timer.style.backfaceVisibility = '';
          nudgeAnimating = false;
          updateTimerText();
        }, NUDGE_SHRINK_MS);
      }, NUDGE_GROW_MS);
    });
  }

  // Blur and playback end together at the peak, not after the shrink: they are
  // one interruption, and it is over once the number has been shown. Letting
  // either run into the shrink leaves the blur outlasting what it pointed at.
  setTimeout(() => {
    screen.release('nudge');
    resumeMedia(playingMedia);
  }, NUDGE_GROW_MS);
}

function showAveragePopup(minutesLeft: number, averageMinutes: number, stats: SessionStartStats): void {
  if (!dialogsToClose('average-popup', screen.dialogs())) return;

  screen.hold('average-popup');
  const el = createAveragePopupOverlay(minutesLeft, averageMinutes, stats);
  document.addEventListener('keydown', averageKeyHandler, true);
  averagePopupPausedMedia = pauseAllMedia();

  // Freeze the daily clock while the popup blocks the page, mirroring the
  // end-session confirmation popup.
  sendToBackground({ type: MSG.AVERAGE_POPUP_OPEN });

  setTimeout(() => { el.style.opacity = '1'; }, 100);
}

/** Enter continues even with focus off Continue (a click on the blurred page
 *  moves it to the body), as Enter does in the gate and the end confirm. */
function averageKeyHandler(e: KeyboardEvent): void {
  if (superseded) return;
  if (e.key === 'Enter' && !focusInDialog()) { e.preventDefault(); e.stopPropagation(); hideAveragePopup(); }
}

function hideAveragePopup(): void {
  // A held Enter repeats.
  if (!averagePopupDialog || averagePopupDialog.dataset.closing) return;
  averagePopupDialog.dataset.closing = '1';
  document.removeEventListener('keydown', averageKeyHandler, true);
  screen.release('average-popup');

  sendToBackground({ type: MSG.AVERAGE_POPUP_CLOSE });

  resumeMedia(averagePopupPausedMedia);
  averagePopupPausedMedia = [];
  if (averagePopupDialog) {
    averagePopupDialog.style.opacity = '0';
    setTimeout(() => {
      averagePopupDialog?.parentNode?.removeChild(averagePopupDialog);
      averagePopupDialog = null;
    }, 300);
  }
}

// ============================================================================
// The gate — a site with session rules on and no session running
// ============================================================================
//
// One dialog with three faces. `gate`: the row of sessions and OK / Cancel.
// `starting`: after OK, the session drains from the row and the countdown runs
// inside the Cancel button; at zero the background is asked to start. The
// cooldown, the gate face between sessions: the start button becomes the cooldown's
// countdown and a bar along the bottom runs out with it. And the wait, when
// nothing can start before the day resets: a clock counting to the reset.
//
// The page draws all of it from the budget the background sent, and the clock
// runs without a message a second. shared/session-budget.ts is the one
// arithmetic for both sides.

type GateView = 'gate' | 'starting';

let gateState: ShowGateMessage | null = null;
let gateView: GateView = 'gate';
let gateTicker: ReturnType<typeof setInterval> | null = null;
// Which screen the gate's text is showing, and the fade between two of them.
// Only a change of screen fades: the countdowns tick inside one screen, and a
// fade every second would pull the eye to numbers that are meant to run quietly.
// The same speed both ways: a faster exit (the usual convention) read as a flicker.
const GATE_TEXT_OUT_MS = 300;
const GATE_TEXT_IN_MS = 300;
// Start and Cancel change everything at one speed: quantities and the title
// roll, down on Start and up on Cancel, and the rest fades. Faster drew more eye.
const GATE_PRESS_MS = 500;
// Its ease has the dot looking nearly drained halfway, as the text settles.
const GATE_DRAIN_MS = GATE_PRESS_MS * 2;
// How far a roll travels, and the soft edges it passes through.
const GATE_ROLL = '0.8em';
const GATE_ROLL_MASK = 'linear-gradient(transparent, #000 22%, #000 78%, transparent)';
// A beat on the empty ring before the session begins, so the drain is seen to
// finish. It only shows with a start countdown of 0; any other outlasts the two.
const GATE_START_PAUSE_MS = 100;
// The gaps above and below the pill and its line, and under the buttons, are
// half the pill's height: 24 + 23 title + 21 + 68 pill and line + 21 + 36
// buttons + 21. A two-line question adds its line above, with the bottom edge
// held, so Cancel lands exactly where Start Session was and a second click
// can't miss.
const GATE_HEIGHT_PX = 214;
const GATE_TITLE_LINE_PX = 23.4;
let gateScreen: 'ready' | 'starting' | 'cooldown' | 'waiting' | null = null;
let gateFadeTimer: ReturnType<typeof setTimeout> | null = null;
let gateCountdownEndsAt = 0;
let gateStartSentAt = 0;
// The press the next render shows: 1 Start, -1 Cancel, 0 none.
let gatePress: 1 | -1 | 0 = 0;
let gateResetAskedFor = 0;
let gatePausedMedia: HTMLMediaElement[] = [];
let gateKeyHandler: ((e: KeyboardEvent) => void) | null = null;

// Only the bank sits on a pill: its
// purple says these are the saved ones, and the day's row is plain. The fill is
// see-through so the pill lifts the card rather than sinking into it.
// Banked dots take the pill's hue, so a daily dot beside the pill reads as a
// different kind of session rather than the last of the row.
const GATE_DOT_COLOR = { row: DARK_BLUE, bank: 'oklch(52% 0.15 288)' };
const GATE_PILL = {
  row: { border: 'transparent', fill: 'transparent' },
  bank: { border: 'oklch(50% 0.15 292)', fill: 'oklch(60% 0.12 292 / 0.21)' },
};
// Between the banked count and today's, in the line under the dots.
const COUNT_RULE_STYLE = 'display: inline-block; width: 1px; height: 12px; margin: 0 6px; background: #666; vertical-align: -1px;';
// What is saved is solid, a partial dot too: a faint slice was hard to read.
// Only a slice not saved yet, the one the end dialog shows OK would add, is
// ever less than solid, so the fill says what you have and what you'd get.
// How long to wait for the background to answer a start before offering the
// gate again. It answers with HIDE_GATE or SHOW_GATE; silence means the worker
// was restarting.
const GATE_START_TIMEOUT_MS = 4000;

// The dot's fill is a conic-gradient up to --wt-gate-fill, and its ghost layer
// the slice being added from there up to --wt-gate-add. A custom property
// only transitions once it is registered with a type, which is what makes a
// session visibly drain when it is used instead of blinking out. Where the
// registration isn't supported the dot changes at once.
try {
  (CSS as unknown as { registerProperty(d: object): void }).registerProperty({
    name: '--wt-gate-fill', syntax: '<percentage>', inherits: false, initialValue: '0%',
  });
} catch { /* already registered by an earlier injection, or unsupported */ }
try {
  (CSS as unknown as { registerProperty(d: object): void }).registerProperty({
    name: '--wt-gate-add', syntax: '<percentage>', inherits: false, initialValue: '0%',
  });
} catch { /* as above */ }

function showGate(state: ShowGateMessage): void {
  gateState = state;
  // A SHOW_GATE while a start is in flight is the background declining it.
  if (gateStartSentAt) {
    gateStartSentAt = 0;
    gateView = 'gate';
    // It faded out when the start was sent.
    if (gateDialog) gateDialog.style.opacity = '1';
  }

  // Held before the others close, so the blur never lets go between them.
  const closing = dialogsToClose('gate', screen.dialogs()) ?? [];
  screen.hold('gate');
  if (closing.includes('average-popup')) {
    // What the popup paused waits for the next session with the rest.
    gatePausedMedia.push(...averagePopupPausedMedia.splice(0));
    hideAveragePopup();
  }
  if (closing.includes('end-session')) closeEndSession?.(false);

  gatePausedMedia.push(...pauseAllMedia());
  exitFullscreenIfActive();

  const fresh = !gateDialog;
  if (!gateDialog) buildGateDialog();
  renderGate();
  // After the first render, which decides the buttons shown.
  if (fresh) openDialog(gateDialog!, gateDialog!.querySelector('.web-time-gate-title') as HTMLElement);
}

function buildGateDialog(): void {
  const el = document.createElement('div');
  el.className = 'web-time-gate-overlay';
  el.style.cssText = `
    ${CSS_RESET}
    position: fixed !important;
    top: calc(45% + ${GATE_HEIGHT_PX / 2}px) !important;
    left: 50% !important;
    transform: translate(-50%, -100%) !important;
    background: #2a2a2a !important;
    padding: 24px 24px 21px !important;
    border-radius: 8px !important;
    box-shadow: 0 6px 32px rgba(0, 0, 0, 0.5) !important;
    z-index: 1000001 !important;
    pointer-events: auto !important;
    width: 350px !important;
    height: ${GATE_HEIGHT_PX}px;
    box-sizing: border-box !important;
    display: flex !important;
    flex-direction: column !important;
    justify-content: space-between;
    text-align: center !important;
    opacity: 0 !important;
    transition: opacity 0.3s ease !important;
    overflow: hidden !important;
  `;

  const title = makeEl('div', {
    className: 'web-time-gate-title',
    style: 'font-size: 18px; font-weight: 600; color: #eee; line-height: 1.3; text-wrap: balance; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;',
  });
  const dots = makeEl('div', {
    className: 'web-time-gate-dots',
    style: 'display: inline-flex; gap: 10px; padding: 8px 11px; border: 2px solid transparent; border-radius: 999px; vertical-align: top; transition: background-color 300ms ease, border-color 300ms ease;',
  });
  // What the row has left under one session, beside the bank on the right,
  // where a start drains first. Level with the pill's dots: its padding plus border.
  const scrap = makeEl('span', {
    className: 'web-time-gate-scrap',
    style: `display: none; width: 22px; height: 22px; border-radius: 50%; box-sizing: border-box; vertical-align: top; margin: 10px 0 0 10px; ${GATE_DOT_STYLE} transition: --wt-gate-fill ${GATE_DRAIN_MS}ms cubic-bezier(.2,.8,.2,1);`,
  });
  // The count in words: a number reads at a glance where dots have to be counted.
  const line = makeEl('div', {
    className: 'web-time-gate-line',
    style: 'font-size: 13px; color: #aaa; line-height: 18px; margin-top: 8px;',
  });
  const today = makeEl('span', { className: 'web-time-gate-today', style: 'display: none;' });
  // One box, not a number's and its words': the spare width goes to the end of
  // the line, where it can't open a gap beside the rule.
  today.append(' ', makeEl('span', { style: COUNT_RULE_STYLE }), ' ',
    makeEl('span', { className: 'web-time-gate-today-words', style: 'display: inline-block; text-align: left; font-variant-numeric: tabular-nums;' }));
  line.append(
    makeEl('span', { className: 'web-time-gate-line-count', style: 'display: inline-block; text-align: right; font-variant-numeric: tabular-nums;' }),
    ' ',
    makeEl('span', { className: 'web-time-gate-line-words', style: 'display: inline-block; text-align: left;' }),
    today,
  );
  const sessions = makeEl('div', {
    className: 'web-time-gate-sessions',
    children: [dots, scrap, line],
  });
  // Only the wait has a body: its clock, and what it counts to.
  const body = makeEl('div', {
    className: 'web-time-gate-body',
    children: [
      makeEl('div', { className: 'web-time-gate-clock', style: 'color: #eee; font-size: 28px; line-height: 34px; font-variant-numeric: tabular-nums;' }),
      makeEl('div', { className: 'web-time-gate-wait', style: 'font-size: 13px; color: #aaa; line-height: 18px; margin-top: 2px;', text: 'until sessions refill' }),
    ],
  });
  const buttonStyle = `${DIALOG_BUTTON_STYLE} width: ${DIALOG_BUTTON_WIDTH};`;
  const cancelBtn = makeEl('button', {
    className: 'web-time-gate-cancel',
    style: `${buttonStyle} background: #3a3a3a; color: #eee;`,
    text: 'Cancel',
  });
  const okBtn = makeEl('button', {
    className: 'web-time-gate-ok',
    style: `${buttonStyle} background: ${BLUE}; color: #fff;`,
    text: 'Start Session',
  });
  const buttonRow = makeEl('div', {
    className: 'web-time-gate-buttons',
    style: 'display: flex; gap: 8px; justify-content: center;',
    children: [cancelBtn, okBtn],
  });
  const barFill = makeEl('div', {
    className: 'web-time-gate-bar-fill',
    style: `height: 100%; background: ${BLUE}; width: 0%;`,
  });
  const bar = makeEl('div', {
    className: 'web-time-gate-bar',
    style: 'position: absolute; bottom: 0; left: 0; width: 100%; height: 4px; background: rgba(255, 255, 255, 0.1);',
    children: [barFill],
  });

  el.replaceChildren(title, sessions, body, buttonRow, bar);
  dialogRoot!.appendChild(el);
  gateDialog = el;
  setTimeout(() => { el.style.opacity = '1'; }, 50);

  okBtn.addEventListener('click', gateOk);
  cancelBtn.addEventListener('click', gateCancel);

  gateKeyHandler = (e: KeyboardEvent): void => {
    if (superseded) return;
    // With focus on one of its buttons, Enter is that button's own click.
    if (e.key === 'Enter' && gateView === 'gate' && !focusInDialog()) { e.preventDefault(); e.stopPropagation(); gateOk(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); gateCancel(); }
  };
  document.addEventListener('keydown', gateKeyHandler, true);

  gateTicker = setInterval(renderGate, 250);
}

function gateOk(): void {
  if (!gateState || gateView !== 'gate') return;
  const now = Date.now();
  if (!canStart(gateState.budget, gateState.rules, gateState.budget.day)) return;
  if (cooldownLeft(gateState.cooldownUntil, now) > 0) return;
  gateView = 'starting';
  const wait = Math.max(gateState.countdownSeconds * 1000, GATE_DRAIN_MS + GATE_START_PAUSE_MS);
  gateCountdownEndsAt = now + wait;
  // The ticker alone would be up to a tick late.
  setTimeout(renderGate, wait);
  gatePress = 1;
  renderGate();
}

function gateCancel(): void {
  // Only the countdown can be cancelled. The gate itself stays up: a site
  // with rules on is either in a session or behind it.
  // Once the start is sent the dialog is fading out and the session is on its way.
  if (gateView !== 'starting' || gateStartSentAt) return;
  // Nothing was spent yet: the session is only used when the countdown ends.
  gateView = 'gate';
  gatePress = -1;
  renderGate();
}

/** "2.5 left today" as its number and its words. */
function splitCount(line: string): [string, string] {
  const at = line.indexOf(' ');
  return [line.slice(0, at), line.slice(at + 1)];
}

/**
 * Writes `text` in a box as wide as the wider of it and `other`, the text it
 * swaps with. The dots and the line are centred, so a width that changed on
 * Start or Cancel moved the pill and everything beside it.
 */
function setSteadyText(el: HTMLElement, text: string, other: string, press: 1 | -1 | 0): void {
  const was = el.dataset.text;
  const pair = [text, other].sort().join('|');
  if (el.dataset.pair !== pair) {
    el.style.minWidth = '0';
    const widths = [text, other].map((t) => { el.textContent = t; return el.getBoundingClientRect().width; });
    el.style.minWidth = `${Math.max(...widths)}px`;
    // Hidden measures as 0: try again once it shows.
    if (widths[0] > 0) el.dataset.pair = pair;
    el.textContent = was ?? '';
  }
  el.dataset.text = text;
  if (was === text) return;
  if (press && was !== undefined) changeText(el, was, text, press);
  else el.textContent = text;
}

/**
 * Moves `el` out of its place, or into it, through `edges`' soft ones. The old
 * has mostly left before the new shows: two lines in one window looked bad.
 * `down` is 1 for a roll downward, -1 upward.
 */
function roll(edges: HTMLElement, el: HTMLElement, way: 'out' | 'in', down: 1 | -1): void {
  edges.style.maskImage = GATE_ROLL_MASK;
  const sign = (way === 'out') === (down === 1) ? '' : '-';
  const away = { transform: `translateY(${sign}${GATE_ROLL})`, opacity: 0 };
  const home = { transform: 'translateY(0)', opacity: 1 };
  if (way === 'out') animateEl(el, [home, { ...away, offset: 0.45 }, away], { duration: GATE_PRESS_MS, easing: 'ease', fill: 'forwards' });
  else animateEl(el, [away, { ...away, offset: 0.4 }, home], { duration: GATE_PRESS_MS, easing: 'ease-out' });
  setTimeout(() => { edges.style.maskImage = ''; }, GATE_PRESS_MS);
}

/** `el`'s contents in a box of their own, which can move while `el` holds the edges. */
function boxContents(el: HTMLElement): HTMLElement {
  const box = makeEl('span', { style: 'display: block;', children: [...el.childNodes] as HTMLElement[] });
  el.appendChild(box);
  return box;
}

/**
 * Writes `text` over `was`, changing only the characters that differ, so that
 * "3.0" to "2.5" keeps its point still. Two lengths change whole. Numbers roll
 * and words crossfade.
 */
function changeText(el: HTMLElement, was: string, text: string, press: 1 | -1): void {
  const side = el.style.textAlign === 'right' ? 'right' : 'left';
  const pairs = was.length === text.length ? [...text].map((c, i) => [was[i], c]) : [[was, text]];
  el.replaceChildren(...pairs.map(([before, after]) => {
    if (before === after) return document.createTextNode(after);
    const fresh = makeEl('span', { style: 'display: inline-block; white-space: pre;', text: after });
    const old = makeEl('span', { style: `position: absolute; ${side}: 0; top: 0; white-space: pre;`, text: before });
    old.setAttribute('aria-hidden', 'true');
    const both = makeEl('span', { style: 'display: inline-block; position: relative;', children: [fresh, old] });
    if (/^[\d.]+$/.test(before + after)) {
      roll(both, old, 'out', press);
      roll(both, fresh, 'in', press);
    } else {
      animateEl(old, [{ opacity: 1 }, { opacity: 0 }], { duration: GATE_PRESS_MS, fill: 'forwards' });
      animateEl(fresh, [{ opacity: 0 }, { opacity: 1 }], { duration: GATE_PRESS_MS });
    }
    return both;
  }));
  setTimeout(() => { if (el.dataset.text === text) el.textContent = text; }, GATE_PRESS_MS);
}

/** Leaves a copy of `el` lying where it is for `ms`, to leave over what is written next. */
function leaveCopy(el: HTMLElement, ms: number): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.className = '';
  copy.setAttribute('aria-hidden', 'true');
  copy.tabIndex = -1;
  Object.assign(copy.style, {
    position: 'absolute', margin: '0', pointerEvents: 'none', transition: 'none',
    left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`,
  });
  gateDialog!.appendChild(copy);
  setTimeout(() => copy.remove(), ms);
  return copy;
}

function renderGate(): void {
  if (!gateDialog || !gateState) return;
  const { budget, rules, resetAt } = gateState;
  const today = budget.day;
  const now = Date.now();

  // The reset landed: the background has the new day's row.
  if (now >= resetAt && gateResetAskedFor !== resetAt) {
    gateResetAskedFor = resetAt;
    sendToBackground({ type: MSG.REQUEST_GATE_STATE });
  }

  if (gateView === 'starting') {
    if (gateStartSentAt && now - gateStartSentAt > GATE_START_TIMEOUT_MS) {
      gateStartSentAt = 0;
      gateView = 'gate';
      gateDialog.style.opacity = '1';
    } else if (!gateStartSentAt && now >= gateCountdownEndsAt) {
      gateStartSentAt = now;
      // The fade starts at zero, not when the background answers: waiting for
      // the reply left a beat of numberless "Cancel" that read as a sixth second.
      gateDialog.style.opacity = '0';
      if (!sendToBackground({ type: MSG.START_SESSION })) recoverFromOrphan();
    }
  }

  const q = (c: string) => gateDialog!.querySelector(`.web-time-gate-${c}`) as HTMLElement;
  const starting = gateView === 'starting';
  // With no countdown there is no time to answer the question or to cancel, so
  // the text holds still and the draining dot is the only thing that moves.
  const asking = starting && gateState.countdownSeconds > 0;
  const waiting = !starting && !canStart(budget, rules, today);
  const cooldownSecs = starting || waiting ? 0 : cooldownLeft(gateState.cooldownUntil, now);
  const onCooldown = cooldownSecs > 0;

  updateTimerText();

  // While starting, the dots already show the session as used.
  // The bank is a backup, not something to plan the day around, so it only
  // appears once the day's row is empty, and then in the row's place.
  const held = sessionsView(budget, rules, today);
  const spent = sessionsView(budget, rules, today, spend(budget, rules, today) ?? budget);
  const [view, other] = starting ? [spent, held] : [held, spent];
  renderGateDots(q('dots'), view.kind, view.held, view.slots);
  const scrap = q('scrap');
  scrap.style.display = view.scrap === undefined ? 'none' : 'inline-block';
  const scrapFill = `${Math.round((view.scrap ?? 0) * 1000) / 10}%`;
  scrap.style.setProperty('--wt-gate-fill', scrapFill);
  const [count, words] = splitCount(view.line);
  const [otherCount, otherWords] = splitCount(other.line);
  q('today').style.display = view.today === undefined ? 'none' : 'inline';
  const press = gatePress;
  gatePress = 0;
  setSteadyText(q('line-count'), count, otherCount, press);
  setSteadyText(q('line-words'), words, otherWords, press);
  if (view.today !== undefined) setSteadyText(q('today-words'), view.today, other.today ?? view.today, press);

  // The old text fades out and the new in, written while nothing is visible.
  // Only what changes fades: a cooldown ending keeps "Session Ended", and
  // fading it out and back in to itself would pull the eye to nothing new.
  const screen = asking ? 'starting' : waiting ? 'waiting' : onCooldown ? 'cooldown' : 'ready';
  const titleOf = (s: typeof screen) => s === 'starting' ? gateState!.startQuestion
    : s === 'waiting' ? 'Final Session Ended'
    : 'Session Ended';
  gateScreen ??= screen;
  // Start and Cancel swap one button for the other in the same place: the new
  // one takes the old's color and morphs to its own, the labels cross, and the
  // title rolls.
  let leaving: { color: string; button: HTMLElement; title: boolean } | null = null;
  const pressed = screen !== gateScreen && gateFadeTimer === null
    && [screen, gateScreen].every((s) => s === 'ready' || s === 'starting');
  if (pressed) {
    const button = q(screen === 'starting' ? 'ok' : 'cancel');
    leaving = { color: button.style.background, button, title: titleOf(screen) !== titleOf(gateScreen) };
    const label = leaveCopy(button, GATE_PRESS_MS / 2);
    label.style.background = 'transparent';
    animateEl(label, [{ opacity: 1 }, { opacity: 0 }], { duration: GATE_PRESS_MS / 2, fill: 'forwards' });
    if (leaving.title) {
      const title = leaveCopy(q('title'), GATE_PRESS_MS);
      roll(title, boxContents(title), 'out', screen === 'starting' ? 1 : -1);
    }
    gateScreen = screen;
  }
  if (screen !== gateScreen) {
    if (gateFadeTimer === null) {
      const parts = [q('buttons')];
      if (titleOf(screen) !== titleOf(gateScreen)) parts.push(q('title'));
      if (screen === 'waiting' || gateScreen === 'waiting') parts.push(q('body'), q('sessions'));
      parts.forEach((p) => { p.style.transition = `opacity ${GATE_TEXT_OUT_MS}ms ease-in`; p.style.opacity = '0'; });
      gateFadeTimer = setTimeout(() => {
        gateFadeTimer = null;
        gateScreen = null;
        renderGate();
        parts.forEach((p) => { p.style.transition = `opacity ${GATE_TEXT_IN_MS}ms cubic-bezier(.2,.8,.2,1)`; p.style.opacity = '1'; });
      }, GATE_TEXT_OUT_MS);
    }
    return;
  }

  // Written only when it differs, which leaves a roll in progress alone.
  if (q('title').textContent !== titleOf(screen)) q('title').textContent = titleOf(screen);

  // With nothing left to start there are no dots to show: the title and the
  // clock sit together in the middle instead of spread to the edges.
  q('sessions').style.display = waiting ? 'none' : '';
  gateDialog.style.justifyContent = waiting ? 'center' : 'space-between';
  gateDialog.style.gap = waiting ? '21px' : '0';
  q('body').style.display = waiting ? 'block' : 'none';
  if (waiting) {
    const refills = rules.sessionsPerDay > 0;
    q('wait').style.display = refills ? '' : 'none';
    q('clock').textContent = refills ? formatClock(Math.ceil((resetAt - now) / 1000)) : 'No sessions refill';
    q('clock').style.fontSize = refills ? '28px' : '14px';
  }

  const left = Math.max(0, Math.ceil((gateCountdownEndsAt - now) / 1000));
  q('cancel').textContent = asking && left > 0 ? `Cancel (${left})` : 'Cancel';
  q('cancel').style.display = asking ? '' : 'none';
  q('ok').style.display = asking || waiting ? 'none' : '';
  q('buttons').style.display = waiting ? 'none' : 'flex';
  // The cooldown is the start button waiting: same place, its countdown inside.
  const ok = q('ok');
  ok.textContent = onCooldown ? `Next session in ${formatClock(cooldownSecs)}` : 'Start Session';
  ok.style.width = onCooldown ? 'auto' : DIALOG_BUTTON_WIDTH;
  ok.style.padding = onCooldown ? '0 16px' : '0';
  ok.style.background = onCooldown ? '#3a3a3a' : BLUE;
  ok.style.color = onCooldown ? '#eee' : '#fff';
  ok.style.cursor = onCooldown ? 'default' : 'pointer';

  if (leaving) {
    if (leaving.title) roll(q('title'), boxContents(q('title')), 'in', screen === 'starting' ? 1 : -1);
    const entering = q(screen === 'starting' ? 'cancel' : 'ok');
    const { color } = entering.style;
    animateEl(entering, [
      { backgroundColor: leaving.color, color: 'transparent' },
      { color: 'transparent', offset: 0.5 },
      { backgroundColor: entering.style.backgroundColor, color },
    ], { duration: GATE_PRESS_MS });
  }

  // A two-line title grows the dialog upward, gliding there as the text arrives.
  const extra = Math.max(0, q('title').offsetHeight - GATE_TITLE_LINE_PX);
  const height = `${GATE_HEIGHT_PX + Math.round(extra)}px`;
  if (gateDialog.style.height !== height) {
    const was = gateDialog.offsetHeight;
    gateDialog.style.height = height;
    animateEl(gateDialog,
      [{ height: `${was}px` }, { height }],
      { duration: leaving ? GATE_PRESS_MS : GATE_TEXT_IN_MS, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
  }

  // The wait's bar is how much of the day has gone; the cooldown's is what is
  // left of the cooldown, running out as it ends.
  q('bar').style.display = waiting || onCooldown ? 'block' : 'none';
  if (waiting) q('bar-fill').style.width = `${Math.max(0, Math.min(100, 100 - ((resetAt - now) / 864e5) * 100))}%`;
  if (onCooldown) {
    const total = Math.max(1, gateState.cooldownUntil - gateState.cooldownFrom);
    q('bar-fill').style.width = `${Math.max(0, Math.min(100, ((gateState.cooldownUntil - now) / total) * 100))}%`;
  }
}

// An empty slot is a blue ring: a faint grey one disappeared against the gate.
// The fill runs under the ring (border-box): stopped at the ring's inner edge,
// the two antialiased separately and left a dark seam between them.
const GATE_DOT_STYLE = `position: relative; border: 2px solid var(--wt-gate-dot, ${DARK_BLUE}); background: conic-gradient(var(--wt-gate-dot, ${DARK_BLUE}) var(--wt-gate-fill), transparent 0) border-box no-repeat;`;
// The slice not saved yet is a layer of its own so it can breathe while the
// rest holds still: from 40% up to full strength every 2 seconds. Full at
// the top reads as "about to be yours"; at half strength it was too faint, and
// faster reads as a warning.
const GATE_GHOST_STYLE = `position: absolute; inset: -2px; border-radius: 50%; background: conic-gradient(transparent var(--wt-gate-fill), var(--wt-gate-dot, ${DARK_BLUE}) 0 var(--wt-gate-add), transparent 0) no-repeat;`;
const ghostPulses = new WeakMap<Element, Animation>();
const GATE_GHOST_PULSE: { keyframes: Keyframe[]; options: KeyframeAnimationOptions } = {
  keyframes: [{ opacity: 1 }, { opacity: 0.4 }, { opacity: 1 }],
  // Linear, chosen over easing each half. An easing here applies to the whole
  // cycle, not each half, and lingered at full while rushing the dim point.
  options: { duration: 2000, iterations: Infinity, easing: 'linear' },
};

/**
 * One dot per slot, the day's row or the bank on its pill; `held` of them
 * filled. A fractional `held` (the bank) fills the next dot that far.
 * `adding`, past `held`, pulses: saved only once confirmed.
 */
function renderGateDots(row: HTMLElement, kind: 'row' | 'bank', held: number, slots: number, adding = held): void {
  const count = Math.max(1, Math.min(MAX_SESSIONS_PER_DAY, Math.ceil(slots)));
  if (row.dataset.kind !== kind) {
    row.dataset.kind = kind;
    row.replaceChildren();
  }
  row.style.borderColor = GATE_PILL[kind].border;
  row.style.backgroundColor = GATE_PILL[kind].fill;
  row.style.setProperty('--wt-gate-dot', GATE_DOT_COLOR[kind]);
  const ease = `${GATE_DRAIN_MS}ms cubic-bezier(.2,.8,.2,1)`;
  while (row.children.length < count) {
    row.appendChild(makeEl('span', {
      style: `width: 22px; height: 22px; flex-shrink: 0; border-radius: 50%; box-sizing: border-box; ${GATE_DOT_STYLE} transition: --wt-gate-fill ${ease};`,
      children: [makeEl('span', { style: `${GATE_GHOST_STYLE} transition: --wt-gate-fill ${ease}, --wt-gate-add ${ease};` })],
    }));
  }
  while (row.children.length > count) row.lastElementChild!.remove();
  const whole = Math.floor(held);
  for (let i = 0; i < count; i++) {
    const dot = row.children[i] as HTMLElement;
    const fill = i < whole ? 1 : i === whole ? held - whole : 0;
    const upTo = Math.max(fill, Math.min(1, Math.max(0, adding - i)));
    const ghost = dot.firstElementChild as HTMLElement;
    dot.style.setProperty('--wt-gate-fill', `${Math.round(fill * 1000) / 10}%`);
    ghost.style.setProperty('--wt-gate-fill', `${Math.round(fill * 1000) / 10}%`);
    ghost.style.setProperty('--wt-gate-add', `${Math.round(upTo * 1000) / 10}%`);
    // Kept in a map, not read back with getAnimations: that lays out the dots
    // still to be set, and they then transition from 0% to full.
    const pulse = ghostPulses.get(ghost);
    // Without the pulse a full-strength slice would pass for saved.
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    ghost.style.opacity = still ? '0.5' : '';
    if (upTo > fill && !pulse && !still) {
      const started = animateEl(ghost, GATE_GHOST_PULSE.keyframes, GATE_GHOST_PULSE.options);
      if (started) ghostPulses.set(ghost, started);
    } else if (upTo <= fill && pulse) {
      pulse.cancel();
      ghostPulses.delete(ghost);
    }
  }
}

function hideGate(): void {
  if (gateTicker) { clearInterval(gateTicker); gateTicker = null; }
  if (gateFadeTimer) { clearTimeout(gateFadeTimer); gateFadeTimer = null; }
  gateScreen = null;
  if (gateKeyHandler) { document.removeEventListener('keydown', gateKeyHandler, true); gateKeyHandler = null; }
  const wasShown = gateDialog !== null;
  gateState = null;
  gateView = 'gate';
  gateStartSentAt = 0;
  if (!wasShown) return;

  screen.release('gate');
  // What the gate paused plays again: the session the user just chose to start
  // is the reason to be here.
  resumeMedia(gatePausedMedia);
  gatePausedMedia = [];
  const el = gateDialog!;
  gateDialog = null;
  el.style.opacity = '0';
  setTimeout(() => { el.parentNode?.removeChild(el); }, 300);
}

// ============================================================================
// Wind-Down Overlay — progressive darkening before session end
// ============================================================================

function createWindDownOverlay(): void {
  const overlay = document.createElement('div');
  overlay.className = 'web-time-wind-down-overlay';
  // Top-layer popover for the same reason as the blur overlay: a fullscreen
  // video would otherwise paint over this entirely. pointer-events:none still
  // passes clicks through in the top layer, so video controls stay usable.
  // The UA popover styles force a centered auto-margin box, so override the
  // inset/margin/max-* to stay full-bleed.
  overlay.setAttribute('popover', 'manual');
  overlay.style.cssText = `
    position: fixed;
    inset: 0;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    margin: 0;
    padding: 0;
    border: none;
    background: transparent;
    z-index: 999998;
    pointer-events: none;
    opacity: 1;
    transition: background 1s linear, opacity ${WIND_DOWN_FADE_MS}ms ease-out;
    visibility: hidden;
  `;

  const barTrack = document.createElement('div');
  barTrack.className = 'web-time-wind-down-bar-track';
  barTrack.style.cssText = `
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 4px;
    background: rgba(255, 255, 255, 0.08);
  `;
  const barFill = document.createElement('div');
  barFill.className = 'web-time-wind-down-bar-fill';
  barFill.style.cssText = `
    height: 100%;
    margin: 0 auto;
    width: 100%;
    transition: width 1s linear;
    background: ${BLUE};
  `;
  barTrack.appendChild(barFill);
  overlay.appendChild(barTrack);
  document.body.appendChild(overlay);
  windDownOverlay = overlay;
}

// Set by the background's SHOW/HIDE: whether wind-down applies to this site at
// all (not at the gate, not on another domain's updates). How far along
// it is comes from the timer's own numbers, so the two never disagree. The bar
// once ran on a local deadline and kept draining while the clock was paused.
let windDownEnabled = false;

// Leaving fades rather than vanishes: time added mid-wind-down shouldn't make
// the page snap back to full brightness. Set while that fade runs.
const WIND_DOWN_FADE_MS = 400;
let windDownFadeTimer: ReturnType<typeof setTimeout> | null = null;

/** Paint the bar from the values the timer is showing, or hide it. */
function syncWindDownToTimer(): void {
  if (!windDownOverlay) return;
  const progress = windDownEnabled && hasSession()
    ? windDownProgress(lastSessionTime!, lastSessionLimitSeconds!)
    : null;
  if (progress === null) {
    if (windDownOverlay.style.visibility === 'visible' && !windDownFadeTimer) hideWindDownOverlay();
    return;
  }
  renderWindDownVisible(progress);
}

function showWindDown(): void {
  windDownEnabled = true;
  syncWindDownToTimer();
}

function renderWindDownVisible(progress: number): void {
  if (!windDownOverlay) return;

  // Promote only on the transition into visible, NOT on every progress tick.
  // SHOW_WIND_DOWN arrives every second, and re-promoting would keep moving the
  // darkening to the front of the top layer — above a blur overlay (and its
  // popup dialogs) that opened mid-wind-down. Entering fullscreen later is
  // handled by the fullscreenchange listener, which re-promotes in back-to-front
  // order.
  // Back into the final minute mid-fade: cancel the fade and stay up. It never
  // left the top layer, so it isn't re-promoted.
  if (windDownFadeTimer) {
    clearTimeout(windDownFadeTimer);
    windDownFadeTimer = null;
  }
  windDownOverlay.style.opacity = '1';
  const wasHidden = windDownOverlay.style.visibility !== 'visible';
  windDownOverlay.style.visibility = 'visible';
  if (wasHidden) promoteToTopLayer(windDownOverlay);
  renderWindDown(progress);
}

/**
 * Paint the darkening and bar for a given progress. Split out from the show
 * path so the local tick can advance the bar without re-promoting the overlay
 * in the top layer — re-promoting every second would push the darkening above
 * a blur overlay that opened mid-wind-down.
 */
function renderWindDown(progress: number): void {
  if (!windDownOverlay) return;
  const opacity = 0.3 * progress;
  windDownOverlay.style.background = `rgba(0, 0, 0, ${opacity})`;

  const barFill = windDownOverlay.querySelector('.web-time-wind-down-bar-fill') as HTMLElement | null;
  if (barFill) {
    const widthPct = Math.max(0, (1 - progress) * 100);
    barFill.style.width = `${widthPct}%`;
  }
}

function hideWindDown(): void {
  windDownEnabled = false;
  hideWindDownOverlay();
}

function hideWindDownOverlay(): void {
  const overlay = windDownOverlay;
  if (!overlay || overlay.style.visibility !== 'visible' || windDownFadeTimer) return;
  overlay.style.opacity = '0';
  windDownFadeTimer = setTimeout(() => {
    windDownFadeTimer = null;
    overlay.style.visibility = 'hidden';
    try { overlay.hidePopover(); } catch { /* not open or unsupported */ }
    // Reset with transitions off, so the next show starts from a full bar
    // instead of animating up to it.
    const barFill = overlay.querySelector('.web-time-wind-down-bar-fill') as HTMLElement | null;
    const overlayTransition = overlay.style.transition;
    const barTransition = barFill?.style.transition ?? '';
    overlay.style.transition = 'none';
    if (barFill) barFill.style.transition = 'none';
    overlay.style.background = 'rgba(0, 0, 0, 0)';
    overlay.style.opacity = '1';
    if (barFill) barFill.style.width = '100%';
    void overlay.offsetWidth;
    overlay.style.transition = overlayTransition;
    if (barFill) barFill.style.transition = barTransition;
  }, WIND_DOWN_FADE_MS);
}


// ============================================================================
// End Session Early — keyboard shortcut + confirmation popup
// ============================================================================

/** Convert a KeyboardEvent into the canonical "Ctrl+Shift+E" style string. */
function keyEventToShortcut(e: KeyboardEvent): string | null {
  // Ignore pure modifier keypresses
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.metaKey) parts.push('Cmd');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  // Use e.code for letter/digit keys so Alt+E doesn't become Alt+´ on Mac
  let k: string;
  if (/^Key[A-Z]$/.test(e.code)) {
    k = e.code.slice(3);
  } else if (/^Digit\d$/.test(e.code)) {
    k = e.code.slice(5);
  } else {
    k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  }
  parts.push(k);
  return parts.join('+');
}

function isEndSessionShortcutMatch(e: KeyboardEvent): boolean {
  if (!endSessionShortcut) return false;
  const pressed = keyEventToShortcut(e);
  if (!pressed) return false;
  // Treat Ctrl and Cmd as interchangeable for cross-platform comfort
  const normalize = (s: string) => s.replace(/\bCmd\b/g, 'Ctrl');
  return normalize(pressed) === normalize(endSessionShortcut);
}

function isInTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

function showEndSessionConfirm(): void {
  // The dropdown's button asks too, so the one-dialog rule is kept here.
  if (endSessionDialog || !dialogsToClose('end-session', screen.dialogs())) return;
  // Need an active session to end
  if (lastSessionTime === undefined || !lastSessionLimitSeconds || lastSessionLimitSeconds <= 0) return;

  const remaining = Math.max(0, lastSessionLimitSeconds - lastSessionTime);
  if (remaining <= 0) return; // already at boundary

  // Pause playing media and track them for resume on cancel
  const playingMedia: HTMLMediaElement[] = [];
  document.querySelectorAll('video, audio').forEach(el => {
    const media = el as HTMLMediaElement;
    if (!media.paused) {
      media.pause();
      playingMedia.push(media);
    }
  });

  screen.hold('end-session');

  const el = document.createElement('div');
  el.className = 'web-time-end-session-overlay';
  el.style.cssText = `
    ${CSS_RESET}
    position: fixed !important;
    top: 45% !important;
    left: 50% !important;
    transform: translate(-50%, -50%) !important;
    background: #2a2a2a !important;
    padding: 24px !important;
    border-radius: 8px !important;
    box-shadow: 0 6px 32px rgba(0, 0, 0, 0.5) !important;
    z-index: 1000002 !important;
    pointer-events: auto !important;
    width: 350px !important;
    text-align: center !important;
    opacity: 0 !important;
    transition: opacity 0.3s ease !important;
  `;
  // Title, then what happens to the unused time.
  const title = makeEl('div', {
    style: `font-size: 18px; font-weight: 600; color: #eee; margin-bottom: ${END_GAP_PX}px; line-height: 1.3;`,
    text: `End Session ${lastSessionNum ?? ''}?`,
  });

  // The bank, filling with what ending now would save: the reward for
  // stopping, shown at the moment of choosing. The pill's height is held while
  // storage is read, so the dialog doesn't grow under the cursor.
  const dots = makeEl('div', {
    className: 'web-time-end-dots',
    style: 'display: inline-flex; gap: 10px; padding: 8px 11px; border: 2px solid transparent; border-radius: 999px; height: 42px; box-sizing: border-box; vertical-align: top;',
  });
  // What a bank with too little room passes back to the row: one daily dot to
  // the right of the pill, 10px off it as on the gate, so the dots show the
  // whole of what rolls over. One dot however many the day has left, so the
  // dots stay few; the line under them has the day's new total.
  const toRow = makeEl('div', {
    className: 'web-time-end-to-row',
    style: 'display: none; padding: 8px 0 8px 8px; border: 2px solid transparent; height: 42px; box-sizing: border-box; vertical-align: top;',
  });
  // Held at one line's height from the start, so the count arriving from
  // storage doesn't grow the dialog under the cursor.
  const rowLine = makeEl('div', { style: `font-size: 13px; color: #aaa; line-height: 18px; margin-top: ${END_GAP_PX}px;`, text: '\u00a0' });
  const dotsRow = makeEl('div', { style: `margin-bottom: ${END_LINE_GAP_PX}px; min-height: 42px;`, children: [dots, toRow, rowLine] });

  // #ccc, same as the gate's body line: these two dialogs sit in the same flow
  // and their body copy should not step. Clock-style, same formatClock as the
  // timer the number is read against.
  const body = makeEl('div', {
    style: `font-size: 14px; color: #ccc; margin-bottom: ${END_GAP_PX}px; line-height: 1.5;`,
    // Where it goes is the dots' job: the bank, the row or both. The
    // cooldown joins it once the rules are read.
    text: `Save ${formatClock(remaining)}?`,
  });
  // The second reward for stopping, on the same line: the cooldown OK would
  // start, worked out as startCooldown in background.ts does.
  const cooldownAfter = (cfg: { cooldownMinutes?: number } | undefined): number =>
    cooldownSeconds(lastSessionNum ?? 1, Math.max(0, cfg?.cooldownMinutes ?? DEFAULT_COOLDOWN_MIN),
      lastSessionTime! / lastSessionLimitSeconds!);
  const domain = extractDomain(location.href);
  if (domain) {
    browser.storage.local.get([STORAGE.SESSION_BUDGET, STORAGE.SETTINGS]).then((data) => {
      const cfg = data[STORAGE.SETTINGS]?.domains?.[domain];
      const rules = budgetRules(cfg);
      const today = getLocalDateStr(dayResetMinutesOf(data[STORAGE.SETTINGS]?.global));
      const budget = readBudget(data[STORAGE.SESSION_BUDGET]?.[domain], rules, today);
      const lengthS = (cfg?.sessionLimit || 0) * 60;
      const cd = cooldownAfter(cfg);
      if (cd > 0) body.textContent = `Save ${formatClock(remaining)} and go on ${formatClock(cd)} cooldown?`;
      const slots = Math.floor(rules.bankSessions);
      const now = Math.min(slots, budget.bank);
      // With no bank, or a full one, the minutes go back to the day's row, so
      // the row is what fills. A full bank would only say the time is about to
      // be thrown away.
      if (slots <= 0 || lengthS <= 0 || now >= slots) {
        const left = heldAt(budget, rules, today).daily;
        const back = lengthS > 0 ? heldAt(deposit(budget, rules, today, remaining / lengthS), rules, today).daily : left;
        renderGateDots(dots, 'row', left, rules.sessionsPerDay);
        if (back > left) setTimeout(() => renderGateDots(dots, 'row', left, rules.sessionsPerDay, back), 350);
        rowLine.textContent = sessionsChangeLine(left, back);
        if (!(back > left) && cd > 0) {
          // Nothing is saved, but the cooldown is still shorter.
          body.textContent = `Go on ${formatClock(cd)} cooldown?`;
        } else if (!(back > left)) {
          body.style.display = 'none';
          dotsRow.style.marginBottom = `${END_GAP_PX}px`;
        }
        return;
      }
      const deposited = deposit(budget, rules, today, remaining / lengthS);
      const after = Math.min(slots, deposited.bank);
      const rowNow = heldAt(budget, rules, today).daily;
      // A share that rounds to 0 gets no dot, as on the pause screen.
      const back = heldAt(deposited, rules, today).daily - rowNow;
      const rowBack = back >= MIN_START ? back : 0;
      const rowFrom = rowNow - Math.floor(rowNow);
      renderGateDots(dots, 'bank', now, slots);
      const sideTo = rowBack > 0 ? Math.min(1, rowFrom + rowBack) : 0;
      rowLine.textContent = sessionsChangeLine(now, after, true);
      if (rowBack > 0) {
        toRow.style.display = 'inline-flex';
        renderGateDots(toRow, 'row', rowFrom, 1);
        const [banked, left] = bankedAndToday(now, after, rowNow + rowBack);
        rowLine.replaceChildren(banked, ' ', makeEl('span', { style: COUNT_RULE_STYLE }), ' ', left);
      }
      // A moment later, so the slice OK would add visibly fills in.
      setTimeout(() => {
        renderGateDots(dots, 'bank', now, slots, after);
        if (rowBack > 0) renderGateDots(toRow, 'row', rowFrom, 1, sideTo);
      }, 350);
    }).catch(() => {});
  }

  const buttonStyle = `${DIALOG_BUTTON_STYLE} width: ${DIALOG_BUTTON_WIDTH};`;
  const cancelBtn = makeEl('button', {
    className: 'web-time-end-cancel',
    style: `${buttonStyle} background: #3a3a3a; color: #eee;`,
    text: 'Cancel',
  });
  const okBtn = makeEl('button', {
    className: 'web-time-end-ok',
    style: `${buttonStyle} background: ${BLUE}; color: #fff;`,
    text: 'OK',
  });
  const buttonRow = makeEl('div', {
    style: 'display: flex; gap: 8px; justify-content: center;',
    children: [cancelBtn, okBtn],
  });

  el.replaceChildren(title, dotsRow, body, buttonRow);
  dialogRoot!.appendChild(el);
  endSessionDialog = el;
  openDialog(el, title);
  setTimeout(() => { el.style.opacity = '1'; }, 50);
  // Tell background to freeze the timer while the user decides.
  sendToBackground({ type: MSG.END_SESSION_CONFIRM_OPEN });

  const confirmAndClose = (): void => {
    sendToBackground({ type: MSG.END_SESSION_EARLY });
    close(false);
  };

  const close = (resume: boolean = true): void => {
    if (!endSessionDialog || !closeEndSession) return;
    closeEndSession = null;
    document.removeEventListener('keydown', keyHandler, true);
    endSessionDialog.style.opacity = '0';
    screen.release('end-session', resume);
    if (resume) {
      resumeMedia(playingMedia);
    }
    sendToBackground({ type: MSG.END_SESSION_CONFIRM_CLOSE });
    setTimeout(() => {
      endSessionDialog?.parentNode?.removeChild(endSessionDialog);
      endSessionDialog = null;
    }, 300);
  };

  closeEndSession = close;

  const keyHandler = (e: KeyboardEvent): void => {
    if (superseded) return;
    // With focus on one of its buttons, Enter is that button's own click: Enter on Cancel cancels.
    if (e.key === 'Enter' && !focusInDialog()) { e.preventDefault(); e.stopPropagation(); confirmAndClose(); }
    // The shortcut that opened it closes it again, as Cancel.
    if (e.key === 'Escape' || isEndSessionShortcutMatch(e)) { e.preventDefault(); e.stopPropagation(); close(true); }
  };
  document.addEventListener('keydown', keyHandler, true);

  el.querySelector('.web-time-end-cancel')?.addEventListener('click', () => close(true));
  el.querySelector('.web-time-end-ok')?.addEventListener('click', confirmAndClose);
}

// When this tab becomes visible (after being backgrounded/discarded), ask
// background whether this site is at the gate. If the message fails, it means the
// extension was updated and this content script is orphaned — reload the tab
// so it picks up the new version instead of running stale code.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  // Reaching for the background is also the orphan check. The synchronous
  // throw is the usual signal after an extension reload, so both paths
  // (throw and rejection) have to lead to the same recovery.
  if (!sendToBackground({ type: MSG.REQUEST_GATE_STATE })) {
    recoverFromOrphan();
  }
});

/**
 * This content script belongs to an extension version that no longer exists.
 *
 * We do NOT reload the tab. Reloading looks like the repair — a fresh script
 * gets a live bridge — but the new page's script can be orphaned just as
 * easily (extension disabled, still reloading, being removed), and then it
 * reloads again. Across every open tab simultaneously that is an infinite
 * reload loop, which is enough to hang or crash the browser.
 *
 * So we degrade quietly instead: take the timer down, stop talking to a
 * background that isn't there. The tab recovers on the user's own next reload,
 * which costs them one keystroke and can't run away.
 *
 * Logged through log() rather than console.warn deliberately. Chrome collects
 * anything a content script writes to warn/error and shows it as "Errors" on the
 * extension card — so reloading the extension lit up the card with one entry per
 * open tab, all of them describing the reload the user had just performed. This
 * is an expected consequence of reloading, not a fault, and it must not look
 * like one.
 */
function recoverFromOrphan(): void {
  if (orphaned) return;   // report once, not on every visibilitychange
  orphaned = true;
  setTimerVisible(false);
  log('Extension was reloaded or updated; this tab is orphaned until it reloads.');
}

// Entering fullscreen puts the video at the FRONT of the top layer, above
// anything we promoted earlier — including the timer, whose only showPopover()
// happens at page load. Re-promote what's currently up, back-to-front, so the
// layering ends up the same as it is outside fullscreen.
document.addEventListener('fullscreenchange', () => {
  if (windDownOverlay && windDownOverlay.style.visibility === 'visible') {
    promoteToTopLayer(windDownOverlay);
  }
  if (blurOverlay && blurOverlay.style.visibility === 'visible') {
    promoteToTopLayer(blurOverlay);
    // The fullscreen element may be a different <video> than the one we blurred,
    // or the site's player may have reset our inline filter on transition.
    blurPageVideos();
  }
  // Always last: the timer sits above everything, and is the surface that's
  // otherwise missing for the whole fullscreen session.
  promoteToTopLayer(timerElement);
});

// The background injects this script into open tabs on every worker start, so a
// tab can hold an older live copy. init() clears that copy's UI, and this event
// tells the copy itself to stand down: left listening, it still opened its own
// unseen end-session dialog on the shortcut, and its Enter handler ended the
// session while the user was answering the visible one.
const SUPERSEDED_EVENT = 'web-time-superseded';
let superseded = false;
document.dispatchEvent(new Event(SUPERSEDED_EVENT));
document.addEventListener(SUPERSEDED_EVENT, () => {
  superseded = true;
  blockKeyboard(false);
});

document.addEventListener('keydown', (e) => {
  if (superseded) return;
  if (!isEndSessionShortcutMatch(e)) return;
  // Don't fire while another intervention is up
  if (screen.dialogs().length) return;
  // Don't fire while typing in a text input — too many in-app shortcut conflicts
  if (isInTextInput(e.target)) return;
  e.preventDefault();
  e.stopPropagation();
  showEndSessionConfirm();
}, true);

function handleIncomingMessage(
  message: ExtensionMessage,
  _sender: chrome.runtime.MessageSender,
  _sendResponse: (response?: unknown) => void
): void {
  if (superseded) return;
  if (message.type === MSG.TIME_UPDATE) {
    lastDailyTime = message.time;
    lastSessionTime = message.sessionTime;
    lastSessionLimitSeconds = message.sessionLimitSeconds;
    lastSessionNum = message.sessionNum;
    // Marks that a real value has arrived, which is what lets the timer show at
    // all. Not used for arithmetic any more — the background sends the number.
    receivedAt = Date.now();
    // Note: don't touch peekingDaily here — a peek is a deliberate, time-boxed
    // user action. updateTimerText() falls back to daily on its own when session
    // data is unavailable for this tab (e.g. domain has no session limit, or
    // another domain is currently active so background sends shared updates).
    syncWindDownToTimer();
    if (timerText) {
      updateTimerText();
    } else {
      console.error("Timer text element not found when trying to update time!");
    }
  } else if (message.type === MSG.SHOW_END_SESSION_CONFIRM) {
    // Popup's "End session early" button routes here (via background) so an
    // accidental click shows the same recoverable confirmation as the shortcut.
    showEndSessionConfirm();
  } else if (message.type === MSG.NUDGE) {
    showNudge();
  } else if (message.type === MSG.SHOW_AVERAGE_POPUP) {
    showAveragePopup(message.minutesLeft, message.averageMinutes, message.stats);
  } else if (message.type === MSG.SHOW_GATE) {
    showGate(message);
  } else if (message.type === MSG.HIDE_GATE) {
    hideGate();
  } else if (message.type === MSG.SHOW_WIND_DOWN) {
    showWindDown();
  } else if (message.type === MSG.HIDE_WIND_DOWN) {
    hideWindDown();
  }
}

// Minimum gap between USER_ACTIVE messages. mousemove alone fires hundreds of
// times a second, and every message is work for the background.
//
// The background only compares the timestamp against its inactivity threshold
// (30s by default), so once every 5s carries the same information at a fraction
// of the traffic.
const ACTIVITY_PING_INTERVAL_MS = 5000;
let lastActivityPing = 0;

// Set once the extension context is known to be dead. The local tick checks it
// so an orphaned script stops rendering a number it can no longer verify,
// rather than freezing a stale one on screen forever.
let orphaned = false;

/**
 * Send to the background, tolerating an orphaned content script.
 *
 * After the extension reloads or updates, scripts injected by the OLD version
 * keep running in already-open tabs with a dead browser.* bridge. Calls then
 * fail with "Extension context invalidated" — and crucially they throw
 * SYNCHRONOUSLY, before any promise exists, so a trailing .catch() never runs.
 * That's what surfaced as uncaught errors on the extension card.
 *
 * Returns false when the context is gone, so callers can skip follow-up work.
 */
function sendToBackground(message: object): boolean {
  try {
    const p = browser.runtime.sendMessage(message);
    // Firefox returns a promise; Chrome may too. Swallow async failures the
    // same way — a dead background is not something a page can act on.
    if (p && typeof p.catch === 'function') p.catch(() => {});
    return true;
  } catch {
    recoverFromOrphan();
    return false;
  }
}

function updateActivityState(): void {
  const now = Date.now();
  if (now - lastActivityPing < ACTIVITY_PING_INTERVAL_MS) return;
  lastActivityPing = now;
  sendToBackground({ type: MSG.USER_ACTIVE });
}

// passive: these never preventDefault, and saying so keeps scroll off the
// main thread on the sites where it matters most.
document.addEventListener("scroll", updateActivityState, { passive: true });
document.addEventListener("keydown", updateActivityState, { passive: true });
document.addEventListener("mousemove", updateActivityState, { passive: true });

function init(): void {
  log("initTimer()");

  // Clear out any UI left behind by a previous content-script instance. On an
  // extension upgrade/reinstall the new script is injected into already-open
  // tabs while the old script's nodes are still in the DOM — without this we'd
  // append duplicates (e.g. two timers stacked top-right).
  document
    .querySelectorAll('.web-time-timer, .web-time-blur-overlay, .web-time-wind-down-overlay')
    .forEach(el => el.remove());

  createTimerElement();
  createBlurOverlay();
  createWindDownOverlay();
  // Registering listeners touches the same bridge, so it throws too when a
  // previous-version script is re-running against a dead context.
  try {
    browser.runtime.onMessage.addListener(handleIncomingMessage);

    // React to settings changes (currently just the end-session shortcut).
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[STORAGE.SETTINGS]) {
        const newSettings = changes[STORAGE.SETTINGS].newValue;
        const sc = newSettings?.global?.endSessionShortcut;
        // null = explicitly disabled, undefined = use default
        endSessionShortcut = sc === null ? '' : (sc || 'Ctrl+E');
      }
    });
  } catch {
    recoverFromOrphan();
  }

  // Start hidden: nothing has been received yet, so there is no number we can
  // stand behind. The first TIME_UPDATE slides it in.
  setTimerVisible(false);
  startLocalTick();

  // Load the end-session shortcut from settings. Wrapped because storage is
  // part of the same bridge that dies with an orphaned context; the default
  // shortcut is a fine fallback.
  try {
    browser.storage.local.get(STORAGE.SETTINGS).then(data => {
      const sc = data[STORAGE.SETTINGS]?.global?.endSessionShortcut;
      endSessionShortcut = sc === null ? '' : (sc || 'Ctrl+E');
    }).catch(() => {});
  } catch {
    recoverFromOrphan();
  }

  if (sendToBackground({ type: MSG.CONTENT_SCRIPT_READY })) {
    log("Sent CONTENT_SCRIPT_READY message to background.");
  }
}

init();
