# 3.1.33 submission notes

For the Firefox upload of 3.1.33. The last version on AMO was 2.5.0.

## Release notes

```
A big update since 2.5.0: browsing now runs in sessions you start on purpose.

Sessions
- Sites with session rules wait behind a gate: the page blurs and media pauses until you start a session.
- Set a session length, sessions per day and a base cooldown for each site.
- Cooldowns grow a little through the day. End a session early (Ctrl+E) and the wait is shorter.
- Unused time is saved in a bank that never expires, and is spent once the day's sessions are used up.
- Dots on the gate and in the popup show every session you have, used and banked.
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
Source code: web_time-3.1.33-source.zip is the repository at the v3.1.33 tag (also at github.com/andres-al-campos/WebTime/releases/tag/v3.1.33).

The extension's own code is TypeScript in src/, bundled with esbuild. To rebuild the package:
  Node 22, npm 10
  npm ci
  WEBTIME_DEBUG=0 npm run build
The files in extension/dist/ then match the uploaded package byte for byte. The bundles are not minified; only constant-folding is on for the background script.

Third-party code: popup/chart.min.js is Chart.js 4.4.9, unmodified (chart.umd.js as served by jsDelivr, which adds the header comment).

offscreen.html and dist/offscreen.js are for the Chrome build, which shares this source. Firefox never loads them: nothing in the Firefox manifest or background script references them.

Permissions:
- tabs and <all_urls>: the content script shows the small timer and the session gate on the pages the user browses, and time is tracked per site.
- storage: settings and usage history, kept locally.
- alarms: session ends and the daily reset.
- idle: stops the clock when the user is away or the screen locks.

No data leaves the browser, there are no network requests, and no remote code is loaded.

To test: open any site, click the toolbar icon, and turn on Session rules. Set the session length to 1 minute. The page blurs behind a gate; click Start Session, and after a minute the session ends and the gate returns with a cooldown.
```
