#!/bin/bash
# build.sh - Build WebTime extension with automatic testing

set -e  # Exit immediately if a command fails

# The pre-commit hook stamps the docs a commit changes (dev/hooks/stamp-docs.mjs).
git -C "$(dirname "$0")" config core.hooksPath dev/hooks 2>/dev/null || true

# ./build.sh check: the typecheck and the tests (which hold its rules, e.g. the
# clock-gate order). Opens no browser; the pre-push hook runs it.
# ./build.sh check --drives: rebuilds extension/dist/ and dist-chrome/ from the
# source, so the drive tests this code and not the last build, then runs the
# tests, the doctor (the built extension loads and its clock runs), and then
# every drive (~10 min).
#
# ./build.sh install: the plain build, then restart the Firefox you develop in
# so it is running this build. See scripts/install-local.mjs for the setup.
if [ "${1:-}" = "check" ]; then
    case "${2:-}" in
        "") npm run typecheck; npm test
            echo "The drives didn't run: ./build.sh check --drives runs them."
            exit ;;
        --drives) npm run build && npm test && npm run drive -- --doctor && npm run drive -- all; exit ;;
        *) echo "❌ Unknown option '$2'. Use ./build.sh check or ./build.sh check --drives."; exit 1 ;;
    esac
fi

# Machine-local settings (WEBTIME_FIREFOX), gitignored. See .env.local.example.
if [ -f .env.local ]; then
    set -a
    . ./.env.local
    set +a
fi

if [ "${1:-}" = "install" ] && [ "${WEBTIME_DEBUG:-1}" = "0" ]; then
    echo "❌ ./build.sh install is for dev builds, and WEBTIME_DEBUG=0 makes a release build."
    echo "   Fix: run ./build.sh install without WEBTIME_DEBUG=0."
    exit 1
fi

# extension/manifest.json is the single source of truth for the version;
# scripts/manifest-chrome.mjs derives the MV3 manifest from it, so both zips below
# carry the same number without it being written down twice.
VERSION=$(node -e "console.log(require('./extension/manifest.json').version)")

echo "🔷 Compiling TypeScript..."
npm run build

# Only a release build (WEBTIME_DEBUG=0, from release.sh) writes the store zips.
# A dev build used to write them too, under the release's version number with
# debug logging and source maps on, and overwrote the release zips beside it.
RELEASE=0
[ "${WEBTIME_DEBUG:-1}" = "0" ] && RELEASE=1

# Archive other versions' zips into old_versions/ so artifacts/ only ever holds
# this version's build. This version's zips stay to be overwritten: archived, a
# rebuild at the same version would leave a copy of itself in old_versions/.
# test/old-versions.test.mjs runs this block on scratch zips.
echo ""
echo "🗄  Archiving previous builds to old_versions/..."
mkdir -p artifacts/old_versions
shopt -s nullglob
[ "$RELEASE" = 1 ] && for zip in artifacts/*.zip; do
    case "$zip" in "artifacts/web_time-${VERSION}.zip"|"artifacts/web_time-chrome-${VERSION}.zip") continue ;; esac
    mv "$zip" artifacts/old_versions/
    echo "   moved $(basename "$zip")"
done
shopt -u nullglob

echo ""
echo "🧪 Running tests..."
echo ""
npm test

if [ $? -ne 0 ]; then
    echo ""
    echo "❌ Tests failed! Build aborted."
    exit 1
fi

if [ "$RELEASE" = 1 ]; then
    echo ""
    echo "📦 Packaging Firefox extension (MV2)..."
    npx web-ext build --source-dir extension --artifacts-dir artifacts --filename "web_time-${VERSION}.zip" --overwrite-dest

    # Chrome gets its own zip. The stores take different packages -- Chrome
    # rejects MV2 outright, and extension/manifest.json carries Firefox-only
    # keys -- so one artifact cannot serve both. Same version, from the same
    # source of truth, with -chrome in the name to tell them apart.
    echo ""
    echo "📦 Packaging Chrome extension (MV3)..."
    CHROME_ZIP="web_time-chrome-${VERSION}.zip"
    # -x excludes junk Finder leaves behind; the store rejects a zip whose
    # top level is a wrapper directory, so this zips from inside dist-chrome.
    (cd dist-chrome && zip -r -q "../artifacts/${CHROME_ZIP}" . -x '.DS_Store' -x '__MACOSX/*')
    echo "   Your extension is ready: artifacts/${CHROME_ZIP}"
else
    # Dev builds only: the Firefox zip under the next patch number, which the
    # Firefox you develop in installs by itself on its next start. A release
    # build leaves the last dev zip alone, so the dev browser never picks up a
    # release. See scripts/install-local.mjs.
    echo ""
    echo "📦 Packaging the local dev install..."
    npx web-ext build --source-dir extension --artifacts-dir artifacts/local --filename web_time.zip --overwrite-dest
    node scripts/install-local.mjs package
fi

# Both loadable directories are now refreshed in place. Chrome needs a reload
# from its extensions page. The dev Firefox takes the local zip on its next
# start; ./build.sh install restarts it now and waits for it to report this
# build.
if [ "$RELEASE" = 1 ]; then
    echo ""
    echo "✅ Store packages:"
    echo "   Firefox (MV2):  artifacts/web_time-${VERSION}.zip"
    echo "   Chrome  (MV3):  artifacts/web_time-chrome-${VERSION}.zip"
fi
echo ""
echo "✅ Loadable directories refreshed:"
echo "   Firefox (MV2):  $(pwd)/extension"
echo "   Chrome  (MV3):  $(pwd)/dist-chrome"
echo ""
echo "   Chrome: chrome://extensions → Developer mode → Load unpacked → dist-chrome"
echo "   To test a change there: hit reload ⟳ on the card. Open tabs get the"
echo "   new content script automatically, no page refresh."

if [ "${1:-}" = "install" ]; then
    echo ""
    node scripts/install-local.mjs install
elif [ "${WEBTIME_DEBUG:-1}" != "0" ]; then
    echo ""
    echo "   Dev Firefox: installs this build on its next start."
    echo "   ./build.sh install restarts it now."
fi
