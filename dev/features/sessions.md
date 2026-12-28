# Sessions and the pause screen

Updated 2026-12-27 23:44, at 3.1.74.

On a site with rules on, browsing happens in sessions. Each day brings a fixed
row of them, and each one is started by hand at a pause screen.

## Sub-features

- With rules on and no session running, every tab of the site is blurred
  behind the pause screen: "Session Ended", however you got there, a row of dots
  (one per session a day, solid blue for each one left, a 2px blue
  ring for each used) over "2 left today", and a "Start Session" button.
  The bank isn't shown while the row has any left. Once the row is used up, the
  bank's slots take its place on a purple pill, its dots purple too, over "2
  banked". A dot still being saved shows its share as a solid pie inside a whole
  ring, and the count includes it to one decimal, rounded to the nearest tenth: "2.4 left
  today", "1 banked". When one count on the line has a fraction, before or after the start, all
  of them are written with a decimal ("3.0 banked | 0.5 left today"). The on-page timer shows the length
  a start would give. Media pauses and anything that starts
  playing while the page is blurred is paused too; fullscreen exits, keys are
  blocked, and the clock is stopped.
- OK starts a countdown inside the Cancel button (3 seconds unless changed
  in [global settings](global-settings.md)) and the title becomes the start question, "Are you sure?" unless changed there. The dialog's bottom edge never moves, so Cancel lands exactly where Start Session was; the question keeps to one line. The gaps above the bank's pill, below its line and under the button are half the pill's height. The row has no pill and keeps the same space, so nothing moves between them. Cancel during it goes back to the pause screen and uses nothing. At zero the dialog fades out at once, without waiting for the background to confirm the start; from then on Cancel and Escape do nothing.
  Leaving for another site before zero starts nothing, and coming back finds the pause screen. With the countdown set to 0 there is no question and no Cancel: the dot drains, rests a beat, and the session starts. `npm run drive -- instant-start` checks it.
  At zero the session starts, the page unblurs and paused media plays again
  in the tab you're on; the site's other tabs unblur and stay paused.
- After a session the pause screen is on a cooldown: the Start button reads "Next session
  in 4:12", greyed, and a bar along the bottom runs out with it; at zero it
  turns back into Start Session. The base cooldown is 5 minutes unless changed in
  [session rules](session-rules.md), and session n's is that times √n (5, 7, 9,
  10, 11). A session ended early takes the cooldown in proportion to what it used.
  The day reset ends any cooldown.
- Start and Cancel change the text over 500ms. The title and the digits that change roll through
  soft edges, down on Start and up on Cancel; words that change and the button crossfade, and the
  button's color morphs. A used dot drains over 1000ms. The pill, the dots and the other words
  don't move.
- The other screen changes (cooldown ending, waiting) fade the text that changes 300ms out, then
  300ms in. A cooldown ending fades only the button, since the title stays "Session Ended". The
  countdowns tick without fading.
- The pause screen has OK and nothing else: a site with rules on is either in a
  session or behind the pause screen, so there is nothing to cancel there.
- The row is 4 sessions a day by default and is full again at the day reset.
  A start costs exactly one dot; besides the reset, only an early end with
  the bank full gives some back.
- Lowering sessions per day or the bank hides what no longer fits instead of
  removing it, so raising the setting again brings it back.
- Every session is the same length, but for a last piece. A session that ends with time left puts
  it in the bank as part of a dot (10 minutes of a 40-minute session is a
  quarter); it still cost its whole dot. A start takes a whole session while
  one is held. Once less than one is left in all, that piece (a tenth or more)
  starts as a shorter final session: 0.9 of a 40-minute session runs 36
  minutes, the pause screen's timer offering it first. A row
  with less than one left counts as used up: the pause screen shows the bank, with
  the row's fraction as a blue dot of its own to the right of the pill, over
  both counts with a thin vertical line between them ("2 banked | 0.3 left today"), and
  a start takes that first and the rest from the bank, so both drain. A fraction that rounds to 0 gets no
  dot.
- With the row and the bank both used up (under a tenth left), the pause screen shows no dots: "Final
  Session Ended" over a clock counting to the day reset and "until sessions
  refill", centred together, and
  becomes the pause screen again on its own.
- When a session's time runs out the pause screen comes back.
- The bank is for when the day runs out (2 sessions by default). Every unspent
  minute goes there, up to its size: what the row has left at the day reset,
  a day with no visit's whole row, and what a session ended early or by the
  reset had left. What an early end leaves past a full bank goes back to the
  day's row, the dot it came from filling in as a pie; past that it's lost,
  and so is what the reset brings past a full bank. A start uses the row
  first and the bank only once the row has less than one left. Banked
  sessions don't expire.
- A session running when the day resets ends there, and what it had left goes
  to the bank.
- Each finished session is recorded for [past-day sessions](past-day-sessions.md).

## How to get to it

Automatic once [session rules](session-rules.md) are on.

## Driving it

Preconditions: `npm run build`.

1. `npm run drive -- --limit 1 --seconds 90`: 1-minute sessions. The harness
   presses OK on the pause screen and waits out the countdown before the stay begins.
2. Expected in the overlay timeline: `gate "Session Ended"` just after 60s;
   clock verdicts `gate → running → gate`.

`npm run drive -- daily-row` seeds the stored budget to check the new day, the
cost of a start, an early end past a full bank, the wait and a budget stored
by the refilling design.
`npm run drive -- end-early` checks the cooldown and what an early end banks.

Last driven: 2026-12-27, Chrome headless: every drive passed but `a11y`, which fails on the white
text of Start Session against the main blue (about 3.7:1), as it did before the press rolls.
`daily-row` times the counts on a real press, and paused frames of the roll were looked at.
Floorp runs the build (3.1.120), where the owner approved it.

2026-11-19, Chrome headless. `daily-row`: a new day showed 3 dots
over "3/3 sessions left" with 2 banked from the day before, an early end
left 2 dots, a used-up row showed the bank's 3 slots with 2 filled over "2/3
banked sessions left" and drained one on Start, an empty row read "Sessions Refill
In" over a clock, and an old budget of 0.4 + 1 banked read 2 used, 1
banked. The reset landing while a pause screen is open was not driven. Not driven on Firefox.
The owner checked the dots, the bank and the fades in Floorp on 2026-11-19: they look good.

2026-11-24, Chrome headless: `daily-row` passed, and an early end banked 0.92
of a 2-minute session; screenshots showed the row on its blue pill, the bank
on purple with a half-filled dot, and the cooldown reading "Next session in 1:12"
over its bar. The pills, the cooldown and the fades are not yet checked in Floorp.

2026-12-04, Chrome headless: `daily-row` passed with a full bank: the confirm
read "2/3 sessions left" and "1:58 goes back to today's sessions", and ending
3 seconds in stored 0.025 used with the bank still at 3. Half a session on
the row beside a full bank showed the 3 banked dots and a 50% dot beside the
pill over "3/3 banked sessions left"; Start drained it and the last banked
dot by half. Neither was looked at on screen yet.

## Gotchas

- A site's own CSS can't reach the dialogs or the timer's text: they sit in
  shadow roots on hosts with tags of our own (`web-time-overlay`,
  `web-time-timer`). Patching what inline styles miss left padding to leak,
  and one site's `button::after` drew an arrow under Start Session. Drives
  read inside with `__wtq`; `npm run drive -- site-css` gives the page
  hostile CSS and checks the pause screen and the timer.
- Time doesn't count at the pause screen.
- Listeners are registered before the stored state is read. Until it is, the
  clock verdict is `loading` and `syncGate` waits, so a tab reporting in early
  is neither counted nor gated on empty state.
- What a site holds is stored under `webTimeSessionBudget` as `{ used, bank, day }`,
  apart from the day's session state, because it has to survive the day reset.
  `bank` is in sessions and can end in a fraction. `readBudget` also reads the
  `{ sessions, at, bank }` stored while sessions refilled through the day.
- Minutes once saved for the next session under `webTimeSessionExtra` are moved
  into the bank when the background loads, and the key removed. Sessions keep
  a `carryover` field for those older records; new ones start at 0.
- Cooldowns are stored with the day's session state as `cooldowns: { site: { from,
  until } }`, so the reset clears them with it.
- A site with rules on that never stored its counts, as everyone updating from
  2.8.2 has, gets the defaults (4 a day, a bank of 2). The background writes them
  in at load, so changing the defaults later doesn't change a site already in use.
- The dropdown's session card is titled with the session's number and shows the time left with "Sessions refill in" beside
  it, the same row of dots, and "+1 banked" when the bank holds a whole
  session, ticking while it is open. The card fits the panel with no scroll:
  the percent in its title is the share left, so there is no "left of" line. Only the text and fill tick: re-rendering the
  card each second would replace the End button under a click.
- The background saves about once a minute, so the dropdown adds the time since the
  last save (`liveHistory`) to keep step with the page's timer.
  `npm run drive -- popup-time` checks it.

## Calls

- 2026-12-04 19:50, 3.1.1. **The last piece starts as a shorter session.** Only whole sessions used
  to start, so a piece left last waited for more savings. Ending the final
  session early then locked the day with time still in the bank. The owner:
  "it should not lock you out! it should show you the final partial session."
  Applies *Saving pays later*.
- 2026-12-04 14:07, 3.1.1. **The count is in sessions, not minutes.** Minutes left looks like the
  clearer number, but "minutes might make people want to spend them more,
  cause everyone knows that currency". It counts to one decimal with no "/4",
  so saving moves the number and the line agrees with the dots. Applies
  *Nudge, don't block*.
- 2026-12-04 13:51, 3.1.1. **A short session costs only what it used.** A one-minute check gets
  nearly its whole dot back and a sliver of the cooldown, which looks like a
  loophole worth a minimum cooldown. It is the point: "quick checking is
  exactly the behaviour the app should incentivize". Applies *It doesn't scold*.
- 2026-12-06 19:38, 3.1.33. **A session running at the day reset ends there.** Carrying it across
  looks like the obvious fix. The owner chose the ending so that "every day the
  first thing you see" is the pause screen. Its unused time goes to the bank.
  Applies *Nudge, don't block*.
- 2026-11-24 17:38, 2.10.0. **A fixed row each day, not a steady refill.** Sessions used to come back one
  at a time through the day. In use that was "way higher cognitive load to ration
  yourself": the count rose on its own and the next few sessions couldn't be
  predicted. Seeing the supply go down by exactly one per session is what
  encourages budgeting, and the bank softens running out. Ending early costs the
  whole dot too, since the minutes go to the bank. Applies *Saving pays later*.
- 2026-12-17 20:40, 3.1.33. **The pause screen shows the bank only once the row is used up.** Showing it beside
  the row looks like the obvious way to make saving visible. The owner wants it
  "more like a secret menu item... like the backup reserves. they shouldn't be
  advertised on the thing you see every session." The dropdown still shows it.
  When it does show, it replaces the row, and its slots stay as empty rings once
  spent. The line under the dots gives the count because, in the owner's
  words, not everyone can count circles at a glance, but anyone can read a
  number.
- 2026-12-06 19:38, 3.1.33. **Banked, not reserve.** "Reserve" was tried for a day, for its backup feel.
  The owner went back to banked: "it even makes you think of resources like
  money, and here your time is the resource." When the bank shows is the pause screen's
  business, not the name's. Applies *Saving pays later*.
- 2026-12-04 19:50, 3.1.1. **Every session is one length; unspent minutes go to the bank.** Early-end
  minutes used to stack onto the next session, which looks generous. In use
  there was "0 incentive to end a session early", the stacked minutes made "this
  huge first session" the next day, and with no gaps between sessions "it kind
  of does encourage binging". Now the minutes fill a banked dot, and a whole
  session starts while one is held; only the last piece runs short (see *The
  last piece starts as a shorter session*). Applies *Saving pays later*.
- 2026-11-24 19:39, 2.10.0. **Cooldowns between sessions grow by √n.** The old cooldowns were removed
  when sessions began refilling, and nothing kept sessions from running back to back. Linear
  growth (5, 10, 15…) adds up to over an hour at six sessions; √n keeps growing
  more gently. An early end takes a share of the cooldown, since a full one after
  stopping early reads as a penalty. Applies *It doesn't scold*.
- 2026-12-22 19:20, 3.1.74. **Only the banked dots sit on a pill, and it's purple.** The day's row had a
  blue one until just before 2.10's release, which the owner took off: "the normal sessions
  shouldn't have the pill on them, just the banked sessions". Orange was tried
  for the bank, as a ring and as a fill, and read as "way too much". Purple
  is close to the blue, so the pill also carries the line's "banked". Red-green
  colour blindness can merge the two; the line and the set's size still tell
  them apart. The banked dots themselves took the pill's purple once a lone
  blue dot beside the pill, the end confirm's share going back to the row,
  read as the last daily session left. The two are counted apart too: see
  *Two counts, a line between them*.
- 2026-12-22 19:20, 3.1.74. **Two counts, a line between them.** With a blue dot beside the pill, one count sat
  beside the dots ("+0.9") and the other under them, and nobody new could tell whether
  the first was on top of the dots or included. One sum ("2.9 sessions left") looks
  simplest, but banked and today's are different things. So both counts go under the
  dots with a thin vertical line between. The dots themselves stay side by side, since a
  start that takes from both should look like one session draining. Today's count is
  everything left of the day even where one dot stands for it: "+0.5" beside 3 unseen
  sessions reads as the day having gone. A set shown alone uses the same words,
  "3.5 left today" or "2 banked", since the title already says session. Applies *The dots show the whole ledger*.
- 2026-12-27 23:44, 3.1.74. **The title is one line.** A two-line start question moved the
  buttons and shifted everything when it rolled in, so the setting is capped instead of the
  dialog growing.
- 2026-12-27 23:44, 3.1.74. **Start Session's contrast stays.** White on the main blue is about 3.7:1,
  under the 4.5:1 of WCAG AA, and is fine as it looks. Applies *Set looks in the design system*.
- 2026-12-27 23:02, 3.1.74. **A press changes things quietly.** The dot draining is what a press should draw the eye to.
  So what else changes does it in place, at one speed: a number that jumps grabs the eye, blur
  and shorter fades drew more of it, and anything sliding sideways drew the most. The title and
  the counts roll like a wheel, down on Start as the count goes down and up on Cancel. The old
  one mostly leaves before the new one shows, since two lines in one window looked bad. The
  button fades, because its color fades with it. Applies *Change things smoothly, and only where the user should look*.
- 2026-12-22 22:26, 3.1.74. **Counts read together are written alike.** "3 banked" beside "0.5 left today" looks tidier,
  but pressing Start turns the 3 into 2.5, so both carry the decimal from the start and the press
  changes digits only.
- 2026-11-24 19:39, 2.10.0. **Cooldown, not break.** The wait between sessions was called a break in
  the first 2.10.0 builds. The owner went back to cooldown: "it kind of adds to the gamification
  aspect like in videogames your abilities go on cooldown. break sounds a bit
  more like time out". ScreenZen uses the same word for the same wait.
  Applies *It doesn't scold*.
- 2026-12-04 14:23, 3.1.1. **Saved is solid; only the slice not yet saved is faint.** Partial dots were
  half strength at first, and on the end dialog the filling slice was hard to
  see. Now the end dialog's added slice is the only one that isn't solid,
  animating in and then pulsing from 40% to full strength every 2
  seconds: "if you missed the animation well then how do you know what you get?"
  Applies *The dots show the whole ledger*.
- 2026-12-19 15:24, 3.1.33. **Cooldowns keep growing, explained in one line.** A flat cooldown was
  weighed as simpler. The owner kept the growth if one line could explain it,
  since it gives "just a tiny subconscious" reason to skip the next session,
  which still counts once the bank is full. Applies *Nudge, don't block*.
- 2026-11-24 23:00, 2.10.0. **"Final Session Ended", not a friendly sign-off.** "That's All for Today"
  was tried and read as cartoonish. People reaching this screen are likely to
  be emotional, so the title is declarative: "it has to have some authority to
  it while also being neutral."
- 2026-12-23 19:13, 3.1.74. **Start Session is the main blue.** White words on it are 3.7:1, under
  WCAG AA's 4.5 for text this size. The darker blue that passes looked too dark, and bigger
  bold words looked wrong, so the owner chose this with the figure known. The end-session
  OK button matches. Applies *Set looks in the design system*.
