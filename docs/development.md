# Development

## Architecture

Functional core, imperative shell. Decisions and arithmetic are pure modules in
`src/shared/` with no browser APIs, tested with `node --test`. Effects —
messaging, storage, alarms — live in the background script.

| Path | Role |
|------|------|
| [`src/background.ts`](../src/background.ts) | The shell: tab and focus listeners, message dispatch, storage, alarms, and the state the gates read. |
| [`src/content.ts`](../src/content.ts) | In-page UI: the timer widget, blur overlay, nudge animation, and all dialogs. |
| [`src/popup/`](../src/popup/) | The toolbar popup — chart building, data processing, state, and UI, bundled to `popup-bundle.js`. |
| [`src/offscreen.ts`](../src/offscreen.ts) | Chrome only: an offscreen document that keeps the MV3 service worker alive. |
| [`src/shared/time-clock.ts`](../src/shared/time-clock.ts) | Timestamp accounting (`banked` + `runningSince`), so a worker that dies mid-count loses nothing. |
| [`src/shared/clock-gates.ts`](../src/shared/clock-gates.ts) | Whether time should be accruing right now. The gate order is load-bearing and tested. |
| [`src/shared/session-model.ts`](../src/shared/session-model.ts) | Session lifecycle math — boundaries, nudge timing, wind-down, wake schedules. |
| [`src/shared/session-budget.ts`](../src/shared/session-budget.ts) | How many sessions a site holds each day, what a start uses, and what reaches the bank. |
| [`src/shared/session-cooldowns.ts`](../src/shared/session-cooldowns.ts) | How long the cooldown after each session lasts. |
| [`src/shared/interventions.ts`](../src/shared/interventions.ts) | Which intervention is due: limit reached, nudge. |
| [`src/shared/session-history.ts`](../src/shared/session-history.ts) | The per-day record of finished sessions. |
| [`src/shared/time-history.ts`](../src/shared/time-history.ts) | Reading the tracked-time store across format versions. A store written by a newer build is refused, never half-read. |
| [`src/shared/storage-health.ts`](../src/shared/storage-health.ts) | How full storage is, in bytes rather than days. |
| [`src/shared/data-export.ts`](../src/shared/data-export.ts) | The exported-backup payload, which names itself so it stays readable without the extension. |
| [`src/shared/protocol.ts`](../src/shared/protocol.ts) | Every string that crosses a boundary: message types, storage keys, alarm and port names. |
| [`src/shared/utils.ts`](../src/shared/utils.ts), [`constants.ts`](../src/shared/constants.ts), [`src/types.ts`](../src/types.ts) | Formatting helpers, tuning defaults, shared types. |

One source builds both browsers. [`extension/manifest.json`](../extension/manifest.json)
is the Firefox (MV2) manifest and the single source of truth;
[`scripts/manifest-chrome.mjs`](../scripts/manifest-chrome.mjs) derives the Chrome (MV3) manifest
from it and assembles `dist-chrome/`. The design record for the port is in
[`docs/chrome-mv3-port.md`](chrome-mv3-port.md).

## Development

Requires Node. All build tooling — esbuild and
[`web-ext`](https://github.com/mozilla/web-ext) — is pinned as a dev dependency,
so a fresh `npm install` is the only setup; nothing needs a global install.

```bash
npm install        # install all dev dependencies (esbuild, web-ext, tsc)
npm run typecheck  # tsc --noEmit
npm test           # run the node:test suites in test/
npm run build      # typecheck + bundle to extension/dist/ and dist-chrome/
npm run watch      # tsc in watch mode
```

`npm run build` bundles `background.ts`, `content.ts`, `offscreen.ts` and the
popup into `extension/dist/` (see [`scripts/build.mjs`](../scripts/build.mjs)), then assembles the
Chrome build in `dist-chrome/`. Those bundled files are what the manifests load.

### Full build + package

[`build.sh`](../build.sh) runs the typecheck, then the tests, and refreshes
both loadable directories in place. A dev build zips Firefox's into
`artifacts/local/` for the dev browser. Only a release build (`release.sh`, which
runs it with `WEBTIME_DEBUG=0`) packages the two store zips into `artifacts/`:
the Firefox one with the project-local `web-ext`, the Chrome one straight from
`dist-chrome/`.

```bash
./build.sh
```

Because it gates on the tests, a failing suite aborts the package step. Debug
logging and source maps are on for a plain `./build.sh` and compiled out by
`release.sh`, so a release ships neither.

Only what the extension loads is packaged: store listing artwork lives in
`store-assets/`, outside the two loadable directories, because both packagers
copy `images/` wholesale.

## Releasing

[`release.sh`](../release.sh) tags a version and publishes its build to
[GitHub Releases](https://github.com/andres-al-campos/WebTime/releases). It takes the
next patch number after the last dev build, so the number never goes backwards
for a browser running dev builds, and commits it to
[`manifest.json`](../extension/manifest.json) before building, so the tag and
the build can never disagree.

```bash
./release.sh
```

It is deliberately strict, and will refuse to run if:

- the working tree is **dirty** (a release tag must match committed code),
- local commits are **not pushed** to `origin`,
- a release with that number **already exists** (run it again: each run takes the next number).

When the checks pass it builds fresh via `build.sh`, then
[`scripts/source-zip.sh`](../scripts/source-zip.sh) writes
`artifacts/web_time-<version>-source.zip` for AMO's source upload: only the files
the build reads, plus a BUILD.md, rebuilt in a fresh folder to prove it makes the
Firefox zip byte for byte. It attaches both store zips to
a `v<version>` release, with notes auto-generated from the commits since the last
release. To cut a new release: commit, push, then run `./release.sh`. Only a new
major or minor version (3.1.0, 4.0.0) is set by hand first, in `manifest.json`
and `package.json`; the release is then its next patch (3.1.0 releases as 3.1.1).

## Testing

Tests live in [`test/`](../test/) and run via `node --test`. Each suite bundles the
relevant `src/shared/` module with esbuild and imports the **real** source (no
copy-pasted logic), so tests can't silently drift from the implementation.
Every pure module has a suite; the two that matter most are
[`clock-gates`](../test/clock-gates.test.mjs) (a playing video must keep counting)
and [`session-model`](../test/session-model.test.mjs).

A few suites, notably [`background-wiring`](../test/background-wiring.test.mjs),
assert against `background.ts` as source text. That is blunt, and used only for
what a browser drive can't reach, such as the order of writes at a day's end.

What you can see or click is checked in a real browser instead:
`./build.sh check --drives` runs every scenario in
[`scripts/drive/`](../scripts/drive/) (about 10 minutes, Chrome only).

```bash
npm test
```
