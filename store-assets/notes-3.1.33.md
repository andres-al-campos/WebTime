# 3.1.33 submission notes

For the Firefox upload of 3.1.33. The last version on AMO was 2.5.0.

## Release notes

```
A big update since 2.5.0: browsing now runs in sessions you start on purpose.

Sessions
- Sites with session rules show a pause screen: the page blurs and media pauses until you start a session.
- Set a session length, sessions per day and a base cooldown for each site.
- Cooldowns grow a little through the day. End a session early (Ctrl+E) and the wait is shorter.
- Unused time is saved in a bank that never expires, and is spent once the day's sessions are used up.
- Dots on the pause screen and in the popup show every session you have, used and banked.
- Optional start countdown and a question of your own before each session.
- Nudges and a one-minute wind-down instead of a sudden cut-off.

Charts and history
- Click a past day to see each session, and whether you finished it or ended it early.
- The all-sites chart gets the same 7-day average legend as the site chart.

Settings
- Settings save as you change them.
- The day can reset at any hour and minute.
- See how much is stored and export all your data as JSON.
- Pick your own end-session shortcut.
- Hover the ⓘ beside a setting to see what it does.

Tracking
- Time only counts while the browser is in front and you're on the tab, and keeps counting while a video plays.
- Blur and dialogs now cover fullscreen and high-layer video players.
- Many fixes to the day reset, the on-page timer and the popup.
```

## Notes to reviewer

```
Source code: web_time-3.1.33-source.zip holds only what the build reads, from the v3.1.33 tag (github.com/andres-al-campos/WebTime/releases/tag/v3.1.33). BUILD.md in it says how to rebuild; the result matches the uploaded package byte for byte. The extension's own code is TypeScript in src/, bundled with esbuild and not minified; only constant-folding is on for the background script.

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

Upload `artifacts/web_time-chrome-3.1.33.zip` (the live listing is on 2.10.0).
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
To know which site the active tab is on, so time is counted for that site and the popup opens on it.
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
