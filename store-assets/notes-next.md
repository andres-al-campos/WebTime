# Next release: submission notes

For the next store upload, which replaces 3.1.33 on both stores, the first
release under the new name. release.sh picks the version (the next patch after
every dev build) and prints it; put it where these notes say VERSION, then
rename this file notes-VERSION.md. Upload it even if 3.1.33 is still in review.
3.1.60 was built but never uploaded.

## Release notes

If 3.1.33 never went live on AMO (the last live version is then 2.5.0), paste
both blocks; if it did, only the second.

```
A big update since 2.5.0: browsing now runs in sessions you start on purpose.

Sessions
- Sites with session rules show a pause screen: the page blurs and media pauses until you start a session.
- Set a session length, sessions per day and a base cooldown for each site.
- Cooldowns grow a little through the day. End a session early (Ctrl+E) and the wait is shorter.
- Unused time is saved in a bank that never expires, and is spent once the day's sessions are used up.
- Dots on the pause screen and in the dropdown show every session you have, used and banked.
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
- Many fixes to the day reset, the on-page timer and the dropdown.
- Screen-reader names, keyboard-friendly dialogs and WCAG AA contrast.
```

Since 3.1.33:

```
- New name: WebTime - Session Based Time Tracker.
- Session rules show what a day holds and how far it can swing with the bank: "2h 40m a day [1h 20m min, 4h max]".
- Clearer hints for session length and cooldown, including the day's later cooldowns.
- Ending early asks once, in one line: what you'd save and the cooldown it starts.
- The pause screen fades out when the start countdown reaches zero.
- A session's time is measured on its own site, so time on other sites doesn't count against it.
- Changing the day-reset time no longer loses the time of a session that's running.
- Banked sessions are purple. When ending early fills the bank, a blue dot shows what goes back to today, with the day's new count beside it.
- Session counts round to the nearest tenth.
- A site's own styles no longer change how the pause screen, the dialogs or the timer look.
- Accessibility: the dropdown's controls have names for screen readers, the on-page dialogs work from the keyboard, and the dialog colours meet WCAG AA contrast.
```

## Notes to reviewer

```
Source code: web_time-VERSION-source.zip holds only what the build reads, from the vVERSION tag (github.com/andres-al-campos/WebTime/releases/tag/vVERSION). BUILD.md in it says how to rebuild; the result matches the uploaded package byte for byte. The extension's own code is TypeScript in src/, bundled with esbuild and not minified; only constant-folding is on for the background script.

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

Upload `artifacts/web_time-chrome-VERSION.zip` (the live listing is on 2.10.0).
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
