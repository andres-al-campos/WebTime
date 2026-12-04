// Lint: content scripts animate only through animateEl in content.ts.
// Run with: npm test  (or: node --test test/firefox-xrays.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = ['src/content.ts', ...readdirSync('src/shared').map((f) => join('src/shared', f))];

test('content scripts call el.animate only inside animateEl', () => {
  const hits = [];
  for (const file of files) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/\.animate\(/.test(line) && !/return el\.animate\(frames, options\)/.test(line)) hits.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], `${hits.join('\n')}\nFirefox reads animate()'s keyframes from the page's side, which may not touch an ` +
    'object the content script made, so the call throws and nothing moves (Mozilla bug 1414674; Chrome is fine, so the drives miss it). ' +
    'Call animateEl(el, keyframes, options) in content.ts instead: it clones the keyframes into the page with cloneInto first.');
});
