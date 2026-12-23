// How many sessions a site holds.
//
// A site with rules on gets a fixed row of sessions each day. Starting a session
// uses one whole dot, so the count can be planned against. Every unspent minute
// goes to the bank, up to its size: sessions left when the day ends, and what an
// early end or the reset leaves of a running one. The bank is spent last and
// doesn't expire. Minutes an early end leaves past a full bank go back to the
// day's row instead, so ending early pays even then; the day reset is what
// stops saving turning into hoarding.
//
// Row and bank count sessions in fractions, so minutes saved fill a dot. A start
// takes a whole session while one is held: the row's fraction first and the
// rest from the bank, so the leftover piece is always the last one. Once less
// than a whole is left, that piece starts as a shorter final session rather
// than locking the day: saved time is there to be used.
//
// The row is stored as how many were used, not how many are left: lowering a
// setting and raising it again then gives back the same row by construction.
//
// Pure functions only. `today` is always passed, never read, so a test or a
// drive can stand on any day.

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a site holds: `used` of the row on logical day `day`, and its bank. */
export interface Budget {
  used: number;
  bank: number;
  day: string;
}

export interface BudgetRules {
  /** The row of sessions each day brings. */
  sessionsPerDay: number;
  /** The most the bank keeps. */
  bankSessions: number;
}

export const DEFAULT_SESSIONS_PER_DAY = 4;
/** Sessions that can be saved up beyond a day's worth. */
export const DEFAULT_BANK_SESSIONS = 2;

/**
 * Fractions are kept to 4 places (a quarter second of a 40-minute session) so
 * four quarter-session deposits make exactly one dot rather than 0.9999….
 */
function tidy(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * The most a day and the bank can be set to: what the pause screen's card holds
 * in one row of dots. The bank's is one less, to leave room for today's dot
 * beside its pill.
 */
export const MAX_SESSIONS_PER_DAY = 8;
export const MAX_BANK_SESSIONS = 7;

/** A site's rules from its settings, with the defaults filled in. */
export function budgetRules(cfg?: { sessionsPerDay?: number; bankSessions?: number; maxSessions?: number }): BudgetRules {
  // A value saved before the caps reads as the cap.
  const sessionsPerDay = Math.min(MAX_SESSIONS_PER_DAY, cfg?.sessionsPerDay ?? DEFAULT_SESSIONS_PER_DAY);
  return { sessionsPerDay, bankSessions: bankOf(cfg, sessionsPerDay) };
}

/** The bank setting, or one derived from a total stored before the bank existed. */
function bankOf(cfg: { bankSessions?: number; maxSessions?: number } | undefined, sessionsPerDay: number): number {
  const set = cfg?.bankSessions
    ?? (cfg?.maxSessions !== undefined ? cfg.maxSessions - sessionsPerDay : DEFAULT_BANK_SESSIONS);
  return Math.min(MAX_BANK_SESSIONS, Math.max(0, set));
}

function capsOf(rules: BudgetRules): { perDay: number; bankMax: number } {
  return {
    perDay: Math.max(0, Math.floor(rules.sessionsPerDay)),
    bankMax: Math.max(0, Math.floor(rules.bankSessions)),
  };
}

/** A site that has never spent anything: a full row and a full bank. */
export function fullBudget(rules: BudgetRules, today: string): Budget {
  return { used: 0, bank: capsOf(rules).bankMax, day: today };
}

/**
 * A budget as read from storage. One stored while sessions refilled through the
 * day has `sessions` and `at` instead: it stays on today, with any part-refilled
 * session rounded up so the change takes nothing away.
 */
export function readBudget(stored: unknown, rules: BudgetRules, today: string): Budget {
  const s = (stored ?? {}) as { used?: unknown; bank?: unknown; day?: unknown; sessions?: unknown };
  if (typeof s.used === 'number' && typeof s.bank === 'number' && typeof s.day === 'string') {
    return { used: s.used, bank: s.bank, day: s.day };
  }
  if (typeof s.sessions !== 'number') return fullBudget(rules, today);
  const { perDay } = capsOf(rules);
  const held = Math.max(0, s.sessions);
  const bank = Math.min(held, Math.max(0, typeof s.bank === 'number' ? s.bank : held - perDay));
  return { used: Math.max(0, perDay - Math.ceil(held - bank)), bank: Math.ceil(bank), day: today };
}

/** Whole days from one logical day to another; negative if the clock went back. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) || 0;
}

/**
 * The budget as it stands on `today`. Each day that ended banks what its row had
 * left, and a day with no visit left its whole row. A bank already over a lowered
 * setting keeps what it has and takes no more.
 */
export function settle(b: Budget, rules: BudgetRules, today: string): Budget {
  const days = daysBetween(b.day, today);
  if (days <= 0) return b;
  const { perDay, bankMax } = capsOf(rules);
  const saved = Math.max(0, perDay - b.used) + perDay * (days - 1);
  return { used: 0, bank: b.bank >= bankMax ? b.bank : tidy(Math.min(bankMax, b.bank + saved)), day: today };
}

/**
 * Save `sessions` (a fraction is fine): to the bank up to its size, then back
 * to the day's row up to what it has used. Past both they're lost. A bank
 * already at or over its size keeps what it has and takes no more.
 */
export function deposit(b: Budget, rules: BudgetRules, today: string, sessions: number): Budget {
  const now = settle(b, rules, today);
  if (sessions <= 0) return now;
  const { bankMax } = capsOf(rules);
  const toBank = Math.min(Math.max(0, bankMax - now.bank), sessions);
  const toRow = Math.min(Math.max(0, now.used), sessions - toBank);
  return {
    ...now,
    used: toRow > 0 ? tidy(now.used - toRow) : now.used,
    bank: toBank > 0 ? tidy(now.bank + toBank) : now.bank,
  };
}

/** What is held on `today`: the day's row and the bank, within the current settings. */
export function heldAt(b: Budget, rules: BudgetRules, today: string): { daily: number; bank: number } {
  const { perDay, bankMax } = capsOf(rules);
  const now = settle(b, rules, today);
  return { daily: Math.max(0, perDay - now.used), bank: Math.min(bankMax, now.bank) };
}

/**
 * A count of sessions as the gate writes it: one decimal, rounded to the
 * nearest tenth, and a whole number written plainly ("3", not "3.0") unless
 * `tenths` asks for its point, as counts read together do when one has a
 * fraction. Fractions show so saving visibly moves the number. Rounding down was tried,
 * so the count never claimed more than was held; the owner wants the nearest.
 */
export function sessionCount(n: number, tenths = false): string {
  const v = Math.round(tidy(Math.max(0, n)) * 10) / 10;
  return !tenths && Number.isInteger(v) ? `${v}` : v.toFixed(1);
}

/** Whether any of `counts` has a fraction, so all of them are written with one. */
function anyFraction(...counts: number[]): boolean {
  return counts.some((n) => sessionCount(n).includes('.'));
}

/** "2.4 left today", "1 banked". The dialog's title already says session. */
export function sessionsLeftLine(n: number, banked = false, tenths = false): string {
  return `${sessionCount(n, tenths)} ${banked ? 'banked' : 'left today'}`;
}

/** What ending early does to the count: "2 → 2.9 left today", or the plain line if it doesn't move it. */
export function sessionsChangeLine(from: number, to: number, banked = false, tenths = anyFraction(from, to)): string {
  const a = sessionCount(from, tenths);
  const b = sessionCount(to, tenths);
  if (a === b) return sessionsLeftLine(from, banked, tenths);
  return `${a} → ${b} ${banked ? 'banked' : 'left today'}`;
}

/**
 * The two counts under a pill with today's dot beside it: "1.5 → 2.0 banked" and
 * "3.5 left today". Today's is everything left of the day, though only one dot
 * is drawn: the dot's own share read as if the rest of the day had gone.
 */
export function bankedAndToday(from: number, to: number, today: number): [string, string] {
  const tenths = anyFraction(from, to, today);
  return [sessionsChangeLine(from, to, true, tenths), sessionsLeftLine(today, false, tenths)];
}

/**
 * The smallest piece that starts a session: what the count rounds up to its
 * first tenth, so a piece shown as "0.1" starts and one shown as "0" doesn't.
 */
export const MIN_START = 0.05;

/**
 * How much of a session the next start gets: 1 while a whole is held, else
 * what is left as a shorter final session, or 0 when that is under MIN_START.
 */
export function nextShare(b: Budget, rules: BudgetRules, today: string): number {
  const { daily, bank } = heldAt(b, rules, today);
  const total = tidy(daily + bank);
  if (total >= 1) return 1;
  return total >= MIN_START ? total : 0;
}

/** Whether a session can start on `today`. */
export function canStart(b: Budget, rules: BudgetRules, today: string): boolean {
  return nextShare(b, rules, today) > 0;
}

/**
 * The dots the gate shows for `budget`, filled as `shown` holds them: the same
 * budget, or what it becomes once a start that is counting down is spent, so
 * the dot drains in place. The bank is a backup, not something to
 * plan the day around, so it is shown only once the day's row is empty, and
 * then in the row's place, every slot of it. A row with less than one session
 * left counts as used up; its fraction is `scrap`, a dot of its own beside the
 * bank, since folding it into a full bank hid it and a start then seemed to
 * cost a sliver. Under MIN_START it reads as 0, so it gets no dot. `held` can end in a fraction: the dot still being saved.
 */
export function dotsShown(b: Budget, rules: BudgetRules, today: string, shown: Budget = b):
  { kind: 'row' | 'bank'; held: number; slots: number; scrap?: number } {
  const { perDay, bankMax } = capsOf(rules);
  const before = heldAt(b, rules, today);
  const after = heldAt(shown, rules, today);
  if (before.daily < 1 && before.bank > 0) {
    const bank = { kind: 'bank' as const, held: after.bank, slots: bankMax };
    return before.daily >= MIN_START ? { ...bank, scrap: after.daily } : bank;
  }
  return { kind: 'row', held: after.daily, slots: perDay };
}

/**
 * The dots to draw and the line under them. With the row's scrap beside the
 * bank the line is in two, `line` for the bank and `today` for the row: one sum
 * read as more banked than there was.
 */
export function sessionsView(b: Budget, rules: BudgetRules, today: string, shown: Budget = b):
  ReturnType<typeof dotsShown> & { line: string; today?: string } {
  const dots = dotsShown(b, rules, today, shown);
  // Decided over the counts before and after a start together, so pressing
  // Start changes digits and never adds or drops a point.
  const tenths = [b, spend(b, rules, today) ?? b].some((state) => {
    const { held, scrap = 0 } = dotsShown(b, rules, today, state);
    return anyFraction(held, scrap);
  });
  const line = sessionsLeftLine(dots.held, dots.kind === 'bank', tenths);
  return dots.scrap === undefined ? { ...dots, line } : { ...dots, line, today: sessionsLeftLine(dots.scrap, false, tenths) };
}

/**
 * Start a session of `nextShare`: one from the row, or, once the row has less
 * than one left, what it has and the rest from the bank.
 */
export function spend(b: Budget, rules: BudgetRules, today: string): Budget | null {
  const now = settle(b, rules, today);
  const { daily, bank } = heldAt(now, rules, today);
  if (daily >= 1) return { ...now, used: tidy(now.used + 1) };
  const share = nextShare(now, rules, today);
  if (share <= 0) return null;
  return { ...now, used: tidy(now.used + daily), bank: tidy(Math.max(0, bank - (share - daily))) };
}
