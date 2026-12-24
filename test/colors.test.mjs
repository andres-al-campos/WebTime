import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const FIX = 'Use BLUE, DARK_BLUE or LIGHT_BLUE from src/shared/colors.ts (var(--accent) or var(--light) in popup.css).';

const named = read('src/shared/colors.ts');
const value = (name) => named.match(new RegExp(`export const ${name} = '(#[0-9a-f]{6})'`))[1];

test('popup.css repeats the blues from colors.ts', () => {
  const css = read('extension/popup/popup.css');
  assert.match(css, new RegExp(`--accent:\\s*${value('BLUE')};`), FIX);
  assert.match(css, new RegExp(`--light:\\s*${value('LIGHT_BLUE')};`), FIX);
});

const hueOf = (r, g, b) => {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (!d) return null;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const light = (max + max - d) / 510;
  const saturation = d / 255 / (1 - Math.abs(2 * light - 1));
  return saturation > 0.45 && light > 0.3 && light < 0.9 ? (h * 60 + 360) % 360 : null;
};

const bluesIn = (line) => [
  ...[...line.matchAll(/#([0-9a-f]{6})/gi)].map((m) => [m[0], [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16))]),
  ...[...line.matchAll(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/g)].map((m) => [m[0], m.slice(1, 4).map(Number)]),
].filter(([, rgb]) => { const h = hueOf(...rgb); return h !== null && h >= 195 && h <= 250; }).map(([text]) => text)
  .concat([...line.matchAll(/oklch\([^)]*?\s(\d+(?:\.\d+)?)\s*(?:\/[^)]*)?\)/g)].filter((m) => m[1] >= 230 && m[1] <= 275).map((m) => m[0]));

const files = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (['dist', 'lib', 'vendor'].includes(e.name) ? [] : files(`${dir}${e.name}/`)) : [`${dir}${e.name}`]);

test('no other blue is typed anywhere', () => {
  const found = [];
  for (const path of ['src/', 'extension/popup/', 'dev/icon/'].flatMap(files)) {
    if (path === 'src/shared/colors.ts' || !/\.(ts|css|html|py)$/.test(path)) continue;
    read(path).split('\n').forEach((line, i) => {
      if (/^\s*--(accent|light):/.test(line)) return;
      for (const blue of bluesIn(line)) found.push(`${path}:${i + 1} ${blue}`);
    });
  }
  assert.deepEqual(found, [], `${found.join(', ')}. ${FIX}`);
});
