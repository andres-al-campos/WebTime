// What the dropdown does when you click about in it: past days, settings that
// have a word or a floor at zero, and stores it can't or nearly can't hold.

import { fail, localDate, openPopup, pass, startRun } from './lib.mjs';
import { readFile } from 'node:fs/promises';

const rules = { global: {}, domains: { localhost: { sessionLimitEnabled: true, sessionLimit: 10, cooldownMinutes: 1 } } };

/** Run `steps` on a popup over `storage`. Each `check` prints and counts. */
async function inPopup(opts, storage, done, steps) {
  const run = await startRun({ ...opts, storage });
  let good = true;
  const check = (ok, what, seen, fix) => {
    console.log(`  ${what}: ${seen}`);
    if (!ok) good = fail(`${what}: ${seen}.`, fix);
  };
  try {
    const popup = await openPopup(run);
    await steps(popup, check, run);
    if (popup.errors.length) check(false, 'errors in the dropdown', popup.errors.join(' | '), 'open it with --headed and read its console.');
    return good && pass(done);
  } finally {
    await run.close();
  }
}

const text = (popup, sel) => popup.locator(sel).innerText({ timeout: 2000 }).then((t) => t.trim().replace(/\s+/g, ' '), () => '');

export function dropdownDays(opts) {
  const storage = {
    webTimeSettings: rules,
    trackedTime: {
      lastDate: localDate(0), version: 1,
      timeHistory: Object.fromEntries([3, 2, 1, 0].map((d) => [localDate(d), { localhost: 400 }])),
    },
    webTimeSessionHistory: { version: 1, history: { [localDate(1)]: { localhost: [[300, 300, 0, 'completed']] } } },
  };
  return inPopup(opts, storage, 'past days show their sessions, today the live card, and a bar stays picked', async (popup, check) => {
    const fix = 'check selectDetailDay and renderDetailView (popup/ui-manager.ts) and the chart onClick (chart-builder.ts).';
    const chart = () => popup.evaluate(() => {
      const c = Chart.getChart(document.querySelector('#detail-page canvas'));
      const data = c.data.datasets[0];
      const colors = [data.backgroundColor].flat();
      return {
        mark: c.$drive,
        picked: colors.filter((x) => colors.indexOf(x) === colors.lastIndexOf(x)).length,
        points: c.getDatasetMeta(0).data.map((bar) => ({ x: bar.x, y: (bar.y + bar.base) / 2 })),
      };
    });
    await popup.evaluate(() => { Chart.getChart(document.querySelector('#detail-page canvas')).$drive = 'first'; });
    const box = await popup.locator('#detail-page canvas').boundingBox();
    const { points } = await chart();
    const pick = async (daysAgo) => {
      const at = points.at(-1 - daysAgo);
      await popup.mouse.click(box.x + at.x, box.y + at.y);
      await popup.waitForTimeout(250);
      const now = await chart();
      return {
        label: await text(popup, '#topbar-date-label'),
        past: await text(popup, '#past-day-cards'),
        live: await text(popup, '#session-card'),
        ...now,
      };
    };
    const start = await chart();
    check(start.picked === 1, 'bars picked on opening', String(start.picked), fix);

    let day = await pick(1);
    check(/Session 1/i.test(day.past) && !day.live, 'yesterday', `"${day.past}", live card "${day.live}"`, fix);
    day = await pick(2);
    check(/No sessions recorded/.test(day.past), 'a day with none', `"${day.past}"`, 'renderPastDayCards (popup/past-day-cards.ts) should return the empty state.');
    day = await pick(0);
    check(/Today/.test(day.label) && !day.past && !!day.live, 'today', `"${day.label}", past cards "${day.past}"`, fix);
    await pick(1);
    day = await pick(1);
    check(/Today/.test(day.label) && day.picked === 1, 'the same bar again', `"${day.label}", ${day.picked} picked`, fix);
    check(day.mark === 'first', 'the chart after all that', day.mark === 'first' ? 'kept' : 'rebuilt',
      'a bar click must not rebuild the chart, which replays its grow-in.');
  });
}

export function dropdownSettings(opts) {
  const storage = { webTimeSettings: { global: { endSessionShortcut: 'Alt+X' }, domains: rules.domains } };
  return inPopup(opts, storage, 'zero reads as a word, inactivity has a floor, and the shortcut keeps what you set', async (popup, check, run) => {
    const stored = async () => (await run.storage('webTimeSettings'));
    const type = async (field, value) => {
      await field.click();
      await popup.keyboard.press('ControlOrMeta+a');
      await popup.keyboard.type(value);
      await popup.keyboard.press('Enter');
      await popup.waitForTimeout(300);
    };
    const cooldown = popup.getByRole('spinbutton', { name: /Base cooldown/ });
    const box = () => cooldown.evaluate((v) => v.closest('.sc-stepper-val').innerText.trim());
    await type(cooldown, '0');
    check(await box() === 'None', 'cooldown at zero reads', `"${await box()}"`, "pass zeroLabel: 'None' and hide the unit (popup/session-card.ts).");
    await type(cooldown, '30');
    await type(cooldown, 'none');
    let now = (await stored()).domains.localhost.cooldownMinutes;
    check(now === 0 && await box() === 'None', 'typing "none" stores', String(now), 'commitTyped must accept the zero label (popup/session-card.ts).');

    const openSheet = async () => { await popup.click('#settings-toggle-btn'); await popup.waitForTimeout(400); };
    await openSheet();
    await type(popup.getByRole('spinbutton', { name: /Inactivity/ }), '0');
    now = (await stored()).global.inactivityTimeoutS;
    check(now === 5, 'typing 0 for inactivity stores', String(now), 'the floor is 5: at 0 no time ever counts (popup/ui-manager.ts).');

    const shortcut = popup.locator('#end-session-shortcut');
    const another = () => type(popup.getByRole('spinbutton', { name: /Start countdown/ }), String(4 + Math.floor(Math.random() * 20)));
    await shortcut.click();
    await popup.locator('#start-question').click();
    check(await shortcut.inputValue() === 'Alt+X', 'capture left with no key shows', await shortcut.inputValue(),
      'setupShortcutCapture must restore the value from before (popup/ui-manager.ts).');
    await shortcut.click();
    // A save while the field still shows its prompt.
    await popup.locator('#start-question').evaluate((q) => { q.value = 'Sure?'; q.dispatchEvent(new Event('input')); });
    await popup.waitForTimeout(300);
    now = (await stored()).global.endSessionShortcut;
    check(now === 'Alt+X', 'a save mid-capture stores', JSON.stringify(now), 'writeSettings must keep the stored shortcut while the field shows its prompt.');
    await popup.locator('#start-question').click();
    await popup.click('#end-session-shortcut-clear');
    await popup.waitForTimeout(300);
    now = (await stored()).global.endSessionShortcut;
    check(now === null, 'cleared, it stores', JSON.stringify(now), 'writeSettings decides by dataset.disabled.');
    await popup.reload();
    await popup.waitForTimeout(500);
    await openSheet();
    await another();
    now = (await stored()).global.endSessionShortcut;
    check(now === null, 'reopened and saved, it stores', JSON.stringify(now), 'loadSettings must set dataset.disabled from the stored value.');
  });
}

export async function dropdownStorage(opts) {
  const newer = { lastDate: localDate(0), version: 99, timeHistory: { [localDate(0)]: { localhost: 5 } } };
  const sessions = { version: 1, history: {} };
  const unreadable = await inPopup(opts, { trackedTime: newer, webTimeSessionHistory: sessions },
    'a store from a newer version is said so, not shown empty or exported', async (popup, check, run) => {
      const fix = 'read both stores through readTrackedTime and readStored, and keep export off (popup/popup-init.ts, storage-panel.ts).';
      const panel = await text(popup, '#detail-page .left-panel');
      check(/newer version/.test(panel), 'the site view says', `"${panel}"`, fix);
      await popup.click('#settings-toggle-btn');
      await popup.waitForTimeout(400);
      const off = await popup.locator('#export-data-btn').isDisabled();
      check(off, 'Export', off ? 'disabled' : 'enabled', fix);
      const kept = await run.storage('trackedTime');
      check(kept?.version === 99, 'the stored version afterwards', String(kept?.version), 'nothing may write over a newer store.');
    });

  const big = { lastDate: localDate(0), version: 1, timeHistory: { [localDate(1)]: { ['x'.repeat(9_600_000)]: 1 }, [localDate(0)]: { localhost: 5 } } };
  const full = await inPopup(opts, { trackedTime: big }, 'near the quota the banner shows on both views and exports', async (popup, check) => {
    const fix = 'check StoragePanel (popup/storage-panel.ts) and the banner in popup.html, outside .pages-container.';
    const banner = popup.locator('#storage-banner');
    for (const view of ['site view', 'all sites']) {
      const shown = await banner.isVisible();
      const says = shown ? await text(popup, '#storage-banner') : '';
      check(shown && /9\d%/.test(says) && /settings/i.test(says), `banner on the ${view}`, `"${says}"`, fix);
      if (view === 'site view') { await popup.click('#nav-toggle-btn'); await popup.waitForTimeout(500); }
    }
    const [download] = await Promise.all([
      popup.waitForEvent('download', { timeout: 5000 }).catch(() => null),
      popup.click('#storage-banner-export'),
    ]);
    const size = download ? (await readFile(await download.path())).length : 0;
    check(size > 9_000_000, "the banner's Export downloads", `${size} bytes`, fix);
  });
  return unreadable && full;
}
