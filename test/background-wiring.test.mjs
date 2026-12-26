// Rules about background.ts that only show as lost data: what is written, and in
// what order, at a day's end or with a store this build can't read. It needs a
// browser to run, so these read the source. What a person can see go wrong is
// driven in a browser instead (scripts/drive/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/background.ts', 'utf8');

// --- debug logging ---------------------------------------------------------

test('release.sh builds with debug logging compiled out', () => {
  // ./build.sh leaves the trace on for development. If release.sh ever stops
  // passing WEBTIME_DEBUG=0, the published add-on logs every tab switch and
  // tick to users' consoles — visible to them, invisible to us.
  const release = readFileSync('release.sh', 'utf8');
  assert.match(
    release,
    /WEBTIME_DEBUG=0\s+\.\/build\.sh/,
    'release.sh must invoke build.sh with WEBTIME_DEBUG=0',
  );
});

test('log() survives being imported without the build-time define', () => {
  // Tests bundle modules directly, with no esbuild `define`, so a bare read of
  // __WEBTIME_DEBUG__ would be a ReferenceError rather than undefined.
  const utils = readFileSync('src/shared/utils.ts', 'utf8');
  assert.match(
    utils,
    /typeof __WEBTIME_DEBUG__ !== 'undefined'/,
    'log() must typeof-guard the define so it is safe under test',
  );
});

// ---------------------------------------------------------------------------
// SESSION HISTORY WRITE PATH
//
// sessions[domain] holds ONE session per domain, so every write point is a
// last chance: after the next assignment the finished session is gone. Two
// orderings carry the whole feature and neither can fail loudly.
//
//   1. fireCooldown must record BEFORE `sessions[domain] = nextSession`.
//   2. rolloverIfNewDay must record BEFORE `currentDateStr = newDateStr` (else
//      the day's last session files under tomorrow) and before the delete loop
//      (else there is nothing left to record).
//
// Both would silently drop data with the extension otherwise working normally.
// ---------------------------------------------------------------------------

/** The body of a named function declaration, up to the next top-level one. */
function functionBody(name) {
  const at = src.indexOf(`function ${name}(`);
  assert.notEqual(at, -1, `no function ${name}`);
  const rest = src.slice(at);
  const next = rest.indexOf('\nfunction ', 1);
  return next === -1 ? rest : rest.slice(0, next);
}

test('endSession keeps hold of the session it is about to delete', () => {
  const body = functionBody('endSession').replace(/\/\/[^\n]*/g, '');
  const hold = body.search(/const session = sessions\[domain\]/);
  const del = body.indexOf('delete sessions[domain]');
  const record = body.search(/recordFinishedSession\(domain, session,/);
  assert.notEqual(hold, -1, 'endSession must take the session into a local first');
  assert.notEqual(del, -1, 'endSession must still remove the session');
  assert.notEqual(record, -1, 'endSession must record the session it held, not sessions[domain]');
  assert.ok(hold < del, 'the session must be held BEFORE it is deleted, or there is nothing to record');
});

test('endSession stops the clock before recording, so the final seconds are banked', () => {
  // Strip comments first: the prose above the calls mentions syncClock(), and
  // matching that instead of the real call let an inverted ordering pass.
  const body = functionBody('endSession').replace(/\/\/[^\n]*/g, '');
  const del = body.indexOf('delete sessions[domain]');
  const sync = body.indexOf('syncClock()');
  const record = body.indexOf('recordFinishedSession(');
  assert.notEqual(sync, -1, 'endSession must still stop the clock');
  assert.ok(
    del < sync,
    'the session must be deleted BEFORE syncClock(): with it still there the ' +
    'site is not at the gate and the clock keeps running',
  );
  assert.ok(
    sync < record,
    'syncClock() must run BEFORE recordFinishedSession, or dailyTotal() is ' +
    'stale and the recorded `used` is short by the unbanked tail',
  );
});

test('rollover records the day-ended session before the date moves', () => {
  const body = functionBody('rolloverIfNewDay');
  const record = body.indexOf('recordFinishedSession(');
  const reassign = body.search(/currentDateStr\s*=\s*newDateStr/);
  assert.notEqual(record, -1, 'rolloverIfNewDay must call recordFinishedSession');
  assert.notEqual(reassign, -1, 'rolloverIfNewDay must still advance the date');
  assert.ok(
    record < reassign,
    'recordFinishedSession must run BEFORE currentDateStr = newDateStr, or the ' +
    "ending day's last session is filed under the new day",
  );
});

test('rollover records before deleting the sessions', () => {
  const body = functionBody('rolloverIfNewDay');
  const record = body.indexOf('recordFinishedSession(');
  const del = body.search(/delete sessions\[domain\]/);
  assert.notEqual(del, -1, 'rolloverIfNewDay must still clear the sessions');
  assert.ok(
    record < del,
    'recordFinishedSession must run BEFORE the delete loop, or there is ' +
    'nothing left to record',
  );
});

test('the date moves only in rolloverIfNewDay and at startup', () => {
  // A second place that moved currentDateStr (the day-reset setting) skipped
  // recording running sessions, so their minutes vanished from the history.
  const outside = src.replace(functionBody('rolloverIfNewDay'), '');
  const moves = [...outside.matchAll(/currentDateStr\s*=(?!=)/g)].length;
  assert.equal(moves, 1,
    'currentDateStr is assigned outside rolloverIfNewDay. Call rolloverIfNewDay() ' +
    'instead, so running sessions are recorded against the day that ends.');
});

test('rollover passes the ending date explicitly', () => {
  // The default parameter reads currentDateStr, which is correct everywhere
  // EXCEPT here — this is the one caller that must name the day it is leaving.
  const body = functionBody('rolloverIfNewDay');
  assert.match(
    body,
    /recordFinishedSession\([^)]*currentDateStr\s*\)/,
    'the rollover call must pass currentDateStr explicitly as the date',
  );
});

test('history is stored under its own key, not the wiped session state', () => {
  // SESSION_STATE_KEY is removed on every rollover by design; history living
  // there would be deleted at precisely the moment it becomes worth keeping.
  const protocol = readFileSync('src/shared/protocol.ts', 'utf8');
  assert.match(protocol, /SESSION_HISTORY:\s*'webTimeSessionHistory'/,
    'history needs its own storage key');
  // Match the body by braces rather than functionBody(): clearSessionState is
  // followed by a comment block, not another `function`, so the naive scan runs
  // past its end and into the history section it is supposed to exclude.
  const at = src.indexOf('function clearSessionState()');
  assert.notEqual(at, -1, 'no clearSessionState');
  const clear = src.slice(at, src.indexOf('\n}', at));
  assert.ok(
    !clear.includes('STORAGE.SESSION_HISTORY'),
    'clearSessionState must not remove the history key',
  );
});

test('rollover returns what each session had left before discarding it', () => {
  const body = functionBody('rolloverIfNewDay').replace(/\/\/[^\n]*/g, '');
  const giveBack = body.indexOf('returnUnused(domain, session)');
  const reset = body.indexOf('setDailyTotal(');
  assert.notEqual(giveBack, -1, 'rollover must return the unused part of a running session');
  assert.ok(
    giveBack < reset,
    'returnUnused must run BEFORE setDailyTotal: what is left is measured ' +
    'against the day total, and after the reset every session looks unused',
  );
});

test('rollover stays synchronous', () => {
  // rolloverIfNewDay runs inside the tick path; awaiting a settings read here
  // would reorder the record after the deletes below it, and returnUnused runs
  // there too.
  const body = functionBody('rolloverIfNewDay').replace(/\/\/[^\n]*/g, '');
  assert.ok(!/\bawait\b/.test(body), 'rolloverIfNewDay must stay synchronous');
  assert.ok(!/\bawait\b/.test(functionBody('returnUnused')), 'returnUnused must stay synchronous');
});

// Every history store is read through a guarded reader, and every write to
// one is skipped while that read refused. The failure this pins: an unreadable
// store reads as empty, and the next save writes that emptiness over the real
// thing. It happened once per store. A list the test checks cannot forget a
// write path the way a person fixing one store at a time can.
const HISTORY_WRITES = {
  // storage key constant       -> the latch its writer must check
  'STORAGE.TRACKED_TIME':    'trackedTimeReadOnly',
  'STORAGE.SESSION_HISTORY': 'sessionHistoryReadOnly',
};

/** The function body containing `index` in `text`. */
function enclosingFunction(text, index) {
  // Signature may span lines (recordFinishedSession's does), so match only the
  // head and take the next top-level closing brace as the end.
  const starts = [...text.matchAll(/\n(?:export )?(?:async )?function (\w+)\s*\(/g)]
    .filter((m) => m.index < index);
  const m = starts[starts.length - 1];
  const bodyEnd = text.indexOf('\n}\n', m.index + 1);
  return { name: m[1], body: text.slice(m.index, bodyEnd), offset: m.index };
}

test('every write to a history store sits behind its read-only latch', () => {
  const allSrc = ['src/background.ts', 'src/popup/popup-init.ts', 'src/popup/ui-manager.ts',
                  'src/popup/session-card.ts', 'src/popup/storage-panel.ts']
    .map((f) => [f, readFileSync(f, 'utf8')]);

  let found = 0;
  for (const [file, text] of allSrc) {
    for (const m of text.matchAll(/storage\.local\.set\(\{\s*\[(STORAGE\.\w+)\]/g)) {
      const latch = HISTORY_WRITES[m[1]];
      if (!latch) continue;          // settings, today's session state, flags
      found++;
      assert.equal(file, 'src/background.ts',
        `${m[1]} is written from ${file}; only the background may write history`);
      const fn = enclosingFunction(text, m.index);
      const guard = fn.body.indexOf(`if (${latch})`);
      assert.ok(guard !== -1, `${fn.name} writes ${m[1]} without checking ${latch}`);
      assert.ok(fn.offset + guard < m.index,
        `${fn.name} checks ${latch} after writing ${m[1]}, not before`);
    }
  }
  assert.equal(found, Object.keys(HISTORY_WRITES).length,
    'every history store should have exactly one writer — a new one needs a latch');

  // A bare-literal key would slip past the pattern above entirely.
  for (const [file, text] of allSrc) {
    assert.doesNotMatch(text, /storage\.local\.set\(\{\s*(trackedTime|sessionHistory)\s*:/,
      `${file} writes a history store by literal key, bypassing this check`);
  }
});

test('each latch is set when its read refuses or fails', () => {
  for (const [loader, latch] of [['loadTimeData', 'trackedTimeReadOnly'],
                                 ['loadSessionHistory', 'sessionHistoryReadOnly']]) {
    const body = new RegExp(`async function ${loader}[\\s\\S]*?\\n\\}`).exec(src);
    assert.ok(body, `${loader} must be findable`);
    const [tryPart, catchPart] = body[0].split(/\} catch/);
    assert.match(tryPart, /read\.fromFuture/, `${loader} must check fromFuture`);
    assert.match(tryPart, new RegExp(`${latch} = true`),
      `${loader} must latch when the store is from a newer build`);
    assert.ok(catchPart, `${loader} must have a catch`);
    assert.match(catchPart, new RegExp(`${latch} = true`),
      `${loader} must latch when the read fails — an empty stand-in is not the truth`);
  }
});

test('the save early-return does not strand the re-entry flag', () => {
  const save = /async function saveTimeData[\s\S]*?\n\}/.exec(src);
  const guard = /if \(trackedTimeReadOnly\)[\s\S]{0,200}?return;/.exec(save[0]);
  assert.ok(guard, 'saveTimeData must bail out when read-only');
  assert.match(guard[0], /isSaving = false/,
    'the early return must clear isSaving, or saving deadlocks forever');
});

test('a save during another save keeps its time and is written after', () => {
  // A domain switch saves and then moves trackedTabDomain in the same turn, so a
  // save that returned early without recording lost that site's time for good.
  const save = /async function saveTimeData[\s\S]*?\n\}/.exec(src)[0];
  const inFlight = /if \(isSaving\) \{[^}]*saveAgain = true;[^}]*return;/.exec(save);
  assert.ok(inFlight, 'a save that finds one in flight must ask for another');
  assert.ok(save.indexOf('recordTime()') !== -1 && save.indexOf('recordTime()') < inFlight.index,
    'saveTimeData must call recordTime() before it can return for a save in flight');
  assert.match(save, /finally \{[\s\S]*if \(saveAgain\)[\s\S]*saveTimeData\(\)/,
    'the save in flight must run the one that was asked for');
});

test('the tracked-time store is read and written under the same key', () => {
  // A literal here and STORAGE.TRACKED_TIME there would read one key and write
  // another: the history would look permanently empty and silently duplicate.
  const save = /async function saveTimeData[\s\S]*?\n\}/.exec(src);
  assert.match(save[0], /\[STORAGE\.TRACKED_TIME\]: storageData/,
    'the write must use the protocol constant, not a bare trackedTime literal');
  assert.match(save[0], /version: TRACKED_TIME_VERSION/,
    'the written version must be the constant the reader compares against');
});

test('clockStart refuses to start unless the gates allow it', () => {
  // The clock has had two deciders before: a caller starting it on its own
  // judgement while the gates said stop. The guard inside clockStart is what
  // makes the gates the only decider, whoever calls it.
  const at = src.indexOf('function clockStart(): void {');
  assert.notEqual(at, -1, 'clockStart() not found; update this test if it was renamed');
  const firstLine = src.slice(at).split('\n')[1].trim();
  assert.equal(firstLine, 'if (!shouldClockRun()) return;',
    'clockStart() must open with `if (!shouldClockRun()) return;` so nothing starts the clock past the gates');
});

// ---------------------------------------------------------------------------
// WHERE A SESSION BEGINS
//
// A session used to be started on demand by whichever function asked for it
// first, six of them. With the gate in front of sessions, any such caller is a
// way in behind it, and nothing would fail: the session would simply exist.
// ---------------------------------------------------------------------------

test('only beginSession starts a session', () => {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const callers = [];
  const call = /\bstartSession\(/g;
  let m;
  while ((m = call.exec(code)) !== null) {
    const fns = [...code.slice(0, m.index).matchAll(/\n(?:async )?function (\w+)\(/g)];
    callers.push(fns.length ? fns[fns.length - 1][1] : '(top level)');
  }
  assert.deepEqual(
    callers,
    ['beginSession'],
    'startSession() has a caller other than beginSession. A session begins when ' +
    'the user presses OK on the gate and the countdown runs out; a function ' +
    'that needs the session reads sessions[domain] and returns when it is empty.',
  );
});

test('the clock gate and syncGate both wait for the stored state', () => {
  // A tab can report in before init has read sessions, budgets and rules.
  assert.match(src, /gatesVerdict\(\{\s*stateLoaded,/,
    'currentClockVerdict must pass stateLoaded, or the clock runs on a gated page until the rules load');
  assert.match(src, /async function syncGate\([^)]*\): Promise<void> \{\s*await whenStateLoaded;/,
    'syncGate must await whenStateLoaded first, or it decides the gate from empty state');
  const init = src.slice(src.indexOf('async function init()'));
  assert.ok(init.indexOf('await loadBudgets();') < init.indexOf('stateLoaded = true;')
    && init.indexOf('await loadSessionState();') < init.indexOf('stateLoaded = true;'),
    'init must set stateLoaded only after loadSessionState and loadBudgets');
});


// Switching browser windows fires no tab activation. Without this the clock
// counted the window just left, which only shows with two real windows open.
test('the active tab follows window focus', () => {
  const body = functionBody('handleWindowFocusChanged');
  assert.match(body, /tabs\.query\(\{ active: true, windowId \}\)/,
    'handleWindowFocusChanged must ask which tab is active in the window that gained focus');
  assert.match(body, /activeTabId = tab\.id/, 'handleWindowFocusChanged must make that tab the active one');
});

test('a tab coming forward in a background window is not the active tab', () => {
  const body = functionBody('handleTabActivated');
  assert.ok(body.indexOf('activeInfo.windowId !== focusedWindowId') !== -1
    && body.indexOf('activeInfo.windowId !== focusedWindowId') < body.indexOf('activeTabId = activeInfo.tabId'),
    'handleTabActivated must ignore activations outside the focused window before taking the tab');
});

// dailyTotal() is the tracked TAB's site. A session on another site measured
// against it records the wrong used time: at the day's end every running
// session was filed with the tab's clock, so one site's 17 minutes read as 0.
test('per-site session math reads siteTotal(domain), not the tab clock', () => {
  for (const fn of ['recordFinishedSession', 'returnUnused', 'startCooldown']) {
    assert.doesNotMatch(functionBody(fn), /dailyTotal\(\)/,
      `${fn} measures a named site's session: use siteTotal(domain), since dailyTotal() is the tracked tab's site`);
  }
});
