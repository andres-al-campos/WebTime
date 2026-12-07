#!/bin/bash
# source-zip.sh REF FIREFOX_ZIP OUT - the source package AMO asks for with a
# bundled add-on: only what the build reads, then proof that it rebuilds
# FIREFOX_ZIP byte for byte. Screenshots, docs, tests and dev tooling stay out.
#
#   scripts/source-zip.sh v3.1.33 artifacts/web_time-3.1.33.zip artifacts/web_time-3.1.33-source.zip
set -euo pipefail
cd "$(dirname "$0")/.."

REF=$1 FF_ZIP=$2 OUT=$3

# What `npm ci && WEBTIME_DEBUG=0 npm run build` reads. The rebuild below
# fails if this list misses something, so it can't silently fall short.
SOURCES=(src extension scripts/build.mjs scripts/manifest-chrome.mjs
         package.json package-lock.json tsconfig.json LICENSE)

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

git archive --format=tar "$REF" -- "${SOURCES[@]}" | tar -x -C "$WORK"
cat > "$WORK/BUILD.md" <<EOF
# Building WebTime from source

Needs Node 22 and npm 10, on macOS or Linux.

    npm ci
    WEBTIME_DEBUG=0 npm run build

This typechecks src/ and bundles it with esbuild into extension/dist/.
extension/ is then the Firefox add-on, file for file the same as the uploaded
package. popup/chart.min.js is Chart.js 4.4.9, unmodified.
EOF

rm -f "$OUT"
(cd "$WORK" && zip -r -q -X - .) > "$OUT"

# Rebuild from exactly what was zipped, in a fresh folder.
BUILD="$WORK/.rebuild"
mkdir "$BUILD"
unzip -q "$OUT" -d "$BUILD"
if ! (cd "$BUILD" && npm ci --silent >/dev/null 2>&1 && WEBTIME_DEBUG=0 npm run build >/dev/null 2>&1); then
  echo "❌ The source zip doesn't build: npm ci or npm run build failed in a fresh copy." >&2
  echo "   Fix: add what the build reads to SOURCES in scripts/source-zip.sh, then run it again." >&2
  rm -f "$OUT"; exit 1
fi

MISMATCH=0
while read -r f; do
  case "$f" in */) continue ;; esac
  if ! cmp -s <(unzip -p "$FF_ZIP" "$f") "$BUILD/extension/$f"; then
    echo "   differs: $f" >&2; MISMATCH=1
  fi
done < <(unzip -Z1 "$FF_ZIP")
if [ "$MISMATCH" = 1 ]; then
  echo "❌ The source zip rebuilds a different add-on than $FF_ZIP." >&2
  echo "   Fix: build $FF_ZIP from $REF with WEBTIME_DEBUG=0 (release.sh does), or add the missing input to SOURCES." >&2
  rm -f "$OUT"; exit 1
fi

echo "   Source package: $OUT ($(du -h "$OUT" | cut -f1 | tr -d ' '), rebuilds $FF_ZIP exactly)"
