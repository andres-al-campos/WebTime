// Media WebTime paused plays again only in the tab the user is looking at. A
// session starting closes the gate in every tab of the site, and a background
// tab that resumes is sound from somewhere the user isn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const content = readFileSync('src/content.ts', 'utf8');

test('content.ts plays media only through resumeMedia', () => {
  const lines = content.split('\n');
  const helper = lines.findIndex(l => l.startsWith('function resumeMedia('));
  assert.ok(helper >= 0, 'resumeMedia() is missing from src/content.ts');
  const strays = lines
    .map((l, i) => [i, l])
    .filter(([i, l]) => /\.play\(\)/.test(l) && !(i > helper && i < helper + 4));
  assert.deepEqual(strays.map(([i]) => `src/content.ts:${i + 1}`), [],
    'Media is played outside resumeMedia(). Call resumeMedia(list) instead, so a hidden tab stays quiet.');
});

test('resumeMedia does nothing in a hidden tab', () => {
  const body = content.slice(content.indexOf('function resumeMedia('));
  assert.match(body.slice(0, 200), /visibilityState !== 'visible'\) return/,
    "resumeMedia() must return early when document.visibilityState isn't 'visible'.");
});
