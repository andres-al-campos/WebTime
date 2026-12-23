// Tests for src/shared/session-budget.ts.
// Run with: npm test  (or: node --test test/session-budget.test.mjs)
//
// The headline promise: the row only moves when a session starts or the day
// resets, and what a day leaves unused is saved in the bank.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = mkdtempSync(join(tmpdir(), 'webtime-budget-test-'));
const outFile = join(out, 'session-budget.mjs');
await build({
  entryPoints: ['src/shared/session-budget.ts'],
  bundle: true,
  format: 'esm',
  outfile: outFile,
  platform: 'node',
});
const {
  fullBudget, settle, spend, canStart, budgetRules, heldAt, readBudget, dotsShown, sessionsView, deposit, nextShare, sessionCount, sessionsLeftLine, sessionsChangeLine, bankedAndToday, MAX_SESSIONS_PER_DAY, MAX_BANK_SESSIONS,
} = await import(pathToFileURL(outFile).href);

const D1 = '2026-11-18';
const D2 = '2026-11-19';
const D3 = '2026-11-20';
const D5 = '2026-11-22';
const rules = { sessionsPerDay: 3, bankSessions: 1 };
const roomy = { sessionsPerDay: 3, bankSessions: 3 };

test('a new site starts with a full row and a full bank', () => {
  assert.deepEqual(heldAt(fullBudget(rules, D1), rules, D1), { daily: 3, bank: 1 });
});

test('each start takes exactly one from the row', () => {
  let b = fullBudget(rules, D1);
  for (const left of [2, 1, 0]) {
    b = spend(b, rules, D1);
    assert.deepEqual(heldAt(b, rules, D1), { daily: left, bank: 1 });
  }
});

test('the bank is spent only once the row is empty', () => {
  const empty = { used: 3, bank: 1, day: D1 };
  assert.deepEqual(heldAt(spend(empty, rules, D1), rules, D1), { daily: 0, bank: 0 });
});

test('a banked session can start when the row is empty', () => {
  assert.equal(canStart({ used: 3, bank: 1, day: D1 }, rules, D1), true);
});

test('with the row and the bank empty nothing starts until the day resets', () => {
  const out = { used: 3, bank: 0, day: D1 };
  assert.equal(canStart(out, rules, D1), false);
  assert.equal(spend(out, rules, D1), null);
  assert.equal(canStart(out, rules, D2), true);
});

test('a new day brings a full row whatever was used', () => {
  assert.equal(heldAt({ used: 3, bank: 0, day: D1 }, rules, D2).daily, 3);
});

test('what the day left goes to the bank', () => {
  // The owner's plan: a bank of 3, emptied, is refilled by ending a day with 3 left.
  assert.deepEqual(heldAt({ used: 0, bank: 0, day: D1 }, roomy, D2), { daily: 3, bank: 3 });
  assert.deepEqual(heldAt({ used: 2, bank: 1, day: D1 }, roomy, D2), { daily: 3, bank: 2 });
});

test('a full bank keeps no more', () => {
  assert.equal(heldAt({ used: 0, bank: 3, day: D1 }, roomy, D2).bank, 3);
});

test('a day with no visit saves its whole row', () => {
  // D1 left 1; D2 was skipped and left 3.
  assert.equal(settle({ used: 2, bank: 0, day: D1 }, { sessionsPerDay: 3, bankSessions: 9 }, D3).bank, 4);
  assert.equal(settle({ used: 3, bank: 0, day: D1 }, roomy, D5).bank, 3);
});

test('settling twice on one day banks once', () => {
  const once = settle({ used: 1, bank: 0, day: D1 }, roomy, D2);
  assert.deepEqual(settle(once, roomy, D2), once);
  assert.deepEqual(once, { used: 0, bank: 2, day: D2 });
});

test('a clock set back takes nothing away', () => {
  const b = { used: 1, bank: 1, day: D2 };
  assert.deepEqual(settle(b, rules, D1), b);
});

test('the first start of a new day banks yesterday before using today', () => {
  const after = spend({ used: 1, bank: 0, day: D1 }, roomy, D2);
  assert.deepEqual(after, { used: 1, bank: 2, day: D2 });
});

test('lowering a setting and raising it again keeps what was held', () => {
  const seven = { sessionsPerDay: 7, bankSessions: 2 };
  const three = { sessionsPerDay: 3, bankSessions: 1 };
  const b = { used: 2, bank: 2, day: D1 };
  assert.deepEqual(heldAt(b, three, D1), { daily: 1, bank: 1 });
  assert.deepEqual(heldAt(b, seven, D1), { daily: 5, bank: 2 });
});

test('a bank over a lowered setting is not topped up, and is not cut at the reset', () => {
  assert.equal(settle({ used: 0, bank: 3, day: D1 }, rules, D2).bank, 3);
});

test('a start from a lowered bank uses what is shown', () => {
  const after = spend({ used: 3, bank: 3, day: D1 }, rules, D1);
  assert.equal(after.bank, 0);
});

test('the bank setting falls back to a total stored before it existed', () => {
  assert.deepEqual(budgetRules({}), { sessionsPerDay: 4, bankSessions: 2 });
  assert.deepEqual(budgetRules({ sessionsPerDay: 2, bankSessions: 0 }), { sessionsPerDay: 2, bankSessions: 0 });
  assert.deepEqual(budgetRules({ sessionsPerDay: 3, maxSessions: 5 }), { sessionsPerDay: 3, bankSessions: 2 });
});

test('nothing stored reads as a full budget', () => {
  assert.deepEqual(readBudget(undefined, rules, D1), fullBudget(rules, D1));
});

test('a stored budget reads back unchanged', () => {
  const b = { used: 2, bank: 1, day: D1 };
  assert.deepEqual(readBudget(b, rules, D2), b);
});

test('a budget from the refilling design keeps its dots, part-refilled ones rounded up', () => {
  assert.deepEqual(readBudget({ sessions: 2.4, at: 1, bank: 1 }, rules, D1), { used: 1, bank: 1, day: D1 });
  assert.deepEqual(readBudget({ sessions: 0.2, at: 1, bank: 0 }, rules, D1), { used: 2, bank: 0, day: D1 });
  // Stored before the bank was its own bucket: what is over a day's worth was it.
  assert.deepEqual(readBudget({ sessions: 4, at: 1 }, rules, D1), { used: 0, bank: 1, day: D1 });
});

test('the gate shows the row while it has any left, and nothing of the bank', () => {
  assert.deepEqual(dotsShown({ used: 2, bank: 3, day: D1 }, roomy, D1), { kind: 'row', held: 1, slots: 3 });
});

test('once the row is used up the bank takes its place, every slot of it', () => {
  assert.deepEqual(dotsShown({ used: 3, bank: 2, day: D1 }, roomy, D1), { kind: 'bank', held: 2, slots: 3 });
});

test('a start counting down drains its dot in place', () => {
  const lastOfRow = { used: 2, bank: 2, day: D1 };
  assert.deepEqual(dotsShown(lastOfRow, roomy, D1, spend(lastOfRow, roomy, D1)), { kind: 'row', held: 0, slots: 3 });
  const fromBank = { used: 3, bank: 2, day: D1 };
  assert.deepEqual(dotsShown(fromBank, roomy, D1, spend(fromBank, roomy, D1)), { kind: 'bank', held: 1, slots: 3 });
});

test('with the row and the bank empty the gate shows the spent row', () => {
  assert.equal(dotsShown({ used: 3, bank: 0, day: D1 }, roomy, D1).kind, 'row');
});

test('unspent minutes fill the bank a fraction at a time', () => {
  let b = { used: 3, bank: 0, day: D1 };
  for (let i = 0; i < 4; i++) b = deposit(b, roomy, D1, 0.25);
  assert.equal(b.bank, 1);
});

test('a partly saved dot left last starts a shorter final session', () => {
  const b = { used: 3, bank: 0.9, day: D1 };
  assert.equal(canStart(b, rules, D1), true);
  assert.equal(nextShare(b, rules, D1), 0.9);
  assert.deepEqual(spend(b, rules, D1), { used: 3, bank: 0, day: D1 });
});

test('a piece too small to count as a tenth does not start', () => {
  const b = { used: 3, bank: 0.04, day: D1 };
  assert.equal(sessionCount(0.04), '0');
  assert.equal(canStart(b, rules, D1), false);
  assert.equal(spend(b, rules, D1), null);
});

test('a piece the count shows as a tenth starts', () => {
  const b = { used: 3, bank: 0.05, day: D1 };
  assert.equal(sessionCount(0.05), '0.1');
  assert.equal(canStart(b, rules, D1), true);
});

test('a whole session held always starts whole', () => {
  assert.equal(nextShare({ used: 3, bank: 1.4, day: D1 }, roomy, D1), 1);
  assert.equal(nextShare({ used: 2.5, bank: 0.5, day: D1 }, roomy, D1), 1);
  assert.equal(nextShare({ used: 0, bank: 0, day: D1 }, roomy, D1), 1);
});

test('a start from the bank leaves the partial dot behind', () => {
  assert.equal(spend({ used: 3, bank: 1.4, day: D1 }, roomy, D1).bank, 0.4);
});

test('minutes past a full bank go back to the row', () => {
  assert.deepEqual(deposit({ used: 1, bank: 0.8, day: D1 }, rules, D1, 0.5), { used: 0.7, bank: 1, day: D1 });
  assert.deepEqual(deposit({ used: 1, bank: 1, day: D1 }, rules, D1, 0.5), { used: 0.5, bank: 1, day: D1 });
});

test('minutes past a full bank and a full row are lost', () => {
  assert.deepEqual(deposit({ used: 0.2, bank: 1, day: D1 }, rules, D1, 0.5), { used: 0, bank: 1, day: D1 });
});

test('a deposit loses nothing while the bank or the row has room', () => {
  // Every quarter-step budget and eighth-step deposit within the caps.
  for (let used = 0; used <= 3; used += 0.25) {
    for (let bank = 0; bank <= 3; bank += 0.25) {
      for (let x = 0; x <= 1; x += 0.125) {
        const before = heldAt({ used, bank, day: D1 }, roomy, D1);
        const after = heldAt(deposit({ used, bank, day: D1 }, roomy, D1, x), roomy, D1);
        const want = Math.min(6, before.daily + before.bank + x);
        assert.ok(Math.abs(after.daily + after.bank - want) < 1e-9,
          `used ${used}, bank ${bank}, deposit ${x}: held ${after.daily + after.bank}, want ${want}`);
        assert.ok(after.bank <= 3 && after.daily <= 3, `used ${used}, bank ${bank}, deposit ${x}: over a cap`);
      }
    }
  }
});

test('a row with less than one left starts with the bank making up the rest', () => {
  const b = { used: 2.08, bank: 1, day: D1 };
  assert.equal(canStart(b, rules, D1), true);
  assert.deepEqual(spend(b, rules, D1), { used: 3, bank: 0.92, day: D1 });
});

test('a row with less than one left and no bank starts what it has', () => {
  const noBank = { sessionsPerDay: 3, bankSessions: 0 };
  const b = { used: 2.5, bank: 0, day: D1 };
  assert.equal(nextShare(b, noBank, D1), 0.5);
  assert.deepEqual(spend(b, noBank, D1), { used: 3, bank: 0, day: D1 });
  assert.equal(canStart({ used: 3, bank: 0, day: D1 }, noBank, D1), false);
});

test('a row with less than one left is a dot beside the bank', () => {
  assert.deepEqual(dotsShown({ used: 2.5, bank: 3, day: D1 }, roomy, D1), { kind: 'bank', held: 3, slots: 3, scrap: 0.5 });
});

test('the bank and what is left today are counted apart, never summed', () => {
  assert.equal(sessionsView({ used: 3, bank: 2, day: D1 }, roomy, D1).line, '2 banked');
  assert.equal(sessionsView({ used: 3, bank: 2, day: D1 }, roomy, D1).today, undefined);
  for (let tenths = 1; tenths < 10; tenths++) {
    const { line, today } = sessionsView({ used: 3 - tenths / 10, bank: 2, day: D1 }, roomy, D1);
    assert.deepEqual([line, today], ['2.0 banked', `0.${tenths} left today`]);
  }
  // A start from it takes the row's 0.3 first, then 0.7 of the bank.
  const b = { used: 2.7, bank: 2, day: D1 };
  const { line, today } = sessionsView(b, roomy, D1, spend(b, roomy, D1));
  assert.deepEqual([line, today], ['1.3 banked', '0.0 left today']);
});

test('a sliver that rounds to 0 shows no dot for today', () => {
  const b = { used: 2.97, bank: 2, day: D1 };
  assert.deepEqual(sessionsView(b, roomy, D1), { kind: 'bank', held: 2, slots: 3, line: '2 banked' });
});

test('a start from a row scrap drains the scrap and a slice of the bank', () => {
  const b = { used: 2.5, bank: 3, day: D1 };
  assert.deepEqual(dotsShown(b, roomy, D1, spend(b, roomy, D1)), { kind: 'bank', held: 2.5, slots: 3, scrap: 0 });
});

test('a row refilled by an early end shows its fraction at the edge', () => {
  assert.deepEqual(dotsShown({ used: 1.08, bank: 3, day: D1 }, roomy, D1), { kind: 'row', held: 1.92, slots: 3 });
});

test('a fraction left on the row goes to the bank at the reset', () => {
  assert.equal(settle({ used: 2.5, bank: 0, day: D1 }, roomy, D2).bank, 0.5);
});

test('a deposit on a new day banks yesterday first', () => {
  // Yesterday left 1 of 3, so the bank holds 1; the deposit tops it to 1.5.
  assert.equal(deposit({ used: 2, bank: 0, day: D1 }, roomy, D2, 0.5).bank, 1.5);
});

test('the gate shows a partly saved bank dot as a fraction', () => {
  assert.deepEqual(dotsShown({ used: 3, bank: 1.5, day: D1 }, roomy, D1), { kind: 'bank', held: 1.5, slots: 3 });
});

test('the count rounds to the nearest tenth and writes whole numbers plainly', () => {
  assert.equal(sessionCount(3), '3');
  assert.equal(sessionCount(2.4), '2.4');
  assert.equal(sessionCount(2.48), '2.5');
  assert.equal(sessionCount(0.96), '1');
  assert.equal(sessionCount(0.04), '0');
  assert.equal(sessionCount(2.9999), '3');
  assert.equal(sessionCount(0.7 + 0.2), '0.9');
});

test('the line leaves the word session to the title', () => {
  assert.equal(sessionsLeftLine(1), '1 left today');
  assert.equal(sessionsLeftLine(1.5, true), '1.5 banked');
  assert.equal(sessionsLeftLine(0), '0 left today');
});

test('an early end that fills the bank says all that is left today', () => {
  // 4 a day: one started and ended at once fills the bank and gives half back.
  assert.deepEqual(bankedAndToday(1.5, 2, 3.5), ['1.5 → 2.0 banked', '3.5 left today']);
  assert.deepEqual(bankedAndToday(2, 2, 0.4), ['2.0 banked', '0.4 left today']);
});

test('an early end reads as the count moving', () => {
  assert.equal(sessionsChangeLine(2, 2.92), '2.0 → 2.9 left today');
  assert.equal(sessionsChangeLine(0.4, 1.3, true), '0.4 → 1.3 banked');
  assert.equal(sessionsChangeLine(0.1, 1, true), '0.1 → 1.0 banked');
  assert.equal(sessionsChangeLine(2, 2.04), '2 left today');
});

// Two counts read together are written alike, before a start and during its
// countdown, so pressing Start changes digits and never adds or drops a point.
test('every count on the gate\'s line has a point, or none does', () => {
  for (let used = 0; used <= 30; used++) {
    for (let bank = 0; bank <= 30; bank++) {
      const b = { used: used / 10, bank: bank / 10, day: D1 };
      const held = sessionsView(b, roomy, D1);
      const spent = sessionsView(b, roomy, D1, spend(b, roomy, D1) ?? b);
      const counts = [held.line, held.today, spent.line, spent.today].filter(Boolean).map((line) => line.split(' ')[0]);
      assert.equal(new Set(counts.map((c) => c.includes('.'))).size, 1, `${JSON.stringify(b)} wrote ${counts}`);
    }
  }
});

// The card holds one row of dots, so no stored value asks it for more.
test('the rules never ask for more dots than the card holds', () => {
  for (let n = 0; n <= 30; n++) {
    for (const cfg of [{ sessionsPerDay: n, bankSessions: n }, { sessionsPerDay: 4, maxSessions: n }]) {
      const { sessionsPerDay, bankSessions } = budgetRules(cfg);
      assert.ok(sessionsPerDay <= MAX_SESSIONS_PER_DAY && bankSessions >= 0 && bankSessions <= MAX_BANK_SESSIONS,
        `${JSON.stringify(cfg)} read as ${sessionsPerDay} a day and ${bankSessions} banked`);
    }
  }
  assert.deepEqual(budgetRules({ sessionsPerDay: 10, bankSessions: 10 }), { sessionsPerDay: 8, bankSessions: 7 });
});
