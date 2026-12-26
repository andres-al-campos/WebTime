// Settings behaviour in the dropdown, read from the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const card = readFileSync('src/popup/session-card.ts', 'utf8');

test('the cooldown stepper shows a word at zero, not "0 min"', () => {
  assert.match(card, /zeroLabel: 'None'/, "the cooldown stepper must pass a zeroLabel");
});

test('the zero label hides the unit suffix', () => {
  // "Off min" would be worse than "0 min".
  assert.match(
    card,
    /if \(unitEl\) unitEl\.style\.display = off \? 'none' : '';/,
    'the unit must be hidden while the zero label shows'
  );
});

test('the zero label is accepted back when typed', () => {
  // The field is contentEditable and renders "Off"; committing that text must
  // mean zero, not revert to the previous value.
  assert.match(card, /raw\.toLowerCase\(\) === opts\.zeroLabel\.toLowerCase\(\)/);
});

// ── Zero as a state vs zero as a quantity ────────────────────────────────────
// "Disabled" was right for the nudge interval because a zero there is a real,
// handled state. The other steppers are not the same case, and these pin the
// two that were looked at and deliberately left without a zero label.

const uiMgr = readFileSync('src/popup/ui-manager.ts', 'utf8');

test('inactivity floors above zero, because zero stops the clock forever', () => {
  // isActive() is `now - lastActivity < threshold`. At 0 that is false the
  // instant activity is recorded, so the tab never counts as active and time
  // never accrues. A "0 = instant" label would name a state the code breaks in.
  const call = /'inactivity-stepper'[\s\S]*?\}\);/.exec(uiMgr);
  assert.ok(call, 'the inactivity stepper must be findable');
  assert.match(call[0], /min: 5\b/, 'inactivity must not be settable to 0');
  assert.match(call[0], /step: 5\b/, 'inactivity steps in 5s');
  assert.doesNotMatch(call[0], /zeroLabel/, 'zero is unreachable here, so a zero label would be dead code');
});

test('a dynamic min is honoured when typing, not just when stepping', () => {
  // Two commit paths read the bound. If only stepOnce used the live value,
  // typing "0" into the seconds box would walk straight through the floor.
  assert.match(card, /const minOf = \(\) =>/, 'the stepper must resolve min through one helper');
  assert.match(card, /cur = quantize\(Math\.max\(minOf\(\)/, 'commitTyped must clamp to the live min');
  assert.match(card, /const min = minOf\(\);/, 'stepOnce must read the live min');
});

test('aborting a shortcut capture restores what was there, not the default', () => {
  // The field showed '(disabled)' while dataset.disabled stayed set. Restoring a
  // hardcoded 'Ctrl+E' on abort left the display saying Ctrl+E while save() —
  // which reads the dataset flag, not the text — still stored null. Two deciders
  // for one state, disagreeing. It also forgot custom shortcuts on a stray focus.
  assert.match(uiMgr, /let priorValue = input\.value;/, 'capture must remember the prior value');
  assert.match(uiMgr, /priorValue = input\.value;[\s\S]{0,120}input\.value = CAPTURING_LABEL/,
    'the prior value must be captured on focus, before the placeholder overwrites it');
  assert.match(uiMgr, /input\.value = priorValue;/, 'abort must restore it');
  assert.doesNotMatch(uiMgr, /input\.value = 'Ctrl\+E';/, "abort must not hardcode the default");
});

test('the shortcut label is display text, not program state', () => {
  // "(disabled)" was BOTH the label and a sentinel that writeSettings compared
  // against. That made rewording the label a behaviour change: rename it and the
  // comparison stops matching, so a disabled shortcut saves as enabled. The
  // dataset flag is the one decider now, and the label is free to be reworded.
  const save = /function writeSettings[\s\S]*?\n\}/.exec(uiMgr);
  assert.ok(save, 'writeSettings must be findable');
  assert.doesNotMatch(save[0], /value !== SHORTCUT_DISABLED_LABEL|value !== '\(disabled\)'/,
    'save must not decide disabled-ness by comparing the displayed text');
  assert.match(save[0], /dataset\.disabled === 'true'/, 'the dataset flag is the decider');

  // One definition of the word, so it cannot drift between the three sites.
  assert.match(uiMgr, /const SHORTCUT_DISABLED_LABEL = /, 'the label must be defined once');
  assert.doesNotMatch(uiMgr, /'\(disabled\)'/, 'no stray literal copies of the label');
});

test('a save while a shortcut is being pressed keeps the stored shortcut', () => {
  // Every change saves, so one can land while the field shows its prompt.
  const save = /function writeSettings[\s\S]*?\n\}/.exec(uiMgr)[0];
  assert.match(save, /value === CAPTURING_LABEL\) \{\s*endSessionShortcut = stored\.global\?\.endSessionShortcut/,
    'writeSettings must keep the stored shortcut while the field shows CAPTURING_LABEL');
});

test('reopening the settings sheet keeps a disabled shortcut disabled', () => {
  // The flag used to be set only by the clear button, so after a reload the
  // field read "disabled" while the flag was unset — the next save re-enabled
  // the shortcut the user had turned off.
  assert.match(uiMgr, /if \(sc === null\) endSessionShortcutEl\.dataset\.disabled = 'true';\s*\n\s*else delete endSessionShortcutEl\.dataset\.disabled;/,
    'load must sync the flag to the stored value in both directions');
});

test('the settings sheet wires its controls once, not once per open', () => {
  // loadSettings runs on every open. Everything it mounts is guarded — the
  // steppers and dropdown keep registries, setupShortcutCapture uses a dataset
  // flag — except the shortcut's clear button, which stacked a listener per
  // open. Harmless only because the handler is idempotent.
  const clear = /const endSessionShortcutClearEl[\s\S]*?\n    \}/.exec(uiMgr);
  assert.ok(clear, 'the clear-button wiring must be findable');
  assert.match(clear[0], /dataset\.clearSetup !== 'true'/, 'the clear button must be wired once');
  assert.match(clear[0], /dataset\.clearSetup = 'true'/, 'and must record that it was');

  // The handler outlives the loadSettings call that wired it, so it must look
  // the field up when it fires rather than capturing a possibly-stale node.
  assert.match(clear[0], /getElementById\('end-session-shortcut'\)/,
    're-query the field inside the handler, do not close over it');
});
