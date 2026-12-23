// What ends up inside the store zips.
//
// This is invisible from the outside: an extension with 1.4MB of screenshots
// and source maps in it works perfectly. It is only wrong when someone
// downloads it, so nothing but a test on the packaged layout catches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

test('extension/images holds only what the extension loads', () => {
  // Store screenshots live in store-assets/, outside the packaged dirs. Both
  // packagers copy images/ wholesale, so anything dropped here ships — an
  // exclusion pattern would fix today's files and leave the trap.
  const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
  // The manifest, and the icons swapped in while the dropdown is open.
  const referenced = new Set(
    (JSON.stringify(manifest) + readFileSync('src/shared/toolbar-icon.ts', 'utf8'))
      .match(/images\/[A-Za-z0-9._-]+/g)
      ?.map((p) => p.replace('images/', '')) ?? []
  );
  assert.ok(referenced.size > 0, 'the manifest must reference at least the icon');

  for (const file of readdirSync('extension/images')) {
    if (file === '.DS_Store') continue;   // Finder litter; both packagers -x it
    assert.ok(referenced.has(file),
      `extension/images/${file} is not loaded by the manifest or src/shared/toolbar-icon.ts — ` +
      `store artwork belongs in store-assets/, or it ships to every user`);
  }
});

test('the store screenshots are on disk, at the one size both stores take', () => {
  // Moving them out of the extension must not mean losing them. One set
  // serves both stores, so it has to fit the stricter one.
  const pictures = readdirSync('store-assets/screenshots').filter((f) => f.endsWith('.png'));
  assert.ok(pictures.length > 0, 'store-assets/screenshots must hold the store pictures');
  for (const file of pictures) {
    const png = readFileSync(`store-assets/screenshots/${file}`);
    const size = `${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`;
    assert.equal(size, '1280×800',
      `store-assets/screenshots/${file} is ${size}. The Chrome Web Store takes ` +
      `only 1280×800 or 640×400. Fix: sips -z 800 1280 store-assets/screenshots/${file}`);
  }
});

test('the extension name fits both stores', () => {
  const { name } = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
  assert.ok(name.length <= 45,
    `the manifest name "${name}" is ${name.length} characters. AMO refuses a name over 45, ` +
    `and Chrome shows the manifest name as the listing title. Fix: shorten "name" in extension/manifest.json.`);
});

test('every Firefox zip build.sh makes is named by build.sh, not by web-ext', () => {
  const builds = readFileSync('build.sh', 'utf8').split('\n').filter((l) => /web-ext build/.test(l));
  assert.ok(builds.length > 0, 'build.sh no longer calls web-ext build; update this test');
  for (const line of builds) {
    assert.match(line, /--filename /,
      `build.sh calls web-ext build without --filename: ${line.trim()}\n` +
      'web-ext then names the zip after the manifest name, and release.sh looks for web_time-VERSION.zip. ' +
      'Fix: add --filename "web_time-${VERSION}.zip" (or web_time.zip for the dev build).');
  }
});

test('source maps are tied to the debug flag, not always on', () => {
  // A map excluded from the zip but still emitted leaves a sourceMappingURL
  // pointing at a 404, so the switch has to be at the bundler.
  const build = readFileSync('scripts/build.mjs', 'utf8');
  assert.match(build, /const SOURCEMAPS = DEBUG_ENABLED;/,
    'sourcemaps must follow the release/dev flag');
  assert.match(build, /sourcemap: SOURCEMAPS,/,
    'the bundler must read the flag, not a hardcoded true');
  assert.doesNotMatch(build, /sourcemap: true/,
    'no bundle may hardcode sourcemap: true');
});

// The README's header is HTML and the rest is Markdown, so both forms count.
const readmeTargets = (markdown, html) => {
  const readme = readFileSync('README.md', 'utf8');
  return [...readme.matchAll(markdown), ...readme.matchAll(html)].map((m) => m[1]);
};

test('every local link and image in the README resolves', () => {
  // Moving the screenshots out of extension/images/ orphaned the two README
  // images, and a broken image on GitHub looks identical to a correct one
  // until someone loads the page. Relative targets are cheap to check here.
  const targets = readmeTargets(/\]\(([^)]+)\)/g, /<(?:a|img)\b[^>]*?\b(?:href|src)="([^"]+)"/g);
  assert.ok(targets.length > 10, 'the README should have plenty of links');

  const broken = targets
    .filter((t) => !/^(https?:|mailto:|#)/.test(t))
    .map((t) => t.split('#')[0])
    .filter((t) => t && !existsSync(t));

  assert.deepEqual(broken, [], `README points at files that do not exist: ${broken}`);
});

test('the README images are committed, not just on disk', () => {
  // GitHub renders from the repo, so an untracked image is a broken image
  // there while looking fine locally.
  const images = readmeTargets(/!\[[^\]]*\]\(([^)]+)\)/g, /<img\b[^>]*?\bsrc="([^"]+)"/g)
    .filter((t) => !/^https?:/.test(t));
  assert.ok(images.length > 0, 'the README should show at least its demo');
  const tracked = execFileSync('git', ['ls-files', '--', ...images], { encoding: 'utf8' }).split('\n');
  for (const f of images) assert.ok(tracked.includes(f), `${f} must be tracked by git`);
});

test('the Firefox background carries no chrome.offscreen calls', async () => {
  // Bundled here as build.mjs bundles it, so the check doesn't read a stale dist/.
  const esbuild = await import('esbuild');
  const bundle = async (chrome) => (await esbuild.build({
    entryPoints: ['src/background.ts'], bundle: true, write: false, format: 'iife',
    target: 'es2020', minifySyntax: true,
    define: { __WEBTIME_DEBUG__: 'false', __WEBTIME_CHROME__: String(chrome) },
  })).outputFiles[0].text;
  assert.doesNotMatch(await bundle(false), /offscreen\./,
    'the Firefox background bundle calls the offscreen API, which AMO\'s linter flags as ' +
    '"not implemented by Firefox": keep every chrome.offscreen call inside a function ' +
    'only reached through the __WEBTIME_CHROME__ branch in background.ts, and keep ' +
    'minifySyntax on the background build in build.mjs so esbuild drops it');
  assert.match(await bundle(true), /chrome\.offscreen\.createDocument/,
    'the Chrome background bundle lost its offscreen keep-alive: check __WEBTIME_CHROME__ ' +
    'in background.ts and the Chrome rebuild in build.mjs');
});

test('the AMO source package lists only what the build reads', () => {
  // The owner: the store's source upload "should only have the code. always".
  // source-zip.sh proves the list is enough by rebuilding; this keeps it from growing.
  const script = readFileSync('scripts/source-zip.sh', 'utf8');
  const list = script.match(/^SOURCES=\(([\s\S]*?)\)/m);
  assert.ok(list, 'scripts/source-zip.sh has no SOURCES=( … ) list: if it was renamed, update this test');
  const entries = list[1].split(/\s+/).filter(Boolean);
  const notCode = entries.filter((e) => /^(store-assets|docs|dev|test|tests|designs|plans|artifacts|README|AGENTS|PRIVACY|scripts\/drive|scripts\/install-local)/.test(e));
  assert.deepEqual(notCode, [],
    `the source zip would carry ${notCode.join(', ')}, which the build doesn't read: ` +
    'remove it from SOURCES in scripts/source-zip.sh (instructions for reviewers go in its BUILD.md)');
});
