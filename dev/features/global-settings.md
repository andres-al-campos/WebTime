# Global settings

Updated 2026-12-27 23:44, at 3.1.74.

Settings that apply to every site.

## Sub-features

The steppers sit two to a row (day reset and start countdown, inactivity and
chart scale); nudges, the shortcut, the question and your data take a full
row each.

- Day resets at: a stepper like the others, showing HH:MM. The arrows step 5
  minutes and come round past midnight; any minute can be typed ("7",
  "7:30", "730"). Default midnight. It
  decides which day time is counted under and when each site's row of sessions
  is full again.
- Inactivity: 5–600s in 5s steps (default 30). How long after your last input
  a silent tab stops counting.
- Chart scale: 0.3–1.0 (default 1.0). Compresses tall bars so short days stay
  visible.
- Start countdown: 0–60s in 1s steps (default 3). How long the pause screen counts
  down after OK before the session starts; 0 starts it at once. Read when the
  pause screen is shown, so an open pause screen keeps the old value.
- Ask before starting: the pause screen's title during that countdown, up to 30
  characters so it stays on one line; a longer one saved earlier is cut to that. Blank asks "Are you sure?".
- Nudges per session: 0–10 (default 1; 0 shows "Off"). See [nudges](nudges.md).
- End session shortcut: click the field and press a combo; × disables it.
  Default Ctrl+E.
- "Your data" row: see [your-data.md](your-data.md).
- There is no Save button: each change saves itself, like the session rules, so
  closing the dropdown loses nothing. Each Chart scale step moves the bars to their
  new heights in the chart already drawn, without rebuilding it. Every
  setting fits with no scroll bar.

## How to get to it

Dropdown → gear icon (top right). The sheet slides over the right half; the gear
turns and lights blue while it is open, and closes it again. Clicking the chart leaves it open.

## Driving it

`npm run drive -- dropdown-settings` also covers its edge cases.

Preconditions: `./build.sh`.

1. Open the dropdown, click the gear, change Inactivity.
2. Expected: `webTimeSettings.global.inactivityTimeoutS` in storage holds the
   new value.

`npm run drive -- global-settings` (~5s): steps Chart scale and Start
countdown down, types a start question, and checks storage holds them and
the untouched Inactivity value, that the site chart took the new scale without
being rebuilt, that the panel doesn't scroll, that the gear is symmetric at its
real size, closed and open, and that closing
the dropdown right after a change keeps it. `npm run drive -- daily-row` checks the pause screen asks
the question that was set.

Last driven: 2026-12-17, Chrome headless. Saved `scalingPower: 0.95` and kept
the site chart,
`startCountdownS: 2` and `startQuestion: "Worth it?"`, `inactivityTimeoutS` kept,
and the pause screen asked "Worth it?". `npm run drive -- instant-start`
drives a pause screen with the countdown at 0.

## Gotchas

- A day reset that would move "today" waits a second after the last click, or for
  the sheet or dropdown to close: each click saved, stepping past the current time
  would end the day. Closing the real dropdown inside that second is untested;
  the drive closes the dropdown's page.
- Changing the reset time can move "today" immediately. It goes through the
  same rollover as the day reset, so a running session ends and is recorded on
  the day that ends. A move onto a day that already has time keeps that time.
  `npm run drive -- reset-change` (~15s) runs a session, moves the reset past
  now, and checks the session is recorded and the day keeps its seconds.
- Stored as `dayResetTime` (the hour) plus `dayResetMinute`, so settings saved
  when it was an hour alone read the same.

## Calls

- 2026-12-23 19:13, 3.1.74. **The open settings button is solid blue.** It has to catch the eye as the
  thing that opened settings and closes them again, so the whole button fills while the gear
  stays a white outline. A filled gear on a dark button didn't stand out enough.
