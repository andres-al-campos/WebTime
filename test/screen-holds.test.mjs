// The pause screen, the two popups and the nudge share one blur. Each hid it on
// closing, which left an average popup unseen, holding the clock and swallowing
// the end-session shortcut. `npm run drive -- one-dialog` shows it in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const bundled = await build({
  entryPoints: ['src/shared/screen-holds.ts'], bundle: true, format: 'esm', write: false,
});
const { createScreen, dialogsToClose } = await import(
  `data:text/javascript,${encodeURIComponent(bundled.outputFiles[0].text)}`
);

/** A screen that records whether the blur is up and the keyboard blocked. */
function fakeScreen() {
  const page = { blurred: false, keysBlocked: false, resumed: null };
  const screen = createScreen({
    show: () => { page.blurred = true; },
    hide: (resume) => { page.blurred = false; page.resumed = resume; },
    blockKeys: (on) => { page.keysBlocked = on; },
  });
  return { page, screen };
}

const HOLDERS = ['gate', 'end-session', 'average-popup', 'nudge'];

test('after any sequence of holds and releases, the blur and keys match who holds', () => {
  const moves = HOLDERS.flatMap((h) => [['hold', h], ['release', h]]);
  // Every sequence of up to five moves.
  const walk = (path) => {
    const { page, screen } = fakeScreen();
    const held = new Set();
    for (const [move, holder] of path) {
      screen[move](holder);
      held[move === 'hold' ? 'add' : 'delete'](holder);
      const why = `after ${path.map((p) => p.join(' ')).join(', ')}`;
      assert.equal(page.blurred, held.size > 0, `blur ${why}`);
      assert.equal(page.keysBlocked, [...held].some((h) => h !== 'nudge'), `keys ${why}`);
    }
    if (path.length < 5) for (const move of moves) walk([...path, move]);
  };
  walk([]);
});

test('the last release decides whether paused media resumes', () => {
  const { page, screen } = fakeScreen();
  screen.hold('end-session');
  screen.release('end-session', false);
  assert.equal(page.resumed, false);
});

test('the pause screen replaces whatever dialog is up', () => {
  assert.deepEqual(dialogsToClose('gate', ['average-popup']), ['average-popup']);
  assert.deepEqual(dialogsToClose('gate', ['end-session']), ['end-session']);
  assert.deepEqual(dialogsToClose('gate', ['gate']), []);
});

test('nothing else opens over a dialog', () => {
  for (const next of ['end-session', 'average-popup']) {
    for (const up of ['gate', 'end-session', 'average-popup']) {
      assert.equal(dialogsToClose(next, [up]), null, `${next} over ${up}`);
    }
    assert.deepEqual(dialogsToClose(next, []), []);
  }
});

test('content.ts reaches the blur only through the screen', () => {
  const content = readFileSync('src/content.ts', 'utf8');
  for (const [name, expected] of [['showBlurOverlay', 2], ['hideBlurOverlay', 2], ['blockKeyboard', 3]]) {
    // showBlurOverlay: defined and handed to createScreen. blockKeyboard also
    // once by a superseded copy of the script, standing down.
    const uses = content.split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n')
      .match(new RegExp(`\\b${name}\\b`, 'g')) ?? [];
    assert.equal(uses.length, expected,
      `content.ts uses ${name} ${uses.length} times, not ${expected}. Don't call it from a dialog: ` +
      `use screen.hold() and screen.release(), so closing one can't hide another.`);
  }
});
