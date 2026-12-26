# 7-day average popup

Updated 2026-12-26 13:40, at 3.1.74.

A one-time check-in when today's time on a site reaches 80% of your trailing
7-day average for it.

## Sub-features

- "Nm Until Your 7-Day Average" (or "You Reached Your 7-Day Average"),
  the average, and a small bar chart of the last 7 days.
- Pauses media, blocks keys and freezes the clock until you press Continue or
  Enter. It opens with focus on Continue, with no focus ring until Tab is pressed.
- Once per site per day.
- One dialog at a time: it doesn't open over another, the end-session confirm
  doesn't open over it, and the pause screen (the session ended from another
  tab) closes it for the day.

## How to get to it

Automatic, but only on a site that has [session rules](session-rules.md) on,
and only once all 7 days before today have time on that site.

## Driving it

`npm run drive -- average-popup` (~1 min): seeds 7 previous days at 60s each
for `localhost` and turns rules on, so the popup is due at 48s. It checks the
clock holds while the popup is up, that it opens with focus on Continue, and
that Enter with focus knocked off Continue still closes it and the clock runs.

`npm run drive -- one-dialog` (~1 min) puts it up and then sends a nudge, asks
for the end-session confirm, and ends and restarts the session from a second tab.

Last driven: 2026-12-26, Chrome headless: `one-dialog` passed. 2026-12-17, Chrome headless. Verdict `average-popup` with the
popup up; after Enter, verdict `running` and the timer moving (`⏱ 09:09`).

## Gotchas

- The rules-on and full-week requirements make it rare; a missing popup is
  usually one of those, not a bug.
- The heading is one nowrap line in a 302px box. Title Case is wide: measure
  new wording in a browser before changing it (`npm run drive -- average-popup`
  fails on a heading wider than its box).
