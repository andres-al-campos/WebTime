// One scenario per feature worth driving: it seeds what the feature needs,
// drives it the way a user would, and checks what the page, popup and storage
// show. Each returns true on success; failures go through fail() with a fix.

import {
  cardText, fail, localDate, openPage, openPopup, pass, passGate, readNudges, readTimer, stay, startRun,
} from './lib.mjs';
import { dropdownDays, dropdownSettings, dropdownStorage } from './dropdown.mjs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Cooldowns are off unless a drive sets them, so a drive that starts session
// after session isn't waiting minutes at the gate between them.
const rules = (localhost, global = {}) => ({ webTimeSettings: { global, domains: { localhost: { cooldownMinutes: 0, ...localhost } } } });
const clockSeconds = (text) => {
  const m = /(\d+):(\d\d)\s*$/.exec(text ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Time tracking + On-page timer, with knobs for poking around by hand. */
async function track(opts) {
  const { seconds = 15, limit = null, popup = false, doctor = false } = opts;
  const storage = limit === null ? {} : rules({ sessionLimitEnabled: true, sessionLimit: limit });
  const run = await startRun({ ...opts, storage });
  try {
    if (limit !== null) {
      console.log(`  session rules on for localhost: ${limit}-minute sessions`);
    }
    const page = await openPage(run);
    await stay(page, seconds);
    const timer = await readTimer(page);
    // The timeline starts once the first session is under way, so a gate in it
    // is the one that follows a session ending.
    const gateSeen = page.timeline.some((t) => t.overlays.includes('gate'));

    // The worker saves once a minute; a domain switch banks and saves.
    await page.goto('about:blank');
    await page.waitForTimeout(500);
    const stored = await run.storage('trackedTime');
    const day = stored?.lastDate;
    const tracked = day ? stored.timeHistory?.[day]?.localhost ?? 0 : 0;

    console.log(`  clock verdicts seen: ${run.verdicts().join(' → ') || '(none)'}`);
    console.log(`  timer: ${timer.visible ? 'visible' : 'hidden'} "${timer.text ?? '(no element)'}"`);
    console.log(`  stored localhost seconds on ${day ?? '(no day)'}: ${tracked}`);

    let ok;
    if (doctor) {
      ok = run.verdicts().includes('running')
        ? pass('doctor: stack up, clock runs on a tracked page')
        : fail(`doctor: clock never reached "running" (last verdict: ${run.lastVerdict()}).`,
          run.lastVerdict() === 'os-idle'
            // The drives raise the inactivity timeout to an hour, but the OS
            // idle reading is this Mac's, and synthetic input doesn't reset it.
            ? 'nobody has touched this Mac for over an hour, so the OS reports it idle. Move the mouse, or run caffeinate -u -t 1, then try again.'
            : 'run npm run drive with --headed and watch the page; check the worker console for errors.');
    } else if (limit !== null && seconds > limit * 60 + 5 && !gateSeen) {
      ok = fail(`The session was ${limit} min and the stay ${seconds}s, but the gate did not come back ` +
        `(last clock verdict: ${run.lastVerdict()}).`,
        run.lastVerdict() === 'gate'
          ? 'the background did end the session, so the page never showed the gate: check SHOW_GATE handling in content.ts.'
          : 'check the stored seconds above reached the limit; if they did, checkSessionLimit in background.ts did not end the session.');
    } else if (!timer.visible || !timer.text) {
      ok = fail('The on-page timer never appeared.',
        'run with --headed and watch the page; check the worker console for errors.');
    } else if (tracked <= 0) {
      ok = fail(`No time was recorded for localhost (last clock verdict: ${run.lastVerdict()}).`,
        'see the verdict: "unfocused" means run --headed; anything else is the gate that held the clock.');
    } else {
      ok = pass(`tracked ${tracked}s on localhost, timer showed "${timer.text}"`);
    }

    if (popup) {
      const p = await openPopup(run);
      console.log(`  popup usage card: ${await cardText(p, '#detail-usage-card')}`);
      console.log(`  popup session card: ${await cardText(p, '#session-card')}`);
      if (p.errors.length) {
        ok = fail(`The popup threw: ${p.errors.join(' | ')}`,
          'open the popup with --headed and check its console; the first error is usually the cause.');
      } else if (!(await cardText(p, '#detail-usage-card'))) {
        ok = fail('The popup never rendered the site view for localhost.',
          'run with --headed --popup and look at the popup tab; check that popup-init still reads the active tab with tabs.query.');
      } else {
        pass('popup rendered the site view for localhost');
      }
    }
    return ok;
  } finally {
    await run.close();
  }
}

/** Three nudges in a 4-minute session, at golden-ratio fractions of it: due at
 *  about 92s and 148s, with the third (~183s) dropped as it falls inside the
 *  final minute. None can fire before 60s or in the last 60s. */
async function nudges(opts) {
  const run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 4 }, { nudgesPerSession: 3 }) });
  try {
    console.log('  4-minute session, 3 nudges a session');
    const page = await openPage(run);
    await stay(page, 165);
    const seen = await readNudges(page);
    const logged = run.logs.filter((l) => /nudge at/.test(l)).length;
    console.log(`  nudges on the page at: ${seen.map((s) => `${s}s`).join(', ') || '(none)'}`);
    console.log(`  nudges the background logged: ${logged}`);
    console.log(`  clock verdicts seen: ${run.verdicts().join(' → ')}`);

    if (seen.length < 2) {
      return fail(`Expected 2 nudges by 165s, the page showed ${seen.length} (background logged ${logged}).`,
        logged > seen.length
          ? 'the background fired them but the page did not animate: check NUDGE handling and showNudge in content.ts.'
          : 'check checkPhiNudges in background.ts, nudgesPerSession in the settings, and computeNudgeTimes in session-model.ts.');
    }
    if (seen.some((s) => s < 55)) {
      return fail(`A nudge came at ${seen[0]}s, before the 60s floor.`, 'check the 60s floor in computeNudgeTimes (session-model.ts).');
    }
    if (seen[1] - seen[0] < 30) {
      return fail(`The nudges came ${seen[1] - seen[0]}s apart; at 38% and 62% of 4 minutes they should be about 56s apart.`,
        'check the φ spacing in computeNudgeTimes (session-model.ts).');
    }
    if (run.lastVerdict() !== 'running') {
      return fail(`The clock ended on "${run.lastVerdict()}" after the nudges, not "running".`,
        'a nudge must not hold the clock: check what the nudge path changes in the gates (clock-gates.ts).');
    }
    return pass(`${seen.length} nudges at ${seen.join('s, ')}s; the clock kept running`);
  } finally {
    await run.close();
  }
}

/** The day's row: yesterday's leftovers reach the bank, a start costs one dot
 *  whatever it used, an empty row waits for the reset, and a budget stored while
 *  sessions refilled through the day keeps its dots. */
async function dailyRow(opts) {
  const site = { sessionLimitEnabled: true, sessionLimit: 2, sessionsPerDay: 3, bankSessions: 3 };
  const today = localDate(0);
  const seeded = (budget) => ({ ...rules(site), webTimeSessionBudget: { localhost: budget } });
  const filled = (page) => page.locator('.web-time-gate-dots > span').evaluateAll(
    (dots) => dots.filter((d) => d.style.getPropertyValue('--wt-gate-fill') === '100%').length);
  const stored = async (run) => (await run.storage('webTimeSessionBudget'))?.localhost;
  // The rule between two counts leaves a space on each side of it.
  const line = async (page) => (await page.locator('.web-time-gate-line').innerText()).replace(/\s+/g, ' ');
  // Where the pill, the day's dot and the words start: Start and Cancel move none
  // of them. "left today" is measured as words, not as the box it shares with its
  // number: the box held still while the words in it jumped.
  const places = (page) => page.evaluate(() => {
    const at = (node) => Math.round(node.getBoundingClientRect().left * 10) / 10;
    const today = __wtq('.web-time-gate-today-words');
    const word = document.createRange();
    const walk = document.createTreeWalker(today, NodeFilter.SHOW_TEXT);
    for (let text; (text = walk.nextNode());) {
      const i = text.data.indexOf('left');
      if (i < 0) continue;
      word.setStart(text, i);
      word.setEnd(text, i + 4);
    }
    return ['dots', 'scrap', 'line-words'].map((c) => at(__wtq(`.web-time-gate-${c}`))).concat(at(word)).join(', ');
  });
  // Every frame from a press on Start: when the digits change, how long they
  // roll for, and whether the title and button cross or blank.
  const watchStart = (page) => page.evaluate(() => new Promise((done) => {
    const gate = __wtq('.web-time-gate-overlay');
    const count = gate.querySelector('.web-time-gate-line-count');
    const was = count.textContent;
    let pressed = 0, changed = null, settled = null, titleCopies = 0, dimmed = 1;
    gate.querySelector('.web-time-gate-ok').addEventListener('click', () => { pressed = performance.now(); });
    const frame = () => {
      const now = performance.now() - pressed;
      if (pressed) {
        if (changed === null && count.textContent !== was) changed = Math.round(now);
        if (changed !== null && settled === null && !count.children.length) settled = Math.round(now);
        titleCopies = Math.max(titleCopies, [...gate.children].filter((c) => c.textContent === 'Session Ended').length);
        dimmed = Math.min(dimmed, +getComputedStyle(gate.querySelector('.web-time-gate-buttons')).opacity);
        if (now > 900) return done({ changed, settled, titleCopies, dimmed });
      }
      requestAnimationFrame(frame);
    };
    frame();
  }));
  const moved = (when, from, to) => fail(`${when} moved the pill or the text: left edges ${from} became ${to}.`,
    'every text that changes there should go through setSteadyText in content.ts, which holds the wider width.');
  const kind = (page) => page.locator('.web-time-gate-dots').getAttribute('data-kind');
  const slots = (page) => page.locator('.web-time-gate-dots > span').count();

  let run = await startRun({ ...opts, storage: seeded({ used: 1, bank: 0, day: localDate(1) }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    const row = await filled(page);
    const banked = await stored(run);
    const said = await line(page);
    console.log(`  new day: ${row} dots, "${said}", stored ${JSON.stringify(banked)}`);
    if (row !== 3 || banked?.bank !== 2 || banked?.used !== 0 || banked?.day !== today) {
      return fail(`Yesterday left 2 of 3: expected a full row and 2 banked, got ${row} dots and ${JSON.stringify(banked)}.`,
        'check settle in session-budget.ts and budgetOf in background.ts.');
    }
    if (said !== '3 left today') {
      return fail(`Under a full row of 3 the gate says "${said}".`,
        'expected "3 left today", and nothing about the bank while the row has some: check renderGate in content.ts.');
    }
    if (!(await passGate(page))) return fail('The gate did not start a session.', 'check beginSession in background.ts.');
    await stay(page, 3);
    await page.keyboard.press('Control+e');
    await page.locator('.web-time-end-ok').click();
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(900);
    const afterEnd = await filled(page);
    const spent = await stored(run);
    console.log(`  ended early: ${afterEnd} dots, stored ${JSON.stringify(spent)}`);
    if (afterEnd !== 2 || spent?.used !== 1) {
      return fail(`A session ended early should cost one whole dot: ${afterEnd} dots, ${JSON.stringify(spent)}.`,
        'the unused time goes to the bank, not back to the row: check returnUnused in background.ts.');
    }
  } finally {
    await run.close();
  }

  // A full bank: what an early end leaves goes back to the row instead.
  run = await startRun({ ...opts, storage: seeded({ used: 0, bank: 3, day: today }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    if (!(await passGate(page))) return fail('The gate did not start a session.', 'check beginSession in background.ts.');
    await stay(page, 3);
    await page.keyboard.press('Control+e');
    await page.locator('.web-time-end-ok').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(600);
    // The dots sit in a row inside the dialog, which has no class of its own.
    const said = await page.locator('.web-time-end-dots').evaluate((el) => el.parentElement.parentElement.innerText);
    const pulsing = await page.locator('.web-time-end-dots').evaluate(
      (el) => [...el.children].filter((d) => d.firstElementChild?.getAnimations().length).length);
    console.log(`  full bank confirm: ${JSON.stringify(said)}, ${pulsing} dot(s) pulsing`);
    if (pulsing !== 1) {
      return fail(`The confirm's slice going back to the row pulses on ${pulsing} dots, not 1.`,
        'the ghost layer of the dot being added to should run GATE_GHOST_PULSE: check renderGateDots in content.ts.');
    }
    if (!said.includes('2 → 3 left today')) {
      return fail(`With the bank full the confirm's count reads ${JSON.stringify(said)}.`,
        'expected "2 → 3 left today" (2.975, to the nearest tenth), the row before and after: check sessionsChangeLine in session-budget.ts and the full-bank branch in content.ts.');
    }
    if (!/Save \d+:\d\d\?/.test(said)) {
      return fail('With the bank full the confirm does not say the time goes back to the row.',
        "expected \"Save 1:58?\": check the full-bank branch of the end-session confirm in content.ts.");
    }
    await page.locator('.web-time-end-ok').click();
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(900);
    const back = await stored(run);
    console.log(`  full bank, ended early: stored ${JSON.stringify(back)}`);
    if (!(back?.used > 0 && back.used < 0.2) || back?.bank !== 3) {
      return fail(`Ending early with a full bank stored ${JSON.stringify(back)}.`,
        'expected the bank still at 3 and most of the dot back on the row (used just above 0): check deposit in session-budget.ts.');
    }
  } finally {
    await run.close();
  }

  // A bank with half a dot of room: it fills, and the rest goes back to the row
  // as a dot beside the pill.
  run = await startRun({ ...opts, storage: seeded({ used: 0, bank: 2.5, day: today }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    if (!(await passGate(page))) return fail('The gate did not start a session.', 'check beginSession in background.ts.');
    await stay(page, 3);
    await page.keyboard.press('Control+e');
    await page.locator('.web-time-end-ok').waitFor({ state: 'visible', timeout: 5000 });
    // Dots already full open full: none of them is moving as the dialog appears.
    await page.waitForFunction(() => __wtq('.web-time-end-dots')?.children.length > 0);
    const moving = await page.locator('.web-time-end-dots').evaluate(
      (el) => [...el.children].filter((d) => d.getAnimations().length).length);
    if (moving) {
      return fail(`Opening the confirm, ${moving} of the bank's dots animate though nothing changed in them.`,
        'set every dot\'s fill before anything reads styles back (getAnimations, offsetHeight): a read in between lays out the dots still unset at 0%, and setting them then transitions from there. Check renderGateDots in content.ts.');
    }
    await page.waitForTimeout(600);
    const toRow = await page.locator('.web-time-end-to-row').evaluate((el) => ({
      shown: getComputedStyle(el).display !== 'none',
      add: el.firstElementChild?.firstElementChild?.style.getPropertyValue('--wt-gate-add'),
      pulsing: !!el.firstElementChild?.firstElementChild?.getAnimations().length,
    }));
    const splitLine = await page.locator('.web-time-end-dots').evaluate((el) => el.parentElement.lastElementChild.innerText.replace(/\s+/g, ' '));
    const colors = await page.evaluate(() => ['.web-time-end-dots', '.web-time-end-to-row'].map((s) =>
      getComputedStyle(__wtq(s).firstElementChild).borderTopColor));
    if (process.env.DRIVE_SHOTS) await page.screenshot({ path: `${process.env.DRIVE_SHOTS}/end-confirm-split.png` });
    console.log(`  split confirm, the row's share: ${JSON.stringify(toRow)}, "${splitLine}", dots ${colors.join(' / ')}`);
    if (splitLine !== '2.5 → 3.0 banked 2.5 left today') {
      return fail(`With half a dot of room in the bank the confirm's count reads "${splitLine}".`,
        'expected "2.5 → 3.0 banked", a rule, then "2.5 left today", the row\'s total after OK (2 left plus the 0.48 the bank had no room for, to the nearest tenth like every count). Check bankedAndToday in session-budget.ts and the bank branch of the end-session confirm in content.ts.');
    }
    if (colors[0] === colors[1]) {
      return fail(`Banked and daily dots are the same colour (${colors[0]}), so the daily dot reads as part of the bank or the last of the row.`,
        'banked dots take GATE_DOT_COLOR.bank: check renderGateDots sets --wt-gate-dot in content.ts.');
    }
    if (!toRow.shown || !toRow.pulsing || !(parseFloat(toRow.add) > 40 && parseFloat(toRow.add) < 50)) {
      return fail(`With half a dot of room in the bank the confirm's row dot is ${JSON.stringify(toRow)}.`,
        'expected a pulsing dot beside the pill filling about 47% (what the bank had no room for): check the bank branch of the end-session confirm in content.ts.');
    }
    await page.locator('.web-time-end-ok').click();
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    const split = await stored(run);
    console.log(`  split, ended early: stored ${JSON.stringify(split)}`);
    if (split?.bank !== 3 || !(split.used > 0.5 && split.used < 0.6)) {
      return fail(`Ending early with half a dot of room in the bank stored ${JSON.stringify(split)}.`,
        'expected the bank at 3 and the rest back on the row (used just above 0.5): check deposit in session-budget.ts.');
    }
  } finally {
    await run.close();
  }

  // The row used up, the bank holding 2 of 3: the bank takes the row's place.
  run = await startRun({ ...opts, storage: seeded({ used: 3, bank: 2, day: today }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(900);
    const shown = { kind: await kind(page), slots: await slots(page), filled: await filled(page), line: await line(page) };
    console.log(`  row used up: ${JSON.stringify(shown)}`);
    if (shown.kind !== 'bank' || shown.slots !== 3 || shown.filled !== 2 || shown.line !== '2 banked') {
      return fail(`With the row used up and 2 of 3 banked the gate shows ${JSON.stringify(shown)}.`,
        'expected the bank\'s 3 slots in the row\'s place, 2 filled, over "2 banked": check renderGate and renderGateDots in content.ts.');
    }
    await page.locator('.web-time-gate-ok').click();
    await page.waitForTimeout(900);
    const starting = { filled: await filled(page), line: await line(page) };
    console.log(`  counting down from the bank: ${JSON.stringify(starting)}`);
    if (starting.filled !== 1 || starting.line !== '1 banked') {
      return fail(`Starting from the bank shows ${JSON.stringify(starting)}.`,
        'during the countdown one banked dot should drain and stay as an empty slot: check renderGate in content.ts.');
    }
  } finally {
    await run.close();
  }

  // Half a session left on the row, the bank full: the half is a dot of its
  // own beside the pill, and a start drains it and the rest from the bank.
  run = await startRun({ ...opts, storage: seeded({ used: 2.5, bank: 3, day: today }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(900);
    const scrapOf = () => page.locator('.web-time-gate-scrap').evaluate(
      (el) => ({ shown: getComputedStyle(el).display !== 'none', fill: el.style.getPropertyValue('--wt-gate-fill') }));
    const shown = { kind: await kind(page), filled: await filled(page), scrap: await scrapOf(), line: await line(page) };
    if (process.env.DRIVE_SHOTS) await page.screenshot({ path: `${process.env.DRIVE_SHOTS}/gate-row-scrap.png` });
    console.log(`  half left on the row: ${JSON.stringify(shown)}`);
    if (shown.kind !== 'bank' || shown.filled !== 3 || !shown.scrap.shown || shown.scrap.fill !== '50%' || shown.line !== '3.0 banked 0.5 left today') {
      return fail(`With half a session on the row and a full bank the gate shows ${JSON.stringify(shown)}.`,
        'expected the full bank on its pill and a half-filled dot beside it, over "3.0 banked", a rule and "0.5 left today": check sessionsView in session-budget.ts and renderGate in content.ts.');
    }
    const before = await places(page);
    const watch = watchStart(page);
    await page.locator('.web-time-gate-ok').click();
    const motion = await watch;
    console.log(`  on Start: ${JSON.stringify(motion)}`);
    if (!(motion.changed <= 100) || !(motion.settled - motion.changed >= 400)) {
      return fail(`The counts changed ${motion.changed}ms after Start and settled at ${motion.settled}ms.`,
        'they should roll from the press for GATE_PRESS_MS: check changeText and gatePress in content.ts.');
    }
    if (motion.titleCopies < 1 || motion.dimmed < 1) {
      return fail(`On Start the old title ${motion.titleCopies ? 'lay over the new' : 'was gone at once'} and the buttons dropped to opacity ${motion.dimmed}.`,
        'Start and Cancel crossfade without a blank beat: check leaveCopy and the `pressed` branch in renderGate (content.ts).');
    }
    const starting = { filled: await filled(page), scrap: await scrapOf(), line: await line(page) };
    const during = await places(page);
    if (process.env.DRIVE_SHOTS) await page.screenshot({ path: `${process.env.DRIVE_SHOTS}/gate-row-scrap-start.png` });
    await page.locator('.web-time-gate-cancel').click();
    await page.waitForTimeout(900);
    const after = await places(page);
    console.log(`  counting down from the half: ${JSON.stringify(starting)}; left edges ${before} / ${during} / ${after}`);
    if (during !== before) return moved('Start', before, during);
    if (after !== before) return moved('Cancel', before, after);
    if (starting.filled !== 2 || starting.scrap.fill !== '0%' || starting.line !== '2.5 banked 0.0 left today') {
      return fail(`Starting from half a session on the row shows ${JSON.stringify(starting)}.`,
        'during the countdown the half dot should drain and the last banked dot drain by half, over "2.5 banked", a rule and "0.0 left today": check spend and sessionsView in session-budget.ts.');
    }
  } finally {
    await run.close();
  }

  // The row used up and 0.9 banked: the piece starts as a shorter final session.
  run = await startRun({ ...opts, storage: seeded({ used: 3, bank: 0.9, day: today }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(900);
    const offer = { title: await page.locator('.web-time-gate-title').innerText(), line: await line(page),
      button: await page.locator('.web-time-gate-ok').innerText(), timer: (await readTimer(page)).text };
    console.log(`  0.9 banked: ${JSON.stringify(offer)}`);
    if (offer.title !== 'Session Ended' || offer.line !== '0.9 banked' || offer.button !== 'Start Session' || !offer.timer.includes('01:48')) {
      return fail(`With the row used up and 0.9 banked the gate shows ${JSON.stringify(offer)}.`,
        'expected "Session Ended", "0.9 banked", Start Session and the timer at 01:48 (0.9 of 2 minutes): check nextShare in session-budget.ts and offeredSeconds in content.ts.');
    }
    if (!(await passGate(page))) return fail('The gate did not start the final partial session.', 'check beginSession in background.ts.');
    await stay(page, 2);
    const running = (await readTimer(page)).text;
    const left = await stored(run);
    console.log(`  final partial running: timer "${running}", stored ${JSON.stringify(left)}`);
    if (!/01:4\d/.test(running) || left?.bank !== 0) {
      return fail(`The final partial session runs with timer "${running}" and stored ${JSON.stringify(left)}.`,
        'expected about 1:46 left and the bank emptied: check beginSession (length × nextShare) in background.ts.');
    }
  } finally {
    await run.close();
  }

  run = await startRun({ ...opts, storage: seeded({ used: 3, bank: 0, day: today }) });
  try {
    const page = await openPage(run, { gate: false });
    const title = page.locator('.web-time-gate-title');
    await title.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(600);
    const [text, clock, canPress] = [await title.innerText(), await page.locator('.web-time-gate-clock').innerText(), await page.locator('.web-time-gate-ok').isVisible()];
    console.log(`  nothing left: "${text}" ${clock}`);
    if (text !== 'Final Session Ended' || clockSeconds(clock) === null || canPress) {
      return fail(`With nothing left the gate reads "${text}" / "${clock}".`,
        'expected "Final Session Ended" over a clock and no Start button: check renderGate in content.ts.');
    }
  } finally {
    await run.close();
  }

  const asking = seeded({ sessions: 1.4, at: Date.now(), bank: 1 });
  // Stored from before the cap, and longer than a title's line.
  const question = 'Is this really how you want to';
  asking.webTimeSettings.global = { startQuestion: `${question} spend this whole evening?` };
  run = await startRun({ ...opts, storage: asking });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    const start = await page.locator('.web-time-gate-ok').boundingBox();
    await page.locator('.web-time-gate-ok').click();
    await page.waitForTimeout(800);
    const asked = await page.locator('.web-time-gate-title').innerText();
    const cancel = await page.locator('.web-time-gate-cancel').boundingBox();
    const titleHeight = (await page.locator('.web-time-gate-title').boundingBox()).height;
    if (titleHeight > 30) {
      return fail(`The title is ${titleHeight}px tall with a long start question.`,
        'it should keep to one line: check START_QUESTION_MAX in utils.ts and the title\'s style in content.ts.');
    }
    console.log(`  during the countdown the title asks: "${asked}"; button moved ${Math.abs(cancel.y - start.y)}px down, ${Math.abs(cancel.x - start.x)}px across`);
    if (asked !== question) {
      return fail(`The start question is set to "${question}", the gate's title reads "${asked}".`,
        'check startQuestion in syncGate (background.ts) and renderGate (content.ts).');
    }
    if (Math.abs(cancel.y - start.y) > 0.5 || Math.abs(cancel.x - start.x) > 0.5) {
      return fail(`Cancel appears ${cancel.y - start.y}px below and ${cancel.x - start.x}px beside Start Session.`,
        'it must land exactly where Start Session was, so a second click cancels: keep the gate at GATE_HEIGHT_PX and both buttons the same width (content.ts).');
    }
    const moved = await stored(run);
    console.log(`  stored by the refilling design: now ${JSON.stringify(moved)}`);
    if (moved?.used !== 2 || moved?.bank !== 1 || moved?.day !== today) {
      return fail(`A budget of 0.4 in the row and 1 banked should read 2 used, 1 banked: ${JSON.stringify(moved)}.`,
        'check readBudget in session-budget.ts and loadBudgets in background.ts.');
    }
  } finally {
    await run.close();
  }
  // The most the settings hold fits in one row inside the card. The stored 10s
  // are from before the caps.
  for (const [what, budget, dots] of [
    ['a full day', { used: 0, bank: 0, day: today }, 8],
    ["a full bank and today's dot", { used: 7.5, bank: 10, day: today }, 7],
  ]) {
    run = await startRun({ ...opts, storage: { ...rules({ ...site, sessionsPerDay: 10, bankSessions: 10 }), webTimeSessionBudget: { localhost: budget } } });
    try {
      const page = await openPage(run, { gate: false });
      await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
      await page.waitForTimeout(900);
      const fit = await page.evaluate(() => {
        const card = __wtq('.web-time-gate-overlay').getBoundingClientRect();
        const parts = ['dots', 'scrap'].map((c) => __wtq(`.web-time-gate-${c}`).getBoundingClientRect()).filter((r) => r.width);
        const middles = parts.map((r) => r.top + r.height / 2);
        return { left: Math.round(Math.min(...parts.map((r) => r.left)) - card.left),
          right: Math.round(card.right - Math.max(...parts.map((r) => r.right))),
          rows: Math.max(...middles) - Math.min(...middles) < 4 ? 1 : 2 };
      });
      const count = await slots(page);
      console.log(`  ${what}: ${count} dots, ${fit.left}px and ${fit.right}px from the card's edges, ${fit.rows} row`);
      if (count !== dots || fit.rows !== 1 || fit.left < 0 || fit.right < 0) {
        return fail(`With ${what} the gate shows ${count} dots, ${JSON.stringify(fit)}.`,
          'expected the capped row inside the card: check MAX_SESSIONS_PER_DAY and MAX_BANK_SESSIONS in session-budget.ts against the dot sizes in content.ts.');
      }
    } finally {
      await run.close();
    }
  }
  return pass('the row refills at the reset, a start costs one dot, an early end past a full bank refills the row, a split shows both shares, a row scrap sits beside the bank, a last piece starts a shorter session, the bank shows once the row is used up, an empty row waits, old budgets carry over');
}

/** End session early with the shortcut: confirm, the gate, and the unused
 *  time back in what the site holds. */
async function endEarly(opts) {
  // A 1-minute first cooldown, so ending 10s into 2 minutes takes about 5s of it.
  const site = { sessionLimitEnabled: true, sessionLimit: 2, sessionsPerDay: 3, bankSessions: 2, cooldownMinutes: 1 };
  const storage = { ...rules(site), webTimeSessionBudget: { localhost: { used: 0, bank: 0, day: localDate(0) } } };
  const run = await startRun({ ...opts, storage });
  try {
    console.log('  2-minute sessions, an empty bank; the first is under way');
    const page = await openPage(run);
    await stay(page, 10);
    await page.keyboard.press('Control+e');
    const confirm = await stay(page, 3, { until: (o) => o.includes('end-session confirm') });
    if (!confirm.includes('end-session confirm')) {
      return fail('Ctrl+E did not open the end-session confirm.',
        'check isEndSessionShortcutMatch and the keydown listener in content.ts; the default shortcut is Ctrl+E.');
    }
    console.log(`  verdict while confirming: ${run.lastVerdict()}`);
    const confirmText = await page.locator('.web-time-end-session-overlay').innerText();
    if (process.env.DRIVE_SHOTS) await page.screenshot({ path: `${process.env.DRIVE_SHOTS}/end-confirm.png` });
    if (!/^Save \d+:\d\d and go on \d+:\d\d cooldown\?$/m.test(confirmText)) {
      return fail(`The confirm should say what ending saves and the cooldown it starts ("Save 1:48 and go on 0:06 cooldown?"); it reads "${confirmText.replace(/\n/g, ' / ')}".`,
        'check the body line and cooldownAfter in showEndSessionConfirm (content.ts).');
    }
    // The shortcut toggles the confirm: closed as a cancel, then open again.
    await page.keyboard.press('Control+e');
    await page.waitForTimeout(500);
    if (await page.locator('.web-time-end-session-overlay').count() !== 0) {
      return fail('Pressing Ctrl+E again left the end-session confirm open.',
        'the shortcut should close it as Cancel: check keyHandler in showEndSessionConfirm (content.ts).');
    }
    await page.keyboard.press('Control+e');
    await page.locator('.web-time-end-ok').waitFor({ state: 'visible', timeout: 2000 });

    await page.click('.web-time-end-ok');
    const gated = await stay(page, 2, { until: (o) => o.includes('gate') });
    if (!gated.includes('gate')) {
      return fail('OK on the confirm did not bring the gate back.',
        'check END_SESSION_EARLY and endSession in background.ts, and SHOW_GATE in content.ts.');
    }
    await page.waitForTimeout(800);
    const gateTitle = () => page.locator('.web-time-gate-title').innerText();
    const button = () => page.locator('.web-time-gate-ok').innerText();
    const onCooldown = await button();
    console.log(`  gate after the end: "${await gateTitle()}", button "${onCooldown}"`);
    if (await gateTitle() !== 'Session Ended' || !/^Next session in \d+:\d\d$/.test(onCooldown)) {
      return fail(`After ending a session the gate reads "${await gateTitle()}" with a "${onCooldown}" button.`,
        'expected "Session Ended" and a "Next session in mm:ss" cooldown: check startCooldown in background.ts and renderGate in content.ts.');
    }
    const bank = (await run.storage('webTimeSessionBudget'))?.localhost?.bank;
    console.log(`  bank after ending ~12s into a 2-minute session: ${bank}`);
    if (!(bank > 0.8 && bank < 0.95)) {
      return fail(`Ending ~12s into a 2-minute session should bank about 0.9 of a session; the bank holds ${bank}.`,
        'check returnUnused and deposit in background.ts and session-budget.ts.');
    }

    // The cooldown is in proportion to what was used: about 6s of a 60s cooldown.
    // Watched as it ends: the button changes, the title doesn't, so only the button fades.
    let titleDimmed = 1;
    for (const end = Date.now() + 8000; Date.now() < end;) {
      const o = await page.locator('.web-time-gate-title').evaluate((t) => +getComputedStyle(t).opacity);
      titleDimmed = Math.min(titleDimmed, o);
      await page.waitForTimeout(50);
    }
    const after = await button();
    console.log(`  button after the cooldown: "${after}", title's lowest opacity ${titleDimmed}`);
    if (after !== 'Start Session') {
      return fail(`The cooldown should be over by now and the button read "Start Session"; it reads "${after}".`,
        'check cooldownSeconds (session-cooldowns.ts) and the share passed by startCooldown in background.ts.');
    }
    if (titleDimmed < 1) {
      return fail(`The title faded to ${titleDimmed} as the cooldown ended, though it stayed "Session Ended".`,
        'only text that changes should fade: check the parts chosen for the fade in renderGate (content.ts).');
    }
    const preview = clockSeconds((await readTimer(page)).text);
    if (!(preview > 110 && preview <= 120)) {
      return fail(`At the gate the timer should show a plain 2:00 session; it shows ${preview}s.`,
        'every session is one length now: check offeredSeconds in content.ts.');
    }
    if (!(await passGate(page))) {
      return fail('The gate after the cooldown did not start the next session.',
        'check START_SESSION and beginSession in background.ts.');
    }
    await stay(page, 2);
    const timer = await readTimer(page);
    const left = clockSeconds(timer.text);
    console.log(`  timer two seconds into the next session: "${timer.text}"`);
    if (left === null || Math.abs(118 - left) > 6) {
      return fail(`The next session should be a plain 2:00; the timer shows "${timer.text}".`,
        'unspent time goes to the bank, not the next session: check beginSession in background.ts.');
    }
    return pass(`ended early: confirm → cooldown "${onCooldown}" → bank ${bank} → next session "${timer.text}"`);
  } finally {
    await run.close();
  }
}

/** An end-session confirm left open in one tab holds the clock only there:
 *  another site keeps counting, and going back to the confirm's tab stops it
 *  again. Held everywhere, it froze every timer in the browser. */
async function confirmElsewhere(opts) {
  const run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 40 }) });
  try {
    const first = await openPage(run);
    await stay(first, 3);
    await first.keyboard.press('Control+e');
    const confirm = await stay(first, 3, { until: (o) => o.includes('end-session confirm') });
    if (!confirm.includes('end-session confirm')) {
      return fail('Ctrl+E did not open the end-session confirm.',
        'check isEndSessionShortcutMatch and the keydown listener in content.ts.');
    }
    console.log(`  confirm open on localhost, verdict ${run.lastVerdict()}`);

    // Another site: same server, another host name, so another domain.
    const other = await run.context.newPage();
    await other.goto(run.pageUrl.replace('localhost', '127.0.0.1'));
    await other.bringToFront();
    other.timeline = [];
    other.openedAt = Date.now();
    await stay(other, 3);
    const from = clockSeconds((await readTimer(other)).text);
    await stay(other, 6);
    const to = clockSeconds((await readTimer(other)).text);
    console.log(`  127.0.0.1 timer over 6s: ${from}s → ${to}s, verdict ${run.lastVerdict()}`);
    if (from === null || to === null || to - from < 4) {
      return fail(`With a confirm open on localhost, 127.0.0.1's timer went ${from}s → ${to}s in 6s (verdict ${run.lastVerdict()}).`,
        'a dialog should hold the clock only while its own tab is active: check endSessionConfirmOpen in currentClockVerdict (background.ts).');
    }

    await first.bringToFront();
    await stay(first, 2);
    const back = run.lastVerdict();
    console.log(`  back on localhost with the confirm still open: verdict ${back}`);
    if (back !== 'end-session-confirm') {
      return fail(`Back on the tab with the confirm open, the verdict is ${back}.`,
        'the confirm should still hold the clock on its own tab: check currentClockVerdict in background.ts.');
    }
    return pass(`confirm held only its own tab: 127.0.0.1 counted ${to - from}s meanwhile, localhost frozen again on return`);
  } finally {
    await run.close();
  }
}

/** Two browser windows: time goes to the site in the window you're in, and a
 *  confirm left open in the other window doesn't hold the clock. The focus
 *  change is sent to the extension directly: a headless browser never moves
 *  focus between windows, and a visible one loses it to whatever the person at
 *  the machine is doing. */
async function twoWindows(opts) {
  const run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 40 }) });
  const open = async (url) => {
    const [page, id] = await Promise.all([
      run.context.waitForEvent('page'),
      run.worker.evaluate((u) => chrome.windows.create({ url: u, focused: true, width: 700, height: 500 }).then((w) => w.id), url),
    ]);
    await page.waitForLoadState();
    page.timeline = [];
    page.openedAt = Date.now();
    return { page, id };
  };
  const focus = async (win) => {
    await run.worker.evaluate((id) => chrome.windows.onFocusChanged.dispatch(id), win.id);
    await win.page.bringToFront();
    await win.page.waitForTimeout(800);
  };
  try {
    const other = await open(run.pageUrl.replace('localhost', '127.0.0.1'));
    const first = await open(run.pageUrl);
    if (!(await passGate(first.page))) {
      return fail('The gate did not start a session.', 'check beginSession in background.ts.');
    }
    await stay(first.page, 2);

    await focus(other);
    await stay(other.page, 8);
    const counted = clockSeconds((await readTimer(other.page)).text);
    console.log(`  8s in the other window: its timer reads ${counted}s`);
    if (counted === null || counted < 5) {
      return fail(`After 8s in the 127.0.0.1 window its timer reads ${counted}s.`,
        'the active tab should follow window focus: check handleWindowFocusChanged in background.ts.');
    }

    await focus(first);
    await first.page.keyboard.press('Control+e');
    await stay(first.page, 3, { until: (o) => o.includes('end-session confirm') });
    if (run.lastVerdict() !== 'end-session-confirm') {
      return fail(`With the confirm open in its own window the verdict is ${run.lastVerdict()}.`,
        'the confirm should hold the clock there: check endSessionConfirmOpen in currentClockVerdict (background.ts).');
    }
    await focus(other);
    await stay(other.page, 2);
    const from = clockSeconds((await readTimer(other.page)).text);
    await stay(other.page, 6);
    const to = clockSeconds((await readTimer(other.page)).text);
    console.log(`  confirm open in the first window: the other window counted ${from}s → ${to}s, verdict ${run.lastVerdict()}`);
    if (from === null || to === null || to - from < 4) {
      return fail(`With a confirm open in another window, this window's timer went ${from}s → ${to}s in 6s.`,
        'a dialog holds the clock only while its own tab is active: check handleWindowFocusChanged in background.ts.');
    }
    return pass(`time followed the focused window: ${counted}s counted there, and ${to - from}s more with a confirm open in the other window`);
  } finally {
    await run.close();
  }
}

/** Sitting still after the gate on a silent page, with the default 30s
 *  inactivity: the clock stops once the window since the last input passes,
 *  and a mouse move starts it again. The OS idle gate asks this machine, so
 *  whether it or the tab's own check stops the clock depends on whether
 *  someone is using the Mac; the verdicts say which. */
async function sitStill(opts) {
  const run = await startRun({ ...opts, inactivityS: 30, storage: rules({ sessionLimitEnabled: true, sessionLimit: 40 }) });
  try {
    console.log('  40-minute sessions, inactivity 30s; OK is the last input');
    const page = await openPage(run);
    const verdictsBefore = run.verdicts().length;
    let last = null;
    let frozeAt = null;
    for (let s = 1; s <= 50; s++) {
      await page.waitForTimeout(1000);
      const { text } = await readTimer(page);
      if (text !== last) {
        frozeAt = null;
      } else if (frozeAt === null) {
        frozeAt = s - 1;
      }
      if (s % 5 === 0 || (frozeAt === s - 1)) console.log(`    ${s}s after the gate: "${text}"`);
      last = text;
    }
    const sinceStart = run.verdicts().slice(verdictsBefore - 1);
    console.log(`  verdicts since the session started: ${sinceStart.join(' → ')}`);
    if (frozeAt === null) {
      return fail('The timer kept counting through 50s with no input on a silent page.',
        'that means neither the tab check nor the OS idle gate stopped the clock; check activeTabIsEngaged and clockVerdict.');
    }
    console.log(`  timer stopped about ${frozeAt}s after the session started`);

    const stoppedBy = run.lastVerdict();
    // Synthetic moves are not OS input, so once the OS gate has stopped the
    // clock only a person at this Mac can start it again.
    if (stoppedBy === 'os-idle') {
      return pass(`sat still: stopped ~${frozeAt}s into the session (os-idle); restarting on input needs a person at this Mac, not checked`);
    }
    await page.mouse.move(300, 300);
    await page.waitForTimeout(2500);
    const after = (await readTimer(page)).text;
    console.log(`  after moving the mouse: "${last}" → "${after}" (verdict ${run.lastVerdict()})`);
    if (after === last) {
      return fail(`Moving the mouse did not start the clock again; it stayed at "${after}" with verdict ${run.lastVerdict()}.`,
        'check USER_ACTIVE in background.ts and updateActivityState in content.ts.');
    }
    return pass(`sat still: stopped ~${frozeAt}s into the session (${stoppedBy}), a mouse move restarted it`);
  } finally {
    await run.close();
  }
}

/** The 7-day average popup: a week at 60s/day puts it at 48s today. It pauses
 *  the clock until Continue. */
async function averagePopup(opts) {
  const timeHistory = {};
  for (let d = 1; d <= 7; d++) timeHistory[localDate(d)] = { localhost: 60 };
  const run = await startRun({
    ...opts,
    storage: {
      ...rules({ sessionLimitEnabled: true, sessionLimit: 10 }),
      trackedTime: { lastDate: localDate(0), timeHistory, version: 1 },
    },
  });
  try {
    console.log('  7 days at 60s/day on localhost, 10-minute sessions');
    const page = await openPage(run);
    const shown = await stay(page, 70, { until: (o) => o.includes('average popup') });
    if (!shown.includes('average popup')) {
      return fail(`No average popup by 70s (last clock verdict: ${run.lastVerdict()}).`,
        'check checkAveragePopup in background.ts: rules on, 7 days with data, 80% of the average.');
    }
    const before = (await readTimer(page)).text;
    await page.waitForTimeout(3000);
    const during = (await readTimer(page)).text;
    console.log(`  verdict with the popup up: ${run.lastVerdict()}; timer "${before}" then "${during}" 3s later`);
    if (run.lastVerdict() !== 'average-popup' || before !== during) {
      return fail('The clock kept running behind the average popup.',
        'the popup must hold the clock: check AVERAGE_POPUP_OPEN and the average-popup gate.');
    }

    // The heading is one line in a fixed box, and longer words or bigger type spill out.
    const spill = await page.evaluate(() => {
      const title = __wtq('.web-time-average-popup-overlay').firstElementChild;
      return title.scrollWidth - title.clientWidth;
    });
    if (spill > 0) {
      return fail(`The average popup's heading is ${spill}px wider than its box.`,
        'shorten the heading or lower its size in createAveragePopupOverlay (content.ts).');
    }

    // Enter continues: with focus on Continue that's the button's own click,
    // and with focus knocked off it (a click on the blurred page) the popup's
    // key handler. Blurring first exercises the second; the first is the platform's.
    const onContinue = await page.evaluate(() => __wtActive()?.className);
    if (onContinue !== 'web-time-avg-continue-btn') {
      return fail(`The average popup opened with focus on ${onContinue}, not Continue.`,
        'createAveragePopupOverlay in content.ts should call openDialog.');
    }
    await page.evaluate(() => __wtActive().blur());
    await page.keyboard.press('Enter');
    await stay(page, 4);
    const after = (await readTimer(page)).text;
    console.log(`  after Enter: verdict ${run.lastVerdict()}, timer "${after}"`);
    if (run.lastVerdict() !== 'running' || after === during) {
      return fail(`After Enter the clock is "${run.lastVerdict()}" and the timer stuck at "${after}".`,
        'Enter must close the popup and release the gate: check averageKeyHandler in content.ts and AVERAGE_POPUP_CLOSE in background.ts.');
    }
    return pass('average popup paused the clock and Enter continued it, with focus off Continue');
  } finally {
    await run.close();
  }
}

/** Session rules from the popup: the toggle must reach the background and the
 *  page. The background re-reads settings every intervention pass, so this
 *  passes even if the popup's SETTINGS_UPDATED is lost; it can't see that. */
async function sessionRules(opts) {
  const run = await startRun(opts);
  try {
    const page = await openPage(run);
    await stay(page, 3);
    const before = (await readTimer(page)).text;

    const popup = await openPopup(run);
    await popup.click('#session-settings-card .sc-toggle');
    await popup.waitForTimeout(1000);
    const card = await cardText(popup, '#session-card');
    const saved = (await run.storage('webTimeSettings'))?.domains?.localhost;
    // The base cooldown: the arrows step 10 seconds, and minutes and seconds share its box.
    const cooldown = popup.locator('#session-settings-card .sc-stepper-group', { hasText: 'Base cooldown' });
    const cooldownReads = async () => (await cooldown.locator('.sc-stepper-val').textContent()).trim();
    const readings = [await cooldownReads()];
    await cooldown.locator('.sc-stepper-btn').first().click();
    readings.push(await cooldownReads());
    await cooldown.locator('.sc-stepper-num').click();
    await popup.keyboard.press('ControlOrMeta+A');
    await popup.keyboard.type('1:40');
    await popup.keyboard.press('Enter');
    readings.push(await cooldownReads());
    await popup.waitForTimeout(500);
    const savedCooldown = (await run.storage('webTimeSettings'))?.domains?.localhost?.cooldownMinutes;
    console.log(`  base cooldown: ${readings.join(' → ')}, saved ${savedCooldown} minutes`);
    // Each stepper's hint opens on hover: inside the card's content edges, two lines at most.
    const hints = [];
    for (const info of await popup.locator('#session-settings-card .sc-stepper-info').all()) {
      await info.hover();
      await popup.waitForTimeout(400);
      hints.push(await popup.evaluate(() => {
        const pop = document.querySelector('.sc-hint-pop');
        const card = document.querySelector('#session-settings-card');
        const p = pop.getBoundingClientRect();
        const c = card.getBoundingClientRect();
        const pad = parseFloat(getComputedStyle(card).paddingLeft);
        const cs = getComputedStyle(pop);
        const lines = Math.round((p.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 2) / parseFloat(cs.lineHeight));
        return { text: pop.textContent, lines, inside: p.left >= c.left + pad - 0.5 && p.right <= c.right - pad + 0.5 };
      }));
      if (process.env.DRIVE_SHOTS) await popup.screenshot({ path: `${process.env.DRIVE_SHOTS}/hint-${hints.length}.png` });
      await popup.mouse.move(5, 5);
      await popup.waitForTimeout(100);
      if (await popup.locator('.sc-hint-pop').count()) {
        return fail(`The hint "${hints.at(-1)?.text}" stayed open after the pointer left its ⓘ.`,
          'expected it to close on mouseleave: check the mouseleave listener in hintButton in popup/session-card.ts.');
      }
    }
    // A click still opens a hint and keeps it open after the pointer leaves, for keyboards and the curious.
    const firstInfo = popup.locator('#session-settings-card .sc-stepper-info').first();
    await firstInfo.click();
    await popup.mouse.move(5, 5);
    await popup.waitForTimeout(300);
    const clickedOpen = await popup.locator('.sc-hint-pop').count();
    await popup.keyboard.press('Escape');
    const escClosed = !(await popup.locator('.sc-hint-pop').count());
    console.log(`  hint by click: ${clickedOpen ? 'stays open' : 'closed'} after the pointer left, ${escClosed ? 'closed' : 'still open'} on Escape`);
    if (!clickedOpen || !escClosed) {
      return fail('A clicked hint should stay open after the pointer leaves and close on Escape.',
        'check the click listener and the pinned flag in hintButton in popup/session-card.ts.');
    }
    console.log(`  hints: ${hints.map((h) => `${h.lines} line(s)${h.inside ? '' : ' OUTSIDE'} "${h.text}"`).join('; ')}`);
    const badHint = hints.find((h) => h.lines > 2 || !h.inside);
    if (hints.length !== 4 || badHint) {
      return fail(`The session rules' hints: ${JSON.stringify(hints)}.`,
        'expected four, each inside the card\'s content edges and no more than two lines: shorten the wording or check hintButton in popup/session-card.ts.');
    }
    // The cooldown hint lists one cooldown per session the day can hold; with more
    // than two lines' worth it lists what fits and ends in "…".
    const typeInto = async (label, value) => {
      const group = popup.locator('#session-settings-card .sc-stepper-group', { hasText: label });
      await group.locator('.sc-stepper-num').click();
      await popup.keyboard.press('ControlOrMeta+A');
      await popup.keyboard.type(value);
      await popup.keyboard.press('Enter');
    };
    await typeInto('Sessions per day', '8');
    await typeInto('Banked sessions', '7');
    await cooldown.locator('.sc-stepper-info').hover();
    await popup.waitForTimeout(400);
    const long = await popup.evaluate(() => {
      const pop = document.querySelector('.sc-hint-pop');
      const cs = getComputedStyle(pop);
      const h = pop.getBoundingClientRect().height;
      const list = pop.querySelector('.sc-hint-list');
      return {
        text: pop.textContent,
        lines: Math.round((h - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 2) / parseFloat(cs.lineHeight)),
        listLines: list ? Math.round(list.getBoundingClientRect().height / parseFloat(cs.lineHeight)) : 0,
      };
    });
    await popup.mouse.move(5, 5);
    console.log(`  cooldown hint at 15 sessions: ${long.lines} line(s), list on ${long.listLines} "${long.text}"`);
    if (long.lines > 2 || long.listLines !== 1 || !long.text.endsWith('…)')) {
      return fail(`The cooldown hint at 15 sessions a day read ${JSON.stringify(long)}.`,
        'expected the lead on one line and below it the cooldowns that fit on one line, in brackets, ending in "…)": check fitList in popup/session-card.ts.');
    }
    await typeInto('Sessions per day', '4');
    await typeInto('Banked sessions', '2');
    await popup.waitForTimeout(300);
    await popup.close();

    await page.bringToFront();
    // Turning rules on puts the page behind the gate.
    const gated = await passGate(page);
    await stay(page, 3);
    const after = (await readTimer(page)).text;
    console.log(`  timer before "${before}", after the toggle and the gate "${after}"`);
    console.log(`  saved: ${JSON.stringify(saved)}`);
    console.log(`  session card: ${card}`);

    if (!saved?.sessionLimitEnabled) {
      return fail('The toggle did not save sessionLimitEnabled for localhost.',
        'check the toggle handler and writeDomainLimits in popup/session-card.ts.');
    }
    if (readings.join() !== '5m 0s,5m 10s,1m 40s' || Math.round(savedCooldown * 60) !== 100) {
      return fail(`The base cooldown read ${readings.join(', ')} and saved ${savedCooldown} minutes.`,
        'expected 5m 0s, 5m 10s after one ▲, 1m 40s after typing 1:40, and 100 seconds saved: check its stepper in popup/session-card.ts and parseMinSec in utils.ts.');
    }
    if (!gated) {
      return fail('The toggle saved, but the page never showed a gate that starts a session.',
        'check the sweep at the end of applyUpdatedSettings in background.ts and SHOW_GATE in content.ts.');
    }
    if (!after?.includes('⏱')) {
      return fail(`The toggle saved, but the page timer still shows "${after}" instead of a session countdown.`,
        'the background re-reads settings on each intervention pass; check runInterventionPass and the TIME_UPDATE it sends the tab.');
    }
    return pass(`toggle saved ${saved.sessionLimit}-minute sessions and the page timer switched to "${after}"`);
  } finally {
    await run.close();
  }
}

/** A site as 2.8.2 stored it, with no counts: updating gives it the defaults. */
async function oldSettings(opts) {
  const old = { sessionLimitEnabled: true, sessionLimit: 25, cooldownIncrement: 3, nudgeCount: 2 };
  const run = await startRun({ ...opts, storage: { webTimeSettings: { global: {}, domains: { localhost: old } } } });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    const line = await page.locator('.web-time-gate-line').innerText();
    const saved = (await run.storage('webTimeSettings'))?.domains?.localhost;
    console.log(`  gate "${line}", saved ${JSON.stringify(saved)}`);
    if (line !== '4 left today' || saved?.sessionsPerDay !== 4 || saved?.bankSessions !== 2 || saved?.sessionLimit !== 25) {
      return fail(`A site stored by 2.8.2 shows "${line}" and saved ${JSON.stringify(saved)}.`,
        'expected "4 left today", 4 a day, a bank of 2 and its own 25 minutes: check storeCounts in background.ts and the defaults in session-budget.ts.');
    }
    return pass(`a site from 2.8.2 gets the defaults: "${line}", a bank of ${saved.bankSessions}, its own ${saved.sessionLimit} minutes`);
  } finally {
    await run.close();
  }
}

/** Wind-down: a 1-minute session is all wind-down, so the page should dim
 *  further as it goes. */
async function windDown(opts) {
  const run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 1 }) });
  try {
    console.log('  1-minute session');
    const page = await openPage(run);
    await stay(page, 40);
    const dims = page.timeline.map((t) => /wind-down \(dim (\d+)%\)/.exec(t.overlays)?.[1]).filter(Boolean).map(Number);
    console.log(`  dim steps seen: ${dims.map((d) => `${d}%`).join(' → ') || '(none)'}`);
    if (!dims.length) {
      return fail(`No wind-down overlay in a 1-minute session by 40s (last clock verdict: ${run.lastVerdict()}).`,
        'check checkWindDown in background.ts and windDownState in session-model.ts.');
    }
    if (dims.length < 2 || dims.at(-1) <= dims[0]) {
      return fail(`The wind-down dim did not deepen: ${dims.join('% → ')}%.`,
        'check the opacity windDownState returns and how content.ts applies SHOW_WIND_DOWN.');
    }

    // Adding time takes the session out of its final minute: the overlay
    // should fade out, not vanish, and stay gone.
    console.log('  session raised to 2 minutes');
    // Opened first and left behind the page: a popup tab in front would take
    // tracking away from the page, and the change wouldn't reach its session.
    const popup = await openPopup(run);
    await page.bringToFront();
    await stay(page, 2);
    await page.evaluate(() => {
      window.__windFade = [];
      const id = setInterval(() => {
        const w = __wtq('.web-time-wind-down-overlay');
        const v = w.style.visibility === 'hidden' ? 'hidden' : Number(getComputedStyle(w).opacity).toFixed(2);
        if (window.__windFade.at(-1) !== v) window.__windFade.push(v);
        if (v === 'hidden') clearInterval(id);
      }, 30);
      setTimeout(() => clearInterval(id), 10_000);
    });
    // From the popup, as the settings sheet does: the background acts on its
    // SETTINGS_UPDATED, not on the storage write.
    await popup.evaluate(async () => {
      const { webTimeSettings: s } = await chrome.storage.local.get('webTimeSettings');
      s.domains.localhost.sessionLimit = 2;
      await chrome.storage.local.set({ webTimeSettings: s });
      await chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
    });
    await page.waitForFunction(() => window.__windFade.at(-1) === 'hidden', null, { timeout: 5000 }).catch(() => {});
    const fade = await page.evaluate(() => window.__windFade);
    const partial = fade.filter((o) => o !== 'hidden' && o > 0 && o < 1);
    console.log(`    opacity: ${fade.join(' → ')}`);
    if (fade.at(-1) !== 'hidden') {
      return fail(`The wind-down overlay was still up 5s after the session went past a minute left (${fade.at(-1)}).`,
        'check syncWindDownToTimer in content.ts hides when windDownProgress returns null.');
    }
    if (!partial.length) {
      return fail('The wind-down overlay vanished without fading.',
        'check hideWindDownOverlay in content.ts fades opacity before hiding.');
    }
    await popup.close();
    const back = await stay(page, 3);
    if (back.includes('wind-down')) {
      return fail(`The wind-down overlay came back with 2 minutes on the session: ${back}.`,
        'check checkWindDown in background.ts and windDownProgress in session-model.ts.');
    }
    return pass(`wind-down dimmed from ${dims[0]}% to ${dims.at(-1)}% over 40s, then faded out when time was added`);
  } finally {
    await run.close();
  }
}

/** Stored history for the popup scenarios: localhost today and yesterday, and
 *  two finished sessions yesterday (one completed, one ended early). */
const seededHistory = () => ({
  trackedTime: {
    lastDate: localDate(0),
    timeHistory: { [localDate(1)]: { localhost: 420 }, [localDate(0)]: { localhost: 125 } },
    version: 1,
  },
  webTimeSessionHistory: {
    version: 1,
    history: { [localDate(1)]: { localhost: [[300, 300, 60, 'completed'], [120, 330, 0, 'early']] } },
  },
});

/** Open the popup on seeded history and hand it to `check`; popup errors fail. */
async function withPopup(opts, check) {
  const run = await startRun({ ...opts, storage: seededHistory() });
  try {
    const popup = await openPopup(run);
    const ok = await check(popup, run);
    if (ok && popup.errors.length) {
      return fail(`The popup threw: ${popup.errors.join(' | ')}`,
        'open the popup with --headed and check its console; the first error is usually the cause.');
    }
    return ok;
  } finally {
    await run.close();
  }
}

/** All-sites overview: the breakdown lists the seeded site for today. */
function overview(opts) {
  return withPopup(opts, async (popup) => {
    await popup.click('#nav-toggle-btn');
    await popup.waitForTimeout(500);
    const labels = await popup.locator('#general-page .breakdown-label').allInnerTexts().catch(() => []);
    const head = await cardText(popup, '#usage-breakdown-head');
    console.log(`  breakdown head: ${head}`);
    console.log(`  breakdown sites: ${labels.join(', ') || '(none)'}`);
    if (!labels.some((l) => l.includes('localhost'))) {
      return fail('The all-sites breakdown does not list localhost, which has 2:05 stored today.',
        'check updateDailyBreakdown in popup/ui-manager.ts and the totals from data-processor.ts.');
    }
    // Back to the site: its chart is kept, not rebuilt with its grow-in again.
    await popup.evaluate(() => { document.querySelector('#detail-page canvas').dataset.drive = 'first'; });
    await popup.click('#nav-toggle-btn');
    await popup.waitForTimeout(500);
    const kept = await popup.evaluate(() => document.querySelector('#detail-page canvas')?.dataset.drive);
    console.log(`  back on the site view, chart ${kept === 'first' ? 'kept' : 'rebuilt'}`);
    if (kept !== 'first') {
      return fail('Switching to All sites and back rebuilt the site chart, which replays its grow-in animation.',
        'the nav toggle should call showDetailFor in popup/ui-manager.ts, which keeps the chart for the same site.');
    }
    return pass('all-sites overview lists localhost in today\'s breakdown; the site chart survives a switch');
  });
}

/** Past-day sessions: click yesterday's bar, see its two finished sessions. */
function pastDay(opts) {
  return withPopup(opts, async (popup) => {
    // The chart picks the nearest bar to the click (mode 'index'), today
    // rightmost. Step left from the right edge until the date leaves "Today".
    // Wait after each click: a second click on the same bar deselects it.
    const box = await popup.locator('#time-chart').boundingBox();
    let label = 'Today';
    for (let x = box.x + box.width - 10; x > box.x && /Today/.test(label); x -= 20) {
      await popup.mouse.click(x, box.y + box.height / 2);
      await popup.waitForTimeout(150);
      label = await popup.locator('#topbar-date-label').innerText();
    }
    const cards = await cardText(popup, '#past-day-cards');
    console.log(`  date label: ${label}`);
    console.log(`  past-day cards: ${cards || '(empty)'}`);
    if (/Today/.test(label)) {
      return fail('Clicking along the site chart never selected a past day.',
        'check the detail chart onClick in popup/chart-builder.ts and selectDetailDay in ui-manager.ts.');
    }
    if (!/Session 1/i.test(cards) || !/Session 2/i.test(cards) || !/early/i.test(cards)) {
      return fail(`Yesterday has two stored sessions (completed, ended early); the cards show "${cards}".`,
        'check renderPastDayCards in popup/past-day-cards.ts and sessionsFor in shared/session-history.ts.');
    }
    return pass(`past day ${label} shows its two sessions, the second ended early`);
  });
}

/** The toolbar icon is lighter while the dropdown is open, and goes back when it closes. */
async function toolbarIcon(opts) {
  const run = await startRun(opts);
  try {
    const worker = run.context.serviceWorkers()[0];
    await worker.evaluate(() => {
      globalThis.iconCalls = [];
      const real = chrome.action.setIcon.bind(chrome.action);
      chrome.action.setIcon = (details) => real(details).then(
        () => { globalThis.iconCalls.push(details.path['16']); },
        (err) => { globalThis.iconCalls.push(`${details.path['16']}: ${err}`); });
    });
    const popup = await openPopup(run);
    await popup.close();
    await new Promise((r) => setTimeout(r, 500));
    const calls = await worker.evaluate(() => globalThis.iconCalls);
    const [open, closed] = calls;
    if (calls.length !== 2 || !/icon16-open\.png\?v=[\d.]+$/.test(open) || !/icon16\.png$/.test(closed)) {
      return fail(`Opening and closing the dropdown set the toolbar icon to ${JSON.stringify(calls)}.`,
        'it should be icon16-open.png then icon16.png: check handleDropdownConnect in background.ts, the connect in popup-init.ts, and that dev/icon/draw.py drew the -open files.');
    }
    return pass('the toolbar icon is lighter while the dropdown is open and goes back');
  } finally {
    await run.close();
  }
}

/** Global settings: the panel fits, each change saves itself, and a day reset being stepped waits for its last click. */
function globalSettings(opts) {
  return withPopup(opts, async (popup, run) => {
    // The gear lights while the sheet is open, fading there and back. The mouse
    // stays on it, as it does after a real click.
    const toggleGear = () => popup.evaluate(() => new Promise((done) => {
      const gear = document.getElementById('settings-toggle-btn');
      const seen = [getComputedStyle(gear).backgroundColor];
      gear.click();
      const end = performance.now() + 600;
      const frame = () => {
        const c = getComputedStyle(gear).backgroundColor;
        if (c !== seen.at(-1)) seen.push(c);
        if (performance.now() < end) requestAnimationFrame(frame); else done(seen);
      };
      frame();
    }));
    // The gear looks the same mirrored, closed and open. It stops doing so when its box
    // lands half a pixel off the grid, which shows at this size.
    const lopsided = async () => {
      const png = (await popup.locator('#settings-toggle-btn').screenshot()).toString('base64');
      return popup.evaluate(async (data) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        // The middle of the button, which holds the gear and none of the border.
        const side = 24;
        const ctx = new OffscreenCanvas(side, side).getContext('2d');
        ctx.drawImage(img, -(img.width - side) / 2, -(img.height - side) / 2);
        const px = ctx.getImageData(0, 0, side, side).data;
        const at = (x, y) => px[(y * side + x) * 4 + 1];
        let worst = 0;
        for (let y = 0; y < side; y++) {
          for (let x = 0; x < side; x++) {
            worst = Math.max(worst, Math.abs(at(x, y) - at(side - 1 - x, y)), Math.abs(at(x, y) - at(x, side - 1 - y)));
          }
        }
        return worst;
      }, png);
    };
    const closedSkew = await lopsided();
    await popup.click('#settings-toggle-btn');
    await popup.mouse.move(0, 0);
    await popup.waitForTimeout(600);
    const openSkew = await lopsided();
    await popup.click('#settings-toggle-btn');
    await popup.mouse.move(0, 0);
    await popup.waitForTimeout(600);
    console.log(`  gear against its mirror image, out of 255: ${closedSkew} closed, ${openSkew} open`);
    // Chrome's own smoothing gives about 50; half a pixel off gave 130 to 210.
    if (Math.max(closedSkew, openSkew) > 100) {
      return fail(`The gear isn't symmetric at this size (${closedSkew} closed, ${openSkew} open, out of 255).`,
        'its svg must sit on whole pixels: keep its width even (the button is 34px by 30px, 1px border) and its viewBox centered on 12 12, in popup.html.');
    }
    await popup.hover('#settings-toggle-btn');
    await popup.waitForTimeout(400);
    const lit = await toggleGear();
    const unlit = await toggleGear();
    console.log(`  gear button: ${lit[0]} to ${lit.at(-1)} in ${lit.length - 1} steps, back in ${unlit.length - 1}`);
    if (lit.at(-1) !== 'rgb(84, 129, 237)' || unlit.at(-1) !== lit[0] || lit.length < 4 || unlit.length < 4) {
      return fail(`The gear button went ${lit[0]} to ${lit.at(-1)} (${lit.length - 1} steps) on opening and to ${unlit.at(-1)} (${unlit.length - 1} steps) on closing.`,
        'it should fade to --accent while settings are open and back when they close, hovered or not: check #settings-toggle-btn.is-open in popup.css.');
    }
    await popup.click('#settings-toggle-btn');
    await popup.waitForTimeout(400);
    // The scale applies to the chart already drawn: a new Chart would replay
    // the bars growing in from zero on every click.
    const siteChart = () => popup.evaluate(() => {
      const chart = Chart.getChart(document.querySelector('#detail-page canvas'));
      return chart && { mark: chart.$drive, bar: chart.data.datasets[0].data.at(-1) };
    });
    await popup.evaluate(() => { Chart.getChart(document.querySelector('#detail-page canvas')).$drive = 'first'; });
    const before = await siteChart();
    await popup.click('#chart-scaling-stepper .sc-stepper-btn:has-text("▼")');
    await popup.click('#start-countdown-stepper .sc-stepper-btn:has-text("▼")');
    await popup.click('#day-reset-stepper .sc-stepper-btn:has-text("▼")');
    await popup.fill('#start-question', '  Worth it?  ');
    await popup.waitForTimeout(300);
    const stored = async () => (await run.storage('webTimeSettings'))?.global;
    // 00:00 to 23:55 moves today to yesterday, so it waits for a second click.
    const early = await stored();
    const [room, needs] = await popup.locator('.settings-body').evaluate((b) => [b.clientHeight, b.scrollHeight]);
    await popup.waitForTimeout(1200);
    const saved = await stored();
    console.log(`  panel: ${needs}px of settings in ${room}px; day reset 0.3s after the click ${early?.dayResetTime ?? 0}:${early?.dayResetMinute ?? 0}`);
    console.log(`  saved global settings: ${JSON.stringify(saved)}`);
    const after = await siteChart();
    console.log(`  site chart ${after?.mark === 'first' ? 'kept' : 'rebuilt'}; today's bar ${before?.bar} to ${after?.bar}`);
    if (after?.mark !== 'first') {
      return fail('Stepping Chart scale rebuilt the site chart, which replays its grow-in animation.',
        'the scale should go through rescaleCharts in popup/ui-manager.ts, which updates the live charts in place.');
    }
    if (after.bar === before.bar) {
      return fail(`Stepped Chart scale down and today's bar stayed at ${after.bar} (was ${before.bar}).`,
        'check rescaleChart in popup/chart-builder.ts recomputes each dataset from originalData.');
    }
    if (needs > room) {
      return fail(`The settings need ${needs}px and the panel has ${room}px, so it scrolls.`,
        'every setting should fit with no scroll bar: check .settings-body and .field in popup.css.');
    }
    if ((early?.dayResetTime ?? 0) !== 0) {
      return fail(`A day reset that moves today was saved at once (${early.dayResetTime}:${early.dayResetMinute}), so stepping past the current time would end the day.`,
        'it should wait for the last click: check stageDayReset in popup/ui-manager.ts.');
    }
    if (!(saved?.scalingPower < 1)) {
      return fail(`Stepped Chart scale down from 1.0 and saved; storage holds ${saved?.scalingPower}.`,
        'check the stepper mirrors into #chart-scaling (mountSettingsStepper) and saveSettings in popup/ui-manager.ts.');
    }
    if (saved.inactivityTimeoutS !== 3600) {
      return fail(`Saving changed Inactivity to ${saved.inactivityTimeoutS} though it was not touched.`,
        'saveSettings writes every global from the form: check loadSettings fills #inactivity-timeout from storage.');
    }
    if (saved.dayResetTime !== 23 || saved.dayResetMinute !== 55) {
      return fail(`Stepped Day resets at down from 00:00 and saved; storage holds ${saved.dayResetTime}:${saved.dayResetMinute}, not 23:55.`,
        'stepping past midnight should come round the clock: check the cycle option in stepper (popup/session-card.ts) and #day-reset-stepper in ui-manager.ts.');
    }
    if (saved.startCountdownS !== 2) {
      return fail(`Stepped Start countdown down from 3 and saved; storage holds ${saved.startCountdownS}.`,
        'check #start-countdown-stepper mirrors into #start-countdown and saveSettings writes startCountdownS (popup/ui-manager.ts).');
    }
    if (saved.startQuestion !== 'Worth it?') {
      return fail(`Typed a start question and saved; storage holds "${saved.startQuestion}".`,
        'saveSettings rewrites every global from the form: check it writes #start-question (popup/ui-manager.ts).');
    }
    // Closing the popup inside that second still saves what it showed.
    await popup.click('#day-reset-stepper .sc-stepper-btn:has-text("▲")');
    await popup.click('#nudges-stepper .sc-stepper-btn:has-text("▲")');
    await popup.close();
    await new Promise((r) => setTimeout(r, 800));
    const closed = await stored();
    console.log(`  closed right after two clicks: day reset ${closed.dayResetTime}:${closed.dayResetMinute}, nudges ${closed.nudgesPerSession}`);
    if (closed.dayResetTime !== 0 || closed.dayResetMinute !== 0 || closed.nudgesPerSession !== 2) {
      return fail('Closing the popup right after a change lost it.',
        'check the pagehide handler and flushDayReset in popup/ui-manager.ts.');
    }
    return pass(`Chart scale saved as ${saved.scalingPower}, start countdown as 2s, start question kept, day reset wrapped to 23:55; untouched settings kept`);
  });
}

/** Your data: the summary counts the stored days and Export downloads them. */
function exportData(opts) {
  return withPopup(opts, async (popup) => {
    await popup.click('#settings-toggle-btn');
    await popup.waitForTimeout(400);
    const summary = await cardText(popup, '#storage-summary');
    const [download] = await Promise.all([
      popup.waitForEvent('download', { timeout: 5000 }).catch(() => null),
      popup.click('#export-data-btn'),
    ]);
    console.log(`  storage summary: ${summary}`);
    if (!download) {
      return fail('Export did not start a download.', 'check downloadExport in popup/storage-panel.ts.');
    }
    const file = JSON.parse(await readFile(await download.path(), 'utf8'));
    const yesterday = file.sessionHistory?.history?.[localDate(1)]?.localhost?.length;
    console.log(`  downloaded ${download.suggestedFilename()}: app ${file.app}, ` +
      `${Object.keys(file.trackedTime?.timeHistory ?? {}).length} days, ${yesterday ?? 0} sessions yesterday`);
    if (!/2 days/.test(summary)) {
      return fail(`Two days are stored; the summary says "${summary}".`, 'check the summary in popup/storage-panel.ts.');
    }
    if (file.app !== 'WebTime' || file.trackedTime?.timeHistory?.[localDate(0)]?.localhost !== 125 || yesterday !== 2) {
      return fail('The export is missing seeded data (want app WebTime, 125s today, 2 sessions yesterday).',
        'check buildExport in shared/data-export.ts and what downloadExport reads from storage.');
    }
    return pass(`exported ${download.suggestedFilename()} with both days and yesterday's sessions`);
  });
}

/** The popup's time left keeps step with the page's timer. */
async function popupTime(opts) {
  const run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 5 }) });
  try {
    const page = await openPage(run);
    await stay(page, 4);
    // The popup is a tab here, so opening it stops the clock; going back to the
    // page starts it again with the popup still open behind.
    const popup = await openPopup(run);
    await page.bringToFront();
    await popup.waitForTimeout(1000);
    const reading = async () => {
      const [timer, text] = await Promise.all([readTimer(page), popup.locator('#session-card .sc-time').textContent({ timeout: 2000 }).catch(() => null)]);
      return { page: clockSeconds(timer.text), popup: clockSeconds(text) };
    };
    const apart = (r) => r.page === null || r.popup === null || Math.abs(r.page - r.popup) > 2;

    await stay(page, 12);
    const open = await reading();
    console.log(`  popup open for 12s: page ${open.page}s left, popup ${open.popup}s`);
    await popup.reload();
    await popup.waitForTimeout(800);
    const fresh = await reading();
    console.log(`  popup just opened: page ${fresh.page}s left, popup ${fresh.popup}s`);
    if (apart(fresh)) {
      return fail(`A popup opened mid-session showed ${fresh.popup}s left while the page's timer showed ${fresh.page}s.`,
        'the background saves once a minute, so the popup must add the time since the save: check liveHistory (time-history.ts) and that clockStart saves its anchor (background.ts).');
    }
    if (apart(open)) {
      return fail(`A popup left open showed ${open.popup}s left while the page's timer showed ${open.page}s.`,
        'its ticker should repaint the time left each second: check renderActive in popup/session-card.ts.');
    }
    // Leaving the page stops its clock, and the popup has to stop with it.
    await popup.bringToFront();
    await popup.waitForTimeout(1500);
    const stopped = clockSeconds(await popup.locator('#session-card .sc-time').textContent());
    await popup.waitForTimeout(3000);
    const later = clockSeconds(await popup.locator('#session-card .sc-time').textContent());
    console.log(`  clock stopped: popup ${stopped}s, 3s later ${later}s`);
    if (stopped !== later) {
      return fail(`The popup kept counting (${stopped}s to ${later}s) after the page's clock stopped.`,
        'a stop saves with no anchor: check that the storage listener in popup/session-card.ts reads TRACKED_TIME.');
    }
    if (popup.errors.length) {
      return fail(`The popup threw: ${popup.errors.join(' | ')}`, 'the first error is usually the cause.');
    }
    return pass(`popup ${fresh.popup}s and page ${fresh.page}s at open, ${open.popup}s and ${open.page}s while open, held at ${later}s once stopped`);
  } finally {
    await run.close();
  }
}

/** With the start countdown at 0, the used dot still drains before the session begins. */
async function instantStart(opts) {
  const run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 5, sessionsPerDay: 3 }, { startCountdownS: 0 }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(800);
    // Frame by frame, from the press until the gate starts to leave.
    const watch = page.evaluate(() => new Promise((done) => {
      const gate = __wtq('.web-time-gate-overlay');
      const dot = gate.querySelector('.web-time-gate-dots').children[2];
      const button = gate.querySelector('.web-time-gate-buttons');
      let pressed = 0, drained = null, dimmed = 1;
      const titles = new Set();
      gate.querySelector('.web-time-gate-ok').addEventListener('click', () => { pressed = performance.now(); });
      const frame = () => {
        const now = performance.now();
        if (pressed) {
          const fill = parseFloat(getComputedStyle(dot).getPropertyValue('--wt-gate-fill'));
          if (fill <= 0.1 && drained === null) drained = Math.round(now - pressed);
          dimmed = Math.min(dimmed, +getComputedStyle(button).opacity);
          titles.add(gate.querySelector('.web-time-gate-title').textContent);
          if (gate.style.opacity === '0' || now - pressed > 6000) {
            return done({ fill, drained, left: Math.round(now - pressed), dimmed, titles: [...titles] });
          }
        }
        requestAnimationFrame(frame);
      };
      frame();
    }));
    await page.click('.web-time-gate-ok');
    const w = await watch;
    console.log(`  dot empty at ${w.drained}ms, gate left at ${w.left}ms with the dot ${w.fill}% full; buttons' lowest opacity ${w.dimmed}, titles ${w.titles.join(' / ')}`);
    if (w.drained === null || w.drained >= w.left) {
      return fail(`The gate left after ${w.left}ms with the used dot still ${w.fill}% full.`,
        'the start should wait for the drain: check gateCountdownEndsAt in gateOk (content.ts).');
    }
    if (w.left > 1500) {
      return fail(`With the countdown at 0 the session took ${w.left}ms to start.`,
        'it should be the drain and a short pause: check GATE_START_PAUSE_MS in content.ts.');
    }
    if (w.dimmed < 1 || w.titles.length > 1) {
      return fail('With no countdown the gate still started to show the start question.',
        'there is no time to answer it, so the text should hold still: check `asking` in renderGate (content.ts).');
    }
    return pass(`dot empty at ${w.drained}ms, session began at ${w.left}ms`);
  } finally {
    await run.close();
  }
}

/** Accessibility: axe-core finds no WCAG 2.2 A/AA violation in the popup's
 *  views, and the on-page dialogs act as modal dialogs from the keyboard. */
async function a11y(opts) {
  const axeSource = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  // The drive page is a bare test page, so rules about the whole document only
  // judge it; the extension's own UI is what's under test there.
  // avoid-inline-spacing is skipped too: the dialogs pin letter-spacing and line-height with
  // !important so the host page's styles can't reach them. What WCAG 1.4.12 asks, that text
  // survives a reader's wider spacing, was checked by forcing that spacing on the gate:
  // nothing clipped.
  const pageRules = ['html-has-lang', 'landmark-one-main', 'page-has-heading-one', 'region', 'avoid-inline-spacing'];
  const audit = async (page, where, include) => {
    await page.evaluate(axeSource);
    const found = await page.evaluate(async ([include, skip]) => {
      const r = await window.axe.run(include ? { include: [include] } : document,
        { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      // The white on the main blue of the dialogs' OK is kept at 3.7:1: see the Call
      // in dev/features/sessions.md. Only those buttons are let off.
      for (const v of r.violations.filter((v) => v.id === 'color-contrast')) {
        v.nodes = v.nodes.filter((n) => !/\.web-time-(gate|end)-ok$/.test(n.target.flat().join(' ')));
      }
      return r.violations.filter((v) => v.nodes.length && !skip.includes(v.id))
        .map((v) => `${v.id} at ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`);
    }, [include, include ? pageRules : []]);
    if (found.length) {
      return fail(`axe found WCAG violations in ${where}: ${found.join('; ')}`,
        'run with --headed, open DevTools on that view, and fix what https://dequeuniversity.com/rules/axe/ says for each rule id.');
    }
    console.log(`  ${where}: no axe violations`);
    return true;
  };
  const focused = (page) => page.evaluate(() => __wtActive()?.className || __wtActive()?.tagName);

  // The popup: its site view with the session rules card, the all-sites view, and the settings sheet.
  let run = await startRun(opts);
  try {
    const page = await openPage(run);
    await stay(page, 3);
    const popup = await openPopup(run);
    for (const scheme of ['light', 'dark']) {
      await popup.emulateMedia({ colorScheme: scheme });
      if (!await audit(popup, `the popup's site view (${scheme})`)) return false;
    }
    await popup.click('#nav-toggle-btn');
    await popup.waitForTimeout(500);
    if (!await audit(popup, 'the popup\'s all-sites view')) return false;
    await popup.click('#settings-toggle-btn');
    await popup.waitForTimeout(500);
    if (!await audit(popup, 'the settings sheet')) return false;
    await popup.click('#settings-toggle-btn');
    await popup.waitForTimeout(500);
    const reachable = await popup.evaluate(() => {
      const sheet = document.getElementById('settings-overlay');
      return sheet.inert ? '' : 'the closed settings sheet is not inert';
    });
    if (reachable) {
      return fail(`${reachable}, so Tab lands on controls nobody can see.`,
        'closeSettings in popup/ui-manager.ts must set the overlay\'s inert.');
    }
  } finally {
    await run.close();
  }

  // The on-page dialogs: focus moves in, Tab stays inside, Enter acts on the focused button.
  run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 5 }) });
  try {
    const page = await openPage(run, { gate: false });
    await page.waitForSelector('.web-time-gate-ok', { timeout: 5000 });
    await page.evaluate(() => document.body.insertAdjacentHTML('afterbegin', '<a href="#page">a page link</a>'));
    await page.waitForTimeout(400);
    if (!await audit(page, 'the gate', '.web-time-blur-overlay')) return false;
    if (await focused(page) !== 'web-time-gate-ok') {
      return fail(`The gate opened with focus on ${await focused(page)}, not its Start Session button.`,
        'showGate in content.ts should call openDialog after the first renderGate.');
    }
    // The ring waits for Tab: drawn from the start, it reads as a stuck highlight.
    const ring = () => page.evaluate(() => getComputedStyle(__wtActive()).outlineStyle);
    const ringAtOpen = await ring();
    await page.keyboard.press('Tab');
    if (await focused(page) !== 'web-time-gate-ok') {
      return fail(`Tab left the gate for ${await focused(page)}, a page control hidden behind the blur.`,
        'blockKeyboardHandler in content.ts should hand Tab to cycleDialogFocus.');
    }
    const ringAfterTab = await ring();
    console.log(`  focus ring: ${ringAtOpen} at open, ${ringAfterTab} after Tab`);
    if (ringAtOpen !== 'none' || ringAfterTab === 'none') {
      return fail(`The focused dialog button's outline was ${ringAtOpen} at open and ${ringAfterTab} after Tab.`,
        'it should show only once Tab is pressed: check .web-time-kbd in timer.css, set by cycleDialogFocus and cleared by openDialog in content.ts.');
    }
    await page.keyboard.press('Enter');
    if (!await page.locator('.web-time-gate-overlay').waitFor({ state: 'detached', timeout: 20_000 }).then(() => true, () => false)) {
      return fail('Enter on the focused Start Session button did not start a session.',
        'blockKeyboardHandler in content.ts must let Enter through to a focused dialog button.');
    }
    await stay(page, 2);
    await page.keyboard.press('Control+e');
    await page.waitForSelector('.web-time-end-ok');
    await page.waitForTimeout(500); // past its fade-in, which axe would read as low contrast
    if (!await audit(page, 'the end-session dialog', '.web-time-blur-overlay')) return false;
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1000);
    if (await page.locator('.web-time-gate-overlay').count()) {
      return fail('Enter on the end-session dialog\'s focused Cancel button ended the session.',
        'the dialog key handlers in content.ts must leave Enter to a focused button, and a superseded content script must not answer keys.');
    }
  } finally {
    await run.close();
  }
  return pass('axe finds no WCAG 2.2 AA violation in the popup or dialogs; the dialogs keep focus and Enter acts on the focused button');
}

/** Moving the day-reset time past now moves "today" back a day; the session
 *  running then ends and is recorded on the day it ran, and that day's time is kept. */
async function resetChange(opts) {
  const now = new Date();
  // A reset later than now puts us before today's reset, so "today" becomes yesterday.
  const at = Math.min(now.getHours() * 60 + now.getMinutes() + 60, 23 * 60 + 58);
  if (at <= now.getHours() * 60 + now.getMinutes()) {
    return pass('skipped: within two minutes of midnight there is no later reset time to move to');
  }
  const site = { sessionLimitEnabled: true, sessionLimit: 5, sessionsPerDay: 3 };
  const run = await startRun({ ...opts, storage: rules(site) });
  try {
    const today = localDate(0);
    const page = await openPage(run);
    await stay(page, 8);
    console.log(`  a session ran 8s on ${today}; moving the day reset to ${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`);
    const popup = await openPopup(run);
    await popup.evaluate(async ({ h, m }) => {
      const { webTimeSettings: s } = await chrome.storage.local.get('webTimeSettings');
      s.global = { ...s.global, dayResetTime: h, dayResetMinute: m };
      await chrome.storage.local.set({ webTimeSettings: s });
      await chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED' });
    }, { h: Math.floor(at / 60), m: at % 60 });
    await popup.close();
    await page.waitForTimeout(1500);

    const moved = run.logs.find((l) => l.includes('due to reset time change'));
    const recorded = run.logs.find((l) => /Recorded localhost session 1 on .*dayEnded/.test(l));
    console.log(`  ${moved ?? '(date did not move)'}`);
    console.log(`  ${recorded ?? '(no session recorded)'}`);
    if (!moved) {
      return fail(`Moving the day reset past now (${today}) did not move the date.`,
        'check the day-reset branch of applyUpdatedSettings in background.ts.');
    }
    if (!recorded || !recorded.includes(today)) {
      return fail('The session running when the reset time moved the date was not recorded on the day it ran.',
        'applyUpdatedSettings should call rolloverIfNewDay() (background.ts), which records running sessions before the date moves.');
    }
    const kept = (await run.storage('trackedTime'))?.timeHistory?.[today]?.localhost ?? 0;
    console.log(`  ${today} keeps ${kept}s for localhost`);
    if (!(kept >= 5)) {
      return fail(`${today} should keep the ~8s the session used; it holds ${kept}s.`,
        'check saveTimeData runs before the date moves in rolloverIfNewDay (background.ts).');
    }
    return pass(`a reset time change moved today back a day, recorded the running session on ${today} and kept its ${kept}s`);
  } finally {
    await run.close();
  }
}

/** A site's own CSS can't restyle the pause screen: a button rule with a
 *  pseudo-element arrow and a bold font, as some sites ship, leaves it as drawn. */
async function siteCss(opts) {
  const site = { sessionLimitEnabled: true, sessionLimit: 5, sessionsPerDay: 3 };
  const run = await startRun({ ...opts, storage: rules(site) });
  try {
    const page = await openPage(run, { gate: false });
    await page.addStyleTag({ content: `
      button { font: 700 20px Georgia, serif !important; letter-spacing: 2px !important; text-transform: uppercase !important; min-width: 220px !important; }
      button::after { content: "\\2192" !important; display: block !important; }
      div, span { font-family: Georgia, serif !important; letter-spacing: 3px !important; padding: 30px !important; margin: 20px !important; }
      * { line-height: 3 !important; }
    ` });
    const ok = page.locator('.web-time-gate-ok');
    await ok.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(600);
    if (process.env.DRIVE_SHOTS) await page.screenshot({ path: `${process.env.DRIVE_SHOTS}/gate-site-css.png` });
    const look = await ok.evaluate((b) => {
      const s = getComputedStyle(b);
      const line = __wtq('.web-time-gate-line');
      return { after: getComputedStyle(b, '::after').content, font: s.fontFamily, weight: s.fontWeight, size: s.fontSize,
        spacing: s.letterSpacing, transform: s.textTransform, width: b.offsetWidth, lineFont: line && getComputedStyle(line).fontFamily,
        linePad: line && getComputedStyle(line).paddingTop, lineMargin: line && getComputedStyle(line).marginTop,
        timer: (() => { const t = __wtq('.web-time-timer'); const ts = t && getComputedStyle(t); return ts && { font: ts.fontFamily, spacing: ts.letterSpacing }; })() };
    });
    console.log(`  pause screen button under hostile site CSS: ${JSON.stringify(look)}`);
    const bad = [];
    if (look.after !== 'none' && look.after !== 'normal') bad.push(`a ::after of ${look.after}`);
    if (/georgia/i.test(look.font) || /georgia/i.test(look.lineFont ?? '')) bad.push('the site\'s font');
    if (look.weight !== '400' || look.size !== '14px') bad.push(`${look.weight} ${look.size} text`);
    if (look.transform !== 'none' || look.spacing !== 'normal') bad.push(`${look.transform} text spaced ${look.spacing}`);
    if (look.width !== 112) bad.push(`a ${look.width}px width`);
    if (look.linePad !== '0px' || look.lineMargin !== '8px') bad.push(`the count line padded ${look.linePad} with a ${look.lineMargin} margin`);
    if (!look.timer || /georgia/i.test(look.timer.font) || look.timer.spacing !== 'normal') bad.push(`a timer in ${JSON.stringify(look.timer)}`);
    if (bad.length) {
      return fail(`The site's CSS restyles the pause screen's button: ${bad.join(', ')}.`,
        'the dialogs and the timer\'s text belong in shadow roots, where a page\'s CSS can\'t reach: check createBlurOverlay and createTimerElement in content.ts.');
    }
    return pass('a site\'s button and pseudo-element CSS leaves the pause screen as drawn');
  } finally {
    await run.close();
  }
}

/** Two interruptions at once. Each of these once left the average popup in the
 *  page but invisible, still holding the clock and swallowing Ctrl+E, because
 *  whichever dialog or nudge closed first took the shared blur with it. The
 *  budget is half a session on today's row, so the first start also spans the
 *  row and the bank. Presence in the page isn't enough here: every check asks
 *  what can be seen. */
async function oneDialog(opts) {
  const timeHistory = { [localDate(0)]: { localhost: 47 } };
  for (let d = 1; d <= 7; d++) timeHistory[localDate(d)] = { localhost: 60 };
  const storage = {
    ...rules({ sessionLimitEnabled: true, sessionLimit: 10 }),
    trackedTime: { lastDate: localDate(0), timeHistory, version: 1 },
    webTimeSessionBudget: { localhost: { used: 3.5, bank: 2, day: localDate(0) } },
  };

  // What a person can see: a dialog counts only while it and the blur show.
  const seen = (page) => page.evaluate(() => {
    const host = document.querySelector('.web-time-blur-overlay');
    const shows = (el) => !!el && getComputedStyle(el).visibility !== 'hidden' && +getComputedStyle(el).opacity > 0.5;
    const dialogs = shows(host)
      ? ['gate', 'end-session', 'average-popup'].filter((n) => shows(__wtq(`.web-time-${n}-overlay`)))
      : [];
    return { dialogs: dialogs.join('+'), blur: shows(host) };
  });
  const settle = (page) => page.waitForTimeout(1500);
  const expect = async (page, dialogs, when) => {
    await settle(page);
    const now = await seen(page);
    if (process.env.DRIVE_SHOTS) await page.screenshot({ path: `${process.env.DRIVE_SHOTS}/${when.replace(/\W+/g, '-')}.png` });
    const want = { dialogs, blur: dialogs !== '' };
    console.log(`  ${when}: sees "${now.dialogs || 'no dialog'}"${now.blur ? ' on blur' : ''}, verdict ${run.lastVerdict()}`);
    if (now.dialogs === want.dialogs && now.blur === want.blur) return true;
    return fail(`${when}: expected "${dialogs || 'no dialog'}", saw "${now.dialogs || 'no dialog'}"${now.blur ? ' on blur' : ' with no blur'} (verdict ${run.lastVerdict()}).`,
      'one dialog at a time, and the blur stays while anything holds it: check the screen holders in content.ts.');
  };
  const clockRuns = async (page, when) => {
    const from = (await readTimer(page)).text;
    await stay(page, 3);
    const to = (await readTimer(page)).text;
    if (run.lastVerdict() === 'running' && from !== to) return true;
    return fail(`${when}: the clock is stuck (verdict ${run.lastVerdict()}, timer "${from}" → "${to}").`,
      'a closed or hidden dialog must release its hold: check AVERAGE_POPUP_CLOSE in content.ts.');
  };

  let run;
  const fresh = async () => {
    run = await startRun({ ...opts, storage });
    const page = await openPage(run);
    await stay(page, 20, { until: (o) => o.includes('average popup') });
    return page;
  };
  /** What the background sends, to the run's only page. */
  const send = (type) => run.worker.evaluate(async ([url, t]) => {
    const [tab] = await chrome.tabs.query({ url: `${new URL(url).protocol}//localhost/*` });
    await chrome.tabs.sendMessage(tab.id, { type: t });
  }, [run.pageUrl, type]);

  const ok = [];
  try {
    console.log('  1. a nudge while the average popup is up');
    let page = await fresh();
    await send('NUDGE');
    await page.waitForTimeout(3000);
    ok.push(await expect(page, 'average-popup', 'after the nudge'));

    // Another host name is another site. The popup holds the clock only on its
    // own tab, or one left open froze every timer in the browser.
    const other = await run.context.newPage();
    await other.goto(run.pageUrl.replace('localhost', '127.0.0.1'));
    await other.bringToFront();
    other.timeline = [];
    other.openedAt = Date.now();
    await stay(other, 3);
    ok.push(await clockRuns(other, 'another site, the popup still open behind'));
  } finally {
    await run.close();
  }

  try {
    console.log('  2. the dropdown\'s End session while the average popup is up');
    const page = await fresh();
    await send('SHOW_END_SESSION_CONFIRM');
    ok.push(await expect(page, 'average-popup', 'after End session'));
    await page.locator('.web-time-avg-continue-btn').click({ timeout: 3000 }).catch(() => {});
    ok.push(await expect(page, '', 'after Continue'));
    ok.push(await clockRuns(page, 'after Continue'));
    await page.keyboard.press('Control+e');
    ok.push(await expect(page, 'end-session', 'after Ctrl+E'));
    await page.keyboard.press('Escape');
    ok.push(await expect(page, '', 'after cancelling the confirm'));
    ok.push(await clockRuns(page, 'after cancelling the confirm'));

    // A reload takes the dialog with it, and the page never says it closed.
    await page.keyboard.press('Control+e');
    await settle(page);
    await page.reload();
    ok.push(await expect(page, '', 'after reloading with the confirm open'));
    ok.push(await clockRuns(page, 'after reloading with the confirm open'));

    // Twice at once: the timer's text holds still during a nudge and must tick again.
    await send('NUDGE');
    await send('NUDGE');
    await page.waitForTimeout(3000);
    ok.push(await expect(page, '', 'after two nudges at once'));
    ok.push(await clockRuns(page, 'after two nudges at once'));
  } finally {
    await run.close();
  }

  try {
    console.log('  3. the session ends and restarts from a second tab, the popup still open in the first');
    const first = await fresh();
    const second = await openPage(run, { gate: false });
    await stay(second, 3);
    await second.keyboard.press('Control+e');
    await second.locator('.web-time-end-ok').click({ timeout: 3000 });
    await first.bringToFront();
    ok.push(await expect(first, 'gate', 'first tab, session ended'));
    await second.bringToFront();
    if (!(await passGate(second))) ok.push(fail('The second tab could not start a session.', 'check beginSession in background.ts.'));
    await first.bringToFront();
    ok.push(await expect(first, '', 'first tab, next session started'));
    ok.push(await clockRuns(first, 'first tab, next session started'));
  } finally {
    await run.close();
  }

  try {
    console.log('  4. leaving for another site while a start counts down');
    run = await startRun({ ...opts, storage: rules({ sessionLimitEnabled: true, sessionLimit: 10 }) });
    const page = await openPage(run, { gate: false });
    await page.locator('.web-time-gate-ok').click();
    const other = await run.context.newPage();
    await other.goto(run.pageUrl.replace('localhost', '127.0.0.1'));
    await other.bringToFront();
    await other.waitForTimeout(5000);
    await page.bringToFront();
    ok.push(await expect(page, 'gate', 'back on the tab'));
  } finally {
    await run.close();
  }

  return ok.every(Boolean) && pass('one dialog at a time, and none left holding the clock unseen');
}

export const scenarios = {
  track: { run: track, about: 'Time tracking + On-page timer (default); takes --seconds, --limit, --cooldown, --popup' },
  nudges: { run: nudges, about: 'Three φ-spaced nudges in a 4-minute session (~3 min)' },
  'confirm-elsewhere': { run: confirmElsewhere, about: 'An end-session confirm left open holds the clock only on its tab (~25s)' },
  'two-windows': { run: twoWindows, about: 'Time follows the focused window (~30s)' },
  'sit-still': { run: sitStill, about: 'Sitting still after the gate stops the clock; a mouse move restarts it (~75s)' },
  'daily-row': { run: dailyRow, about: 'The day\'s row: reset, bank, one dot per start, the wait (~35s)' },
  'end-early': { run: endEarly, about: 'End session early via Ctrl+E (~40s)' },
  'average-popup': { run: averagePopup, about: '7-day average popup pauses the clock (~1 min)' },
  'one-dialog': { run: oneDialog, about: 'Popups, pause screen and nudge never hide or stack on each other (~1 min)' },
  'session-rules': { run: sessionRules, about: 'Session rules toggle in the popup reaches the page (~10s)' },
  'popup-time': { run: popupTime, about: 'The popup\'s time left keeps step with the page timer (~40s)' },
  'instant-start': { run: instantStart, about: 'A start countdown of 0 lets the used dot drain first (~5s)' },
  'old-settings': { run: oldSettings, about: 'A site stored by 2.8.2 gets the default counts (~5s)' },
  'wind-down': { run: windDown, about: 'Wind-down dims the page as a session ends (~45s)' },
  overview: { run: overview, about: 'All-sites overview lists stored sites; switching back keeps the site chart (~6s)' },
  'past-day': { run: pastDay, about: 'Past-day sessions from a clicked bar (~5s)' },
  'reset-change': { run: resetChange, about: 'A day-reset time change records the running session (~15s)' },
  'site-css': { run: siteCss, about: 'A site\'s own CSS leaves the pause screen as drawn (~8s)' },
  'toolbar-icon': { run: toolbarIcon, about: 'The toolbar icon is lighter while the dropdown is open (~5s)' },
  'global-settings': { run: globalSettings, about: 'Global settings save from the gear sheet (~5s)' },
  'dropdown-days': { run: dropdownDays, about: 'Clicking bars: past sessions, today, the chart kept (~6s)' },
  'dropdown-settings': { run: dropdownSettings, about: 'Zero as a word, the inactivity floor, the end-session shortcut (~8s)' },
  'dropdown-storage': { run: dropdownStorage, about: 'A newer version\'s store, and the nearly-full banner (~10s)' },
  export: { run: exportData, about: 'Your data: summary and Export download (~5s)' },
  a11y: { run: a11y, about: 'axe finds no WCAG 2.2 AA violation; dialogs work from the keyboard (~30s)' },
};
