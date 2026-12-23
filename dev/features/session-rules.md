# Session rules

Updated 2026-12-22 23:31, at 3.1.74.

Per-site limits. Turn them on for a site and browsing it runs in sessions,
each started at the [pause screen](sessions.md).

## Sub-features

- On/off toggle per site. Off means tracking only.
- Session length: 1–240 min (default 40). Its ⓘ: "Site goes on cooldown after this long. End early to roll over unused time and shorten the cooldown."
- Base cooldown: 0–60 min in one box of minutes and seconds ("5m 15s"; default
  5m 0s; 0 shows "None"). The arrows step 10 seconds, and any second can be typed
  ("5:15", "5m 15s", or "5" for minutes). It's the first cooldown between sessions; later ones grow by √n (see [sessions](sessions.md)). Its ⓘ is worked out
  when it opens: "Each cooldown gets longer than the last:" and below it, on a line of
  its own, the cooldowns after the first (the first is the box's value) in m:ss and
  brackets, "(7:04, 8:40, 10:00, …)": one per session the day can hold (sessions per
  day plus the bank), as many as fit on that line, with "…" when some are left out.
  A base of 0 reads "No cooldown between sessions."
- Sessions per day: 1–8 (default 4), also the dots on the pause screen. The row is full again at each day reset. Its ⓘ: "Refills this many at the start of the day. Unused time goes to your banked sessions."
- Banked sessions: 0–7 (default 2), both capped at what the pause screen's card holds in one row; a value saved above a cap reads as the cap. Each stepper's ⓘ opens its hint just above it when the pointer rests on it for 150 ms, and closes it on leaving; a click opens it too and keeps it open until a click elsewhere or Escape. The hint is kept inside the card's content edges and at most two lines; this one: "Used when you run out of daily sessions. They never expire, but only refill with unused time." Nothing says what a full bank loses: the number is its size. Sessions left when the day resets and minutes an early end leaves are saved here; a full
  bank takes no more, and an early end's minutes then go back to the day's row. Stored as `bankSessions`; a `maxSessions` stored
  before it is read as the bank above the day.
- Under the steppers, the time a day holds (the expected average) and how far days
  swing around it by the bank: "2h 40m a day [1h 20m min, 4h max]". Min is the row
  less the bank (the day that refills an empty bank, never below 0), max the row plus
  a full bank. The bracket is dim, min faintly tinted blue and max amber (cool low, warm high); it's left
  out when the bank is 0. Updated as the steppers change.
- Every change saves immediately and applies to a running session: shrinking
  the length past the time already used ends the session on the spot.
- Turning rules on puts the site's tabs behind the pause screen. Turning them off
  suspends a running session and lifts the pause screen; turning them back on resumes
  that session. What the site holds is untouched by the toggle.

## How to get to it

Dropdown → site view → "Session rules" card (today only; hidden on past days).

## Driving it

`npm run drive -- session-rules` (~25s): opens the dropdown for `localhost`,
clicks the toggle, steps and types the base cooldown, hovers each ⓘ and checks its hint
stays inside the card in two lines or fewer and closes when the pointer leaves, then checks a clicked hint stays open until Escape, types 8 sessions a day and a bank of 7 and checks the cooldown hint puts the cooldowns that fit on a line of their own, ending in "…)" (`DRIVE_SHOTS=dir` saves a screenshot of
each), starts a session at the pause screen that appears, and checks the saved settings and
the page timer.

`npm run drive -- old-settings` (~5s): seeds a site as 2.8.2 stored it and checks it
gets the default counts.

Last driven: 2026-12-02, Chrome headless. Saved 40-minute sessions; the base
cooldown went 5m 0s → 5m 15s on ▲ → 1m 40s typed as 1:40, saved as 100 seconds; after
the pause screen the page timer read `⏱ 39:57`. The other steppers were not driven.

## Calls

- 2026-12-12 14:20, 3.1.33. **The cooldown hint lists each cooldown, not a day's total.** Cooldowns grow so
  that each next session feels less worth starting; a total hides the growth, and
  the list shows it. Applies *The dots show the whole ledger*.

## Gotchas

- These are per-site settings stored with the globals; the gear's Settings
  sheet is global-only and doesn't show them.
- Changing sessions per day takes effect at once: the row is stored as how many
  were used today, so lowering it and raising it again gives the same row back.
- A length change is applied by comparing the running session's length with
  the settings, not with the previous settings. Remembering the previous ones
  lost the first change after every worker start. The wind-down drive raises
  the length mid-session and catches this.
