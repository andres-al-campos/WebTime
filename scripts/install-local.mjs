#!/usr/bin/env node
// Dev loop: get each dev build into the Firefox you develop in, without
// clicking through Install Add-on From File. Release builds never come here.
//
//   node scripts/install-local.mjs package          (every dev ./build.sh)
//   node scripts/install-local.mjs install          (./build.sh install)
//   node scripts/install-local.mjs release-version  (release.sh)
//
// package stamps the next patch number into artifacts/local/web_time.zip, which
// build.sh has just zipped from extension/.
// install restarts that Firefox and waits for its profile to report the build.
//
// The browser does the installing. An enterprise policy names the zip as a
// file: URL, and Firefox's policy code reinstalls a file: URL on every start.
// It skips the install when the version is unchanged, so every dev build takes
// the next patch number of its minor version (2.10.1, 2.10.2, ...), and a
// release takes the next one after that, stamped into the manifest by
// release.sh. A number then names one build, dev or released, and only goes up.
//
// One-time setup:
//
//   1. Pick a Firefox that accepts unsigned add-ons: Developer Edition,
//      Nightly, or a fork. Release Firefox requires Mozilla's signature.
//   2. Name it in .env.local (gitignored; see .env.local.example):
//        WEBTIME_FIREFOX="/Applications/Firefox Developer Edition.app"
//   3. Run ./build.sh install. The first run prints two `defaults write`
//      commands that set the policy; run them, then ./build.sh install again.
//
// The policy lives in that Firefox's macOS preferences domain, not in a
// policies.json inside the app. A browser update replaces the app bundle and
// the file with it (the first real run lost it that way), and macOS refuses
// writes into another app's bundle without App Management permission.
//
// normal_installed removes the add-on's uninstall button in that Firefox; it
// can still be disabled. To undo: `defaults delete <bundle id> ExtensionSettings`,
// the same for EnterprisePoliciesEnabled, then restart the browser.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const localDir = join(root, 'artifacts', 'local');
const localZip = join(localDir, 'web_time.zip');
const browser = process.env.WEBTIME_FIREFOX;
const browserName = browser ? basename(browser, '.app') : '';

// The last patch number used lives beside the zip, gitignored with the rest of
// artifacts/. Without it a machine counts on from the manifest's own patch.
const buildCountFile = join(localDir, 'build-number.json');

/** The next patch version after both `version` and the last build of its minor, saved as used. */
function nextVersion(version) {
  const [x, y, z] = version.split('.').map(Number);
  const minor = `${x}.${y}`;
  let last = {};
  try { last = JSON.parse(readFileSync(buildCountFile, 'utf8')); } catch { /* first build */ }
  // Counts saved as { version, n } come from the four-part scheme, where n was the build.
  const lastZ = last.minor === minor ? last.z : last.version === `${minor}.0` ? last.n : undefined;
  const next = Math.max(z, Number.isInteger(lastZ) ? lastZ : 0) + 1;
  mkdirSync(localDir, { recursive: true });
  writeFileSync(buildCountFile, JSON.stringify({ minor, z: next }));
  return `${minor}.${next}`;
}

function readManifest() {
  return JSON.parse(readFileSync(join(root, 'extension', 'manifest.json'), 'utf8'));
}

function fail(what, fix) {
  console.error(`\n❌ ${what}\n   Fix: ${fix}`);
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function packageLocal() {
  const manifest = readManifest();
  if (!existsSync(localZip)) {
    fail(`No Firefox package at ${localZip}.`, 'run ./build.sh, which builds it with web-ext before this step.');
  }
  checkThreeParts(manifest.version);

  const version = nextVersion(manifest.version);
  const tmp = mkdtempSync(join(tmpdir(), 'webtime-local-'));
  try {
    const stamped = { ...manifest, version, icons: freshIcons(manifest.icons, version) };
    stamped.browser_action = { ...manifest.browser_action, default_icon: freshIcons(manifest.browser_action.default_icon, version) };
    writeFileSync(join(tmp, 'manifest.json'), JSON.stringify(stamped, null, 2));
    // -j stores it as manifest.json at the top level, replacing the store one.
    execFileSync('zip', ['-q', '-j', localZip, join(tmp, 'manifest.json')]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`   Local install:  artifacts/local/web_time.zip (${version})`);
}

// The browser starts with the last build, draws its icon, then installs this one over it.
// It keeps pictures in memory by address, so an icon at the same address stayed the old
// one until another restart. A version on the address makes it load the new file.
function freshIcons(icons, version) {
  return Object.fromEntries(Object.entries(icons).map(([size, path]) => [size, `${path}?v=${version}`]));
}

function checkThreeParts(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    fail(`Version ${version} in extension/manifest.json is not major.minor.patch.`,
      'set it to three numbers, like 2.10.0, in extension/manifest.json and package.json.');
  }
}

/** Stamps the next version into the manifest, package.json and the lockfile, and prints it. */
function releaseVersion() {
  const current = readManifest().version;
  checkThreeParts(current);
  const version = nextVersion(current);
  const esc = current.replace(/\./g, '\\.');
  // In package.json and the lockfile only the project's own entries, right after its name, are its version.
  const stamps = {
    'extension/manifest.json': new RegExp(`("version": ")${esc}"`),
    'package.json': new RegExp(`("name": "webtime",\\s*"version": ")${esc}"`, 'g'),
    'package-lock.json': new RegExp(`("name": "webtime",\\s*"version": ")${esc}"`, 'g'),
  };
  for (const [file, pattern] of Object.entries(stamps)) {
    const path = join(root, file);
    const text = readFileSync(path, 'utf8');
    if (!pattern.test(text)) {
      fail(`${file} does not hold version ${current}, the manifest's.`,
        `set its "version" to ${current} by hand, commit, and run release.sh again.`);
    }
    pattern.lastIndex = 0;
    writeFileSync(path, text.replace(pattern, `$1${version}"`));
  }
  console.log(version);
}

function zipManifest() {
  if (!existsSync(localZip)) {
    fail(`No local package at ${localZip}.`, 'run ./build.sh install, which builds it first.');
  }
  return JSON.parse(execFileSync('unzip', ['-p', localZip, 'manifest.json'], { encoding: 'utf8' }));
}

function bundleId() {
  return execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(browser, 'Contents', 'Info.plist')],
    { encoding: 'utf8' }).trim();
}

// One key of a preferences domain, or undefined. plutil's json format only
// takes a dict or array, so a scalar key is read as raw text instead.
function readDefault(domain, key, format = 'json') {
  try {
    const plist = execFileSync('defaults', ['export', domain, '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const out = execFileSync('plutil', ['-extract', key, format, '-o', '-', '-'],
      { input: plist, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
    return format === 'json' ? JSON.parse(out) : out.trim();
  } catch {
    return undefined;
  }
}

function setupCommands(domain, id) {
  // normal_installed: the browser installs it and keeps the uninstall button
  // away, but it can still be disabled from the add-ons page.
  const entry = `<dict><key>${id}</key><dict>` +
    `<key>installation_mode</key><string>normal_installed</string>` +
    `<key>install_url</key><string>${pathToFileURL(localZip).href}</string></dict></dict>`;
  return `     defaults write ${domain} EnterprisePoliciesEnabled -bool true\n` +
    `     defaults write ${domain} ExtensionSettings '${entry}'`;
}

function checkPolicy(id) {
  if (!browser) {
    fail('No Firefox to install into.',
      'name one that accepts unsigned add-ons in .env.local, e.g. WEBTIME_FIREFOX="/Applications/Firefox Developer Edition.app" (see .env.local.example).');
  }
  if (!existsSync(browser)) {
    fail(`No app at ${browser}.`, 'fix WEBTIME_FIREFOX in .env.local to point at an installed Firefox app bundle.');
  }
  const domain = bundleId();
  const enabled = readDefault(domain, 'EnterprisePoliciesEnabled', 'raw') === 'true';
  const wanted = readDefault(domain, 'ExtensionSettings')?.[id]?.install_url;
  if (enabled && wanted === pathToFileURL(localZip).href) return domain;
  fail(`${browserName} has no policy pointing at ${localZip}, so it will not install this build.`,
    `run these once (they survive browser updates), then ./build.sh install again:\n${setupCommands(domain, id)}`);
}

function running() {
  try {
    execFileSync('pgrep', ['-f', `${browser}/Contents/MacOS/`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Firefox keeps profiles under Application Support/<Profile or Name from
// application.ini>: "Firefox" for Developer Edition too, a fork's own name.
function profilesDir() {
  const ini = readFileSync(join(browser, 'Contents', 'Resources', 'application.ini'), 'utf8');
  const key = (k) => ini.match(new RegExp(`^${k}=(.+)$`, 'm'))?.[1].trim();
  return join(homedir(), 'Library', 'Application Support', key('Profile') ?? key('Name'), 'Profiles');
}

function installedVersion(id) {
  const profiles = profilesDir();
  if (!existsSync(profiles)) return null;
  const found = [];
  for (const profile of readdirSync(profiles)) {
    try {
      const { addons } = JSON.parse(readFileSync(join(profiles, profile, 'extensions.json'), 'utf8'));
      const addon = addons.find((a) => a.id === id);
      if (addon) found.push(addon.version);
    } catch {
      // A profile with no extensions.json, or one caught mid-write.
    }
  }
  return found;
}

async function install() {
  const { version, name, browser_specific_settings: { gecko: { id } } } = zipManifest();
  const domain = checkPolicy(id);

  if (running()) {
    console.log(`🔄 Restarting ${browserName}...`);
    try {
      execFileSync('osascript', ['-e', `tell application "${browser}" to quit`], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      const why = String(e.stderr ?? e.message);
      if (why.includes('-128')) {
        fail(`${browserName} didn't quit: its quit was cancelled (macOS error -128), and it is still running the old build.`,
          `that's a "Quit ${browserName}?" or "close tabs?" prompt answered with Cancel. Quit it yourself or answer the prompt with Quit, then run ./build.sh install again.`);
      }
      fail(`Asking ${browserName} to quit failed: ${why.trim()}`,
        `quit ${browserName} by hand, then run ./build.sh install again.`);
    }
    for (let i = 0; running(); i++) {
      if (i >= 60) {
        fail(`${browserName} did not quit within 30 seconds.`,
          `it may be waiting on a dialog. Quit it by hand, then run ./build.sh install again.`);
      }
      await sleep(500);
    }
  } else {
    console.log(`🚀 Starting ${browserName}...`);
  }
  // Right after a quit, open can fail while macOS is still finishing it, which
  // left the browser closed. A moment later the same open works.
  for (let i = 0; ; i++) {
    try {
      execFileSync('open', ['-a', browser], { stdio: ['ignore', 'ignore', 'pipe'] });
      break;
    } catch (e) {
      if (i >= 10) {
        fail(`${browserName} is closed and didn't reopen: ${String(e.stderr ?? e.message).trim()}`,
          `open ${browserName} by hand. It installs this build as it starts.`);
      }
      await sleep(1000);
    }
  }

  // The policy install runs after startup and the profile records it a moment
  // later, so poll rather than read once.
  let seen = [];
  for (let i = 0; i < 90; i++) {
    seen = installedVersion(id) ?? [];
    if (seen.includes(version)) {
      console.log(`✓ ${browserName} is running ${name} ${version}`);
      return;
    }
    await sleep(1000);
  }
  fail(`${browserName} restarted but reports ${name} ${seen.join(', ') || 'not installed'}, not ${version}.`,
    `open about:policies in ${browserName}. If its Errors tab names the install, that is the cause. ` +
    `If it lists no active policies, ${browserName} is not reading your user preferences: ` +
    `run the setup commands again with sudo and /Library/Preferences/${domain} in place of ${domain}.`);
}

const mode = process.argv[2];
if (mode === 'package') packageLocal();
else if (mode === 'install') await install();
else if (mode === 'release-version') releaseVersion();
else fail(`Unknown mode "${mode ?? ''}".`, 'use: node scripts/install-local.mjs package | install | release-version');
