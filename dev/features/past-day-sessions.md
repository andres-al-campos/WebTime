# Past-day sessions

Updated 2026-12-26 14:04, at 3.1.74.

Look back at how a past day's sessions went on a site.

## Sub-features

- One card per finished session, oldest first: time used / session length, a
  "completed", "ended early" or "day ended" tag, a fill bar and the running total. A
  session recorded while cooldowns existed also shows the cooldown it cost
  (`1:30 × 3 = 4:30`).
- "No sessions recorded on this day." for days with time but no sessions,
  including every day before session history was recorded.
- The usage card above shows that day's numbers and a "Today →" button.
- The Session rules card is hidden on past days, since today's rules may not
  be the rules that applied then.

## How to get to it

Dropdown → site view → click a past bar on the chart.

## Driving it

`npm run drive -- dropdown-days` also covers its edge cases.

Preconditions: `./build.sh`; `webTimeSessionHistory` holding a past day's
sessions for a site.

1. Open the site view, click that day's bar.
2. Expected: session cards; "Today →" returns to today's live cards.

`npm run drive -- past-day` (~5s): seeds yesterday with a completed session
and one ended early, clicks yesterday's bar and checks both cards and the
"ended early" tag.

Last driven: 2026-10-07, Chrome. Cards: `5m / 5m completed / 1:00 cooldown`,
then `2m / 5m ended early / no cooldown / 7m total`.

## Gotchas

- Session history keeps the newest 730 days; tracked time is never pruned.
