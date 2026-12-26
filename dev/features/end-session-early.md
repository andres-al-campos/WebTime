# End session early

Updated 2026-12-26 12:48, at 3.1.74.

Stop a session before it runs out. The unused time goes to the site's bank,
and the pause screen comes up on a shorter cooldown.

## Sub-features

- Keyboard shortcut, default Ctrl+E (Ctrl and Cmd are interchangeable). Ignored
  while typing in a text field or while another WebTime dialog is up.
- Dropdown button "End session (Ctrl+E)" on the live session card; it closes the
  dropdown and opens the same confirm on the page. Like the shortcut, it does
  nothing while another WebTime dialog is up there.
- The pause screen closes an open confirm: its session is over.
- Confirm dialog: "End Session N?", the bank on its purple pill, what it
  holds solid and the slice ending would add filling in and pulsing from
  40% to full strength and back every 2 seconds, linear (held at half strength under reduced motion),
  the count before and after ("1.4 → 2.3 banked"), and on one line the
  time that is kept and the cooldown OK starts ("Save 1:50 and go on 0:15
  cooldown?"; the dots say where the time goes). With a base cooldown of 0 it's
  just "Save 1:50?"; when nothing can be kept, just "Go on 0:15 cooldown?". When the bank has room for only
  part of it, the rest shows filling a blue dot to the right of the pill, the
  share going back to the row. The line then has both counts, a thin vertical
  line between them, today's being all that is left after OK: "1.5 → 2.0 banked | 3.5
  left today". With a full bank, or none, it shows
  the day's row and "2 → 3 left today" instead, the slice going back to the
  row filling in and pulsing the same way, and the same "Save …" line. It opens
  with focus on OK, so Enter confirms, though the focus ring waits for Tab;
  Tab moves between Cancel and OK and
  stays in the dialog, Enter or Space presses the focused one, and Escape or
  the shortcut again cancels. The title, the dots' box
  (the pill, or a box of the same size for the row) and the count are 16px
  apart; the "Save" line sits 10px under the count. Media pauses while it's
  open and resumes on cancel; the clock is frozen while it's open and its tab
  is the one in front. Other tabs and sites keep counting.
- The unused time goes to the bank as part of a dot: ending 10 seconds into a
  2-minute session banks 0.92 of one. Past a full bank it goes back to the
  day's row. The session still costs its whole dot, and the next session is
  the usual length.
- The cooldown that follows is in proportion to what was used: stopping at a
  tenth of the session waits a tenth of the cooldown.

## How to get to it

On a site with a session running: press the shortcut, or dropdown → site view →
session card → "End session".

## Driving it

`npm run drive -- end-early` (~40s): 2-minute sessions, a 1-minute first cooldown
and an empty bank. After 10s it presses Ctrl+E, reads the confirm, clicks OK,
checks the pause screen is on a cooldown and what the bank holds, waits the cooldown out,
then starts the next session through the pause screen.

Last driven: 2026-12-22, Chrome headless: `end-early` and `daily-row` passed,
the split confirm reading "2.5 → 3.0 banked | 2.5 left today".

2026-12-12, Chrome headless. The confirm read "Save 1:51 and go
on 0:05 cooldown"; the pause screen "Session Ended" with "Next session in 0:04";
bank 0.9167; "Start Session" once the cooldown ran out; timer `⏱ 01:58` two
seconds into the next session. The dropdown's End session button and the recorded
"ended early" tag were not checked.

## Gotchas

- The shortcut can be changed or disabled in [global settings](global-settings.md).
- Does nothing if there's no session or the session has no time left.
- The dropdown's button opens the confirm in the front tab of the window the
  dropdown came from. It used to go to the last tab the background saw
  activated, which switching windows doesn't change, so the confirm could open
  out of sight in another window. While it held the clock from any tab, that
  froze every timer in the browser until Floorp restarted.
  `npm run drive -- confirm-elsewhere` checks another site keeps counting
  while a confirm is open.

## Calls

- 2026-12-17 20:40, 3.1.33. **A full bank shows the row instead.** The bank filling is the point of the
  confirm, but a full one only says "look you're gonna throw your time away if
  you end session now". The row is the quick look at what's left; the toolbar
  dropdown is the higher-friction place for the bank. Applies *It doesn't scold*.
- 2026-12-22 20:35, 3.1.74. **Past a full bank, the minutes go back to the row.** With them lost, a full
  bank made ending early "feel like it's punishing you": a whole dot paid for
  part of a session, so using every minute was the smart move. The row has
  room by construction, since the session just took a dot from it, and the
  day reset still caps saving. The leftover fraction is spent before the bank. Applies
  *It doesn't scold*.
