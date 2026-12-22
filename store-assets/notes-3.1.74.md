# 3.1.74: submission notes

The upload that replaces 3.1.33 on both stores, where it was live on 2026-12-22.
Upload it even if 3.1.69 is still in review.

## The new icon

A new version may not change the icon on a store's page, so look at both pages'
listings and, where the hourglass is still there, upload `extension/images/icon128.png`:
the icon on Firefox's Edit Product Page, and the store icon on Chrome's Store listing tab.

## Release notes

Since 3.1.33:

```
- New name: WebTime - Session Based Time Tracker.
- New icon: a session dot, partly used.
- Session rules show what a day holds and how far it can swing with the bank: "2h 40m a day [1h 20m min, 4h max]".
- Clearer hints for session length and cooldown, including the day's later cooldowns.
- Ending early asks once, in one line: what you'd save and the cooldown it starts.
- The pause screen fades out when the start countdown reaches zero.
- A session's time is measured on its own site, so time on other sites doesn't count against it.
- Changing the day-reset time no longer loses the time of a session that's running.
- Banked sessions are purple. When ending early fills the bank, a blue dot shows what goes back to today, with the day's new count beside it.
- Session counts round to the nearest tenth.
- On the pause screen, what's left of today has its own count beside its dot, apart from the banked sessions.
- Pressing Start or Cancel no longer shifts the pause screen's dots and text.
- A site's own styles no longer change how the pause screen, the dialogs or the timer look.
- Accessibility: the dropdown's controls have names for screen readers, the on-page dialogs work from the keyboard, and the dialog colours meet WCAG AA contrast.
```

## Notes to reviewer

```
Source code: web_time-3.1.74-source.zip holds only what the build reads, from the v3.1.74 tag (github.com/andres-al-campos/WebTime/releases/tag/v3.1.74). BUILD.md in it says how to rebuild; the result matches the uploaded package byte for byte. The extension's own code is TypeScript in src/, bundled with esbuild and not minified; only constant-folding is on for the background script.

Third-party code: popup/chart.min.js is Chart.js 4.4.9, unmodified (chart.umd.js as served by jsDelivr, which adds the header comment).

offscreen.html and dist/offscreen.js are for the Chrome build, which shares this source. Firefox never loads them: nothing in the Firefox manifest or background script references them.

Permissions:
- tabs and <all_urls>: the content script shows the small timer and the pause screen on the pages the user browses, and time is tracked per site.
- storage: settings and usage history, kept locally.
- alarms: session ends and the daily reset.
- idle: stops the clock when the user is away or the screen locks.

No data leaves the browser, there are no network requests, and no remote code is loaded.

To test: open any site, click the toolbar icon, and turn on Session rules. Set the session length to 1 minute. The page blurs behind a pause screen; click Start Session, and after a minute the session ends and the pause screen returns with a cooldown.
```

## Chrome Web Store

Upload `artifacts/web_time-chrome-3.1.74.zip` (the live listing is on 3.1.33).
The listing's title comes from the manifest name, now "WebTime - Session Based
Time Tracker".
The store has no release notes or source upload. Description: the same as
Firefox, from `listing.md`. Screenshots: the five in `store-assets/screenshots/`;
Chrome shows no captions.

### Single purpose

```
WebTime tracks how long you spend on each website and lets you limit a site to sessions you start on purpose, with a cooldown between them.
```

### Permission justifications

tabs:
```
To know which site the active tab is on, so time is counted for that site and the dropdown opens on it.
```

Host permission (<all_urls>):
```
The content script draws the small on-page timer and the pause screen on the sites the user browses, and pauses media there when a session ends. Time is tracked per site, on any site the user visits.
```

storage:
```
Saves the user's settings and daily usage history locally. Nothing is synced or sent anywhere.
```

alarms:
```
Wakes the extension to end a session on time and show its nudges and wind-down, and to save usage once a minute, even when Chrome has stopped the service worker.
```

idle:
```
Stops counting time when the user is away from the computer or the screen is locked.
```

offscreen:
```
An offscreen document holds a message port open so the service worker stays running and the usage timer keeps counting in real time. It has no UI and does nothing else.
```

scripting:
```
Re-injects the content script into tabs that were already open when the extension was installed or updated, so the timer works there without reloading the page.
```

Remote code: No. Data usage: collects nothing; tick none of the data types, and
tick the three certifications (no selling, no unrelated use, no creditworthiness).
