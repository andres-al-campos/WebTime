# Your data

Updated 2026-12-26 14:04, at 3.1.74.

All data stays in the browser. You can see how much is stored and export it.

## Sub-features

- Settings → "Your data": size and number of days, e.g. `48 KB · 120 days`.
- Export: downloads `webtime-backup-YYYY-MM-DD.json` with tracked time and
  session history, labelled with app name, export time and format versions.
- Storage banner at the top of the dropdown at 90% of a 10 MB budget, with its
  own Export button.
- If the stored data was written by a newer WebTime, the dropdown says so,
  disables export and shows no charts, rather than treating the data as empty.

## How to get to it

Dropdown → gear → "Your data". The banner appears on its own near the limit.

## Driving it

`npm run drive -- dropdown-storage` also covers its edge cases.

Preconditions: `./build.sh`; some history.

1. Open settings, click Export.
2. Expected: a download named `webtime-backup-<date>.json` whose
   `app` is `WebTime`.

`npm run drive -- export` (~5s): seeds two days and two sessions, checks the
"Your data" summary, clicks Export and reads the downloaded file. The near-full
banner has no scenario; it was checked with seeded history on 2026-10-07.

Last driven: 2026-10-07, Chrome. `175 B · 2 days`; the file had both days and
yesterday's two sessions.

## Gotchas

- Nothing prunes tracked time. At Chrome's 10 MB limit saves fail; old days
  are never dropped. The banner used to promise they would be overwritten.
