# WebTime

Someone who wants to browse less than they do in the moment comes here to set
limits while calm, and to have those limits kept when they want more.

A browser extension that tracks time per site and runs each site in sessions.
Ships on Firefox (MV2) and Chrome (MV3) from one source.

## States

The moments the seed's tension passes through. Each state says what the person
wants then, and so what the screen should do. A feature file names the states
it meets, and a Principle says how to act across them.

- **Setting the rules.** Opening the dropdown to change session rules or
  global settings. Calm, and optimistic about later. Show what a choice adds
  up to over a day, in one line each.
- **Choosing to start.** Pulled toward the site, and still able to stop. Slow
  them down, and show what starting costs (the pause screen).
- **Absorbed.** Not thinking about time. Stay out of the way, then interrupt
  briefly and before the end, so the end isn't a surprise (on-page timer,
  nudges, wind-down, 7-day average popup).
- **Thinking of stopping.** Not decided yet: Ctrl+E opens the end-session
  popup to check what ending would save and what cooldown it starts. Show both
  as plain facts, and keep cancelling as easy as confirming.
- **Told no, for now.** Wants more and has to wait. Say how long, and leave
  nothing to argue with (the cooldown on the pause screen).
- **Told no, for today.** The same, with nothing left to try. State it as a
  fact: no cheering, no comfort, no blame (the final pause screen).
- **Reviewing past days.** Looking at the daily usage charts in the dropdown:
  past days' bars and the 7-day moving averages, to see whether usage is going
  down. Calm, and curious. Plain numbers, no grade.

## Build

`./build.sh` is the entry point. It typechecks, tests, and refreshes both
loadable dirs: `extension/` (Firefox) and `dist-chrome/` (Chrome). Never build
only one.

A dev build also writes `artifacts/local/web_time.zip`, the Firefox zip under
the next patch number of its minor version (2.10.1, 2.10.2…), for the Firefox the developer works in (one that takes unsigned
add-ons, named by `WEBTIME_FIREFOX` in the gitignored `.env.local`).
A policy in that Firefox's macOS preferences points at the zip, so it installs
the build on its next start; `./build.sh install` restarts it now and waits for
the profile to report the new version. Release builds never write the zip;
`release.sh` takes the next patch number after the last dev build and commits
it to the manifest, so a number names one build and only goes up, like Claude
Code's 2.1.310.
Plain `./build.sh` never restarts the browser: sessions run it often and it
would close the owner's windows each time. This is a dev-loop tool, so it stays
out of the README; `scripts/install-local.mjs` has the setup and the mechanics.

Debug logging is on for `./build.sh` and off for `release.sh`
(`WEBTIME_DEBUG=0`), substituted by esbuild rather than edited by hand.

## Architecture

Functional core, imperative shell. Decisions and arithmetic are pure modules in
`src/shared/`, tested without a browser. Effects — messaging, storage, alarms,
tickers — live in `src/background.ts`.

- `time-clock.ts` — timestamp accounting (`banked` + `runningSince`). Not tick
  counting: an MV3 worker dies mid-count and a tick that never fires is time
  silently lost.
- `clock-gates.ts` — whether time should be accruing. **Ordering is
  load-bearing** and has broken three times; it is tested for that reason.
- `session-model.ts` — session lifecycle arithmetic, nudge times, wake schedules.
- `session-budget.ts` — how many sessions a site holds each day, what a start
  uses, and what reaches the bank.
- `session-cooldowns.ts` — how long the cooldown after each session lasts.
- `interventions.ts` — which intervention is due (limit reached, nudge).

`background.ts` is the shell: listeners, dispatch, and the state the gates read.

## What actually breaks here

Both real regressions in the Chrome port were **callers bypassing correct
logic**, not wrong logic. Unit tests structurally cannot see this.

- A cached engagement flag recomputed only on tab/focus events, so it decayed
  to false during silent video playback.
- `handleTimerState` calling `startTimer`/`stopTimer` off engagement alone while
  `shouldClockRun()` was the real gate — two deciders that disagreed.

So: when a condition exists in more than one place, that is the bug. Route every
start/stop through `syncClock()`, which asks `shouldClockRun()`.

Chrome's keep-alive hides this class of bug by re-deriving state constantly.
Firefox's persistent background does not. **Test both.**

## Naming

**Clock** is the time accrual (`clockStart`/`clockStop`, the gates). **Timer**
is the on-page display and its once-a-second refresh (`startTimer`). The owner
says "timer" for both; ask which one when it matters.

**Pause screen** is the blurred page with the Start Session button, in the docs
and anything a user reads: "block screen" is the common word, but it scolds. The
code still calls it the gate (`renderGate`, `SHOW_GATE`, the `gate` phase). The
**clock gates** in `clock-gates.ts` are a different thing: the ordered checks
on whether time counts, one of which is the pause screen being up.

**Dropdown** is the panel the toolbar icon opens (charts, site view, settings),
in the docs and anything a user reads; the owner says dropdown, and "popup" is
taken by the on-page dialogs (the 7-day average popup, the end-session popup).
The code still calls it the popup (`src/popup/`, `popup.html`, `--popup`).

`ensure*` means idempotent-with-effects (`ensureKeepAlive`, `ensureHeartbeat`).
A plain `get*` must not persist or schedule.

Sessions were once started by `getOrStartSession`, which read as a getter
while it persisted state and re-armed the alarm schedule. That name caused a
real reordering bug during refactoring. A session now begins only in
`beginSession`, when the user starts one at the pause screen.

## Before renaming anything

Check whether the identifier crosses a serialization boundary — message `type`
strings, `storage.local` keys, alarm names. Those are string-matched at runtime
and TypeScript cannot follow them.

To prove a rename is behavior-preserving: rebuild, substitute the old name back
into the emitted bundle, and diff against the previous build. Byte-identical
means identifier-only.

`src/shared/protocol.ts` holds every such string as a named constant (`MSG`,
`STORAGE`, `ALARM`, `PORT`), so "is this serialized?" has one answer and a
rename is a compile error where it was missed. The values there are the wire
format and the on-disk keys: change a key and existing users' data is orphaned.

## Tests

`npm test` (node:test). Pure modules are bundled by esbuild and imported.

Test files bundle sources *without* esbuild's `define`, so anything reading
`__WEBTIME_DEBUG__` needs the `typeof` guard in `utils.ts`.

A test earns its place if it fails when the behavior breaks and still passes
when only the code's shape changes. So check what a person can see in a drive
(`scripts/drive/`), and use `npm test` for rules and arithmetic. A test that
reads the source is for what a drive can't reach, like a write order that only
loses data at a day's end, or a rule forbidding something everywhere.

**Always verify a new test fails when the code is broken.** Two tests written in
one session were green and useless until checked.

## Refactoring

Name the unnamed concepts first, then read the tension. Both bugs above existed
because a concept had no name: "whether the clock should run" was scattered
conditions until it became `clock-gates.ts`.

More small well-named files beats fewer big ones. In one file, drift between two
functions is invisible — there is no boundary for it to violate. The friction of
a boundary is the signal, not the cost.

A file being large is not itself a reason to split it. Extract when there is a
decision worth testing or a bug worth pinning. `checkWindDown` was left alone:
its arithmetic is already pure in `windDownState` and what remains is a
three-line edge flag.

## Principles

How WebTime ought to be, so a session can decide a case nobody has met yet.
Each earns its place by deciding Calls, which end by naming the principle they
apply. Listed in the order they were written; when two disagree on a case, the
owner decides and the winner moves up. The hook in `dev/hooks/` starts each with
the time and version it was made or reworded at.

- 2026-11-24 16:07, 2.10.0. **It doesn't scold.** WebTime is grading your own browsing, so it never uses
  alarm colours, nudges are brief, and stopping early is rewarded, not
  punished. Why: punishment builds the frustration that ends in an uninstall,
  so the app rewards doing well instead of penalising doing badly.
- 2026-12-06 19:38, 3.1.33. **Saving pays later.** Time you don't use is kept for later:
  every unspent minute fills the bank, from an early end, a session the reset
  cuts off, or sessions left when the day resets, and a setting lowered then
  raised gives back what it hid. The bank is a backup, spent last and never
  expiring, so the pause screen shows it only once the day's row is used up. Why, in the owner's words: "you get rewarded for being frugal with
  time, then you use that time at a later time", and "humans like to see
  number go up". The opposite is use-it-or-lose-it, which starts only at the
  day reset once the bank is full, so saving can't turn into endless hoarding.
- 2026-12-04 13:52, 3.1.1. **The dots show the whole ledger.** Every fraction of a session that counts
  is drawn where it really is, and whatever a start or an end would move is
  shown moving, so each one looks like what it costs. Why: a hidden amount
  makes a session's cost feel arbitrary, and what you can see you can budget.
- 2026-12-19 15:29, 3.1.33. **Nudge, don't block.** The next session is always a little less tempting than
  the last, without being refused: counted in sessions, not spendable minutes;
  each cooldown a little longer; each day opening at the pause screen. Why: a
  hard no is something to argue with, and a small nudge changes the choice
  without a fight. The opposite is a hard cap shown in plain minutes.

## Calls

Look-and-feel calls about the icon, the popup or the on-page dialogs as a whole,
with the owner's why. A call about one feature goes in its file.

- 2026-12-23 18:44, 3.1.74. **The icon is a session dot, partly used.** It shows the pause screen's own dot in
  the main blue, brighter than those circles since it sits on the browser's toolbar, and in the light blue while the dropdown is open, so the
  browser's highlight on the button doesn't wash it out. It still looks like
  a clock, the sign for time everyone knows. The toolbar draws it at 16 px, so the dot fills
  the whole icon, with no square behind it and the used part see-through: a stopwatch around
  the pie was installed and taken back because it left the pie too tiny. `dev/icon/draw.py`
  draws every size. Applies *Set looks in the design system*.
- 2026-10-12 13:19, 2.10.0. **Sizes by context.** The popup has two control contexts. Bars
  (topbar, storage banner) take `--control-h-sm` and `--radius-control-sm`.
  Cards and the settings sheet take `--control-h` and `--radius-control`, the
  field height, so a button beside an input lines up. Steppers stay 32px: they
  sit two-up inside cards. The on-page dialogs are their own context with
  their own greys. Applies *Set looks in the design system*.
- 2026-10-12 12:43, 2.10.0. **On-page dialog headings are Title Case.** "Title case
  looks a bit neater." Captions inside the popup stay sentence case.

## Feature map

`dev/features/` lists what a user can do and how to drive it. Read its README
before adding or changing a feature.
