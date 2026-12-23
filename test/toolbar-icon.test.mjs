// Tests for src/shared/toolbar-icon.ts.
//
// The case that motivated it: in Firefox the icon came back blank after the
// dropdown closed, because getManifest's paths were already full addresses and
// got the root put in front a second time. The Chrome drive can't see that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const outFile = join(mkdtempSync(join(tmpdir(), 'webtime-icon-test-')), 'toolbar-icon.mjs');
await build({ entryPoints: ['src/shared/toolbar-icon.ts'], bundle: true, format: 'esm', outfile: outFile, platform: 'node' });
const { iconPaths } = await import(pathToFileURL(outFile).href);

for (const [browser, root] of [['Firefox', 'moz-extension://abc/'], ['Chrome', 'chrome-extension://abc/']]) {
  test(`${browser}: a path as written and a full address come out the same`, () => {
    const want = { 16: `${root}images/icon16.png?v=1.2.3` };
    assert.deepEqual(iconPaths({ 16: 'images/icon16.png?v=1.2.3' }, root), want);
    assert.deepEqual(iconPaths(want, root), want);
  });
}
