# WebTime

![Starting a WebTime session on a site, a nudge, the usage dropdown, and the session ending at the pause screen](docs/demo.webp)

A browser extension that turns browsing into sessions you start on purpose. When a session ends, the site rests for a cooldown; end one early and the unused time rolls over. The tools are strict enough to actually lower usage and lenient enough that you keep the extension installed.

[![Release](https://img.shields.io/github/v/release/andres-al-campos/WebTime?color=007ec6)](https://github.com/andres-al-campos/WebTime/releases/latest)
[![Chrome](https://img.shields.io/badge/Chrome-555555?logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0OCA0OCI%2BPHBhdGggZmlsbD0iI0VBNDMzNSIgZD0iTTI0IDJhMjIgMjIgMCAwIDEgMTkuMDUgMTFIMjRhMTEgMTEgMCAwIDAtMTAuMiA2LjlMNS42IDEyQTIyIDIyIDAgMCAxIDI0IDJ6Ii8%2BPHBhdGggZmlsbD0iIzM0QTg1MyIgZD0iTTQuOTUgMTMgMTQuNDcgMjkuNUExMSAxMSAwIDAgMCAyNiAzNC44TDIxIDQ1LjhBMjIgMjIgMCAwIDEgNC45NSAxM3oiLz48cGF0aCBmaWxsPSIjRkJCQzA0IiBkPSJNNDMuMDUgMTNBMjIgMjIgMCAwIDEgMjEuNSA0NS45TDMzLjUgMjkuNUExMSAxMSAwIDAgMCAzMCAxM3oiLz48Y2lyY2xlIGN4PSIyNCIgY3k9IjI0IiByPSIxMC41IiBmaWxsPSIjZmZmIi8%2BPGNpcmNsZSBjeD0iMjQiIGN5PSIyNCIgcj0iOC40IiBmaWxsPSIjNDI4NUY0Ii8%2BPC9zdmc%2B)](https://chromewebstore.google.com/detail/web-time/jhjogglmncdgcneifchfiopinepbmbce)
[![Firefox](https://img.shields.io/badge/Firefox-555555?logo=firefoxbrowser&logoColor=FF7139)](https://addons.mozilla.org/en-US/firefox/addon/web-time/)
[![License](https://img.shields.io/github/license/andres-al-campos/WebTime?color=2a8f3a)](LICENSE)

## Why WebTime

[LeechBlock](https://www.proginosko.com/leechblock/) blocks sites by the clock or after an allowance of minutes, can make you wait before a site opens, and can add the last period's unused time to the next. WebTime does three things differently:

- **You start each session.** Opening a site isn't enough. You see how many sessions you have left and decide whether to use one.
- **Unused time waits for you.** Stop early or skip a day, and the time goes to a bank that doesn't expire, up to a size you set. In LeechBlock, it lasts for the next period only.
- **It doesn't scold.** Nudges are brief, nothing turns red, and stopping early earns a shorter wait.

## Features

### Time tracking

- **Time per site, per day.** Counted in the background on every page, with nothing to turn on. `www.` is ignored, and other subdomains count as separate sites.
- **Only counts when you're there.** The clock runs while the browser is in front, the tab is active, and you've moved, scrolled or typed recently (you set how recently), or sound is playing. A locked screen stops it.
- **On-page timer.** A small timer in the top-right corner shows today's total on the site, or the time left in a session. Click it during a session to see today's total.

### Charts

- **This site and all sites.** Daily bars with a 7-day moving average, scrolling back through your whole history.
- **Any day in detail.** Hover or click a bar for that day's total, how it compares with your average, and time per site.
- **Past sessions.** Click a past day to see how each session on a site went, and whether you finished it or stopped early.
- **7-day average popup.** Once a day on a site with session rules, a dropdown appears when you reach 80% of your 7-day average there. It needs all 7 days before to have time on that site.

### Sessions

- **Session rules.** Set per site: session length, sessions a day, the base cooldown, and how many sessions the bank holds.
- **The pause screen.** With no session running, the page is blurred and media is paused until you start one. Starting runs a countdown you can cancel, as long as you set it, and asks "Are you sure?", or a question you write.
- **Cooldowns.** After a session there's a wait before the next. The wait is the base cooldown times the square root of the session's number, so it grows through the day. Stopping at a tenth of a session waits a tenth as long.
- **The bank.** Sessions and minutes you don't use are saved. The bank is spent only after the day's sessions are used up, and banked sessions don't expire. Past its size, minutes from ending early go back to the day's sessions, and what the day leaves past it is lost. A last piece smaller than a session starts as a shorter one.
- **End a session early.** With Ctrl+E (or a shortcut you pick) or from the dropdown. The unused time fills the bank and the cooldown is shorter.
- **Nudges.** The timer swells to 7 times its size and the page blurs for half a second. They come at golden-ratio points of the session (38%, 62%, 76%), so they get closer together near the end. You set how many, or none.
- **Wind-down.** In the last 60 seconds, a bar across the top drains and the page dims up to 30%, so the end isn't sudden.

### Settings and data

- **Day reset.** Pick the time your day starts over, so late nights count toward the day before.
- **Everything stays in your browser.** Settings shows how much is stored, exports all of it as JSON, and warns when storage is 90% full.

## Compatibility

Chrome and Firefox, from one source. The automated drives run in Chrome only, and Firefox is used by hand.

## Getting Started

### Option 1: from the store

Install it from [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/web-time/) or the [Chrome Web Store](https://chromewebstore.google.com/detail/web-time/jhjogglmncdgcneifchfiopinepbmbce), then browse. To limit a site, click the toolbar icon there and turn on **Session rules**.

### Option 2: build from source

Needs [Node](https://nodejs.org). Every other tool comes with `npm install`.

```bash
git clone https://github.com/andres-al-campos/WebTime.git
cd WebTime
npm install
./build.sh
```

`./build.sh` checks types, runs the tests and fills both folders below.

- **Chrome:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `dist-chrome/`. After a rebuild, click reload on its card.
- **Firefox:** open `about:debugging` → **This Firefox** → **Load Temporary Add-on** and pick `extension/manifest.json`. Firefox removes it when it quits.

## Project Structure

```
WebTime/
├── src/
│   ├── background.ts  # counting time, sessions, storage
│   ├── content.ts     # the timer, pause screen and nudges on the page
│   ├── popup/         # the dropdown and its charts
│   └── shared/        # the rules, with no browser code
├── extension/         # manifest, images and dropdown page
├── scripts/           # build, and drives that run it in Chrome
├── test/              # tests of the rules
├── dev/features/      # what each feature does
└── build.sh           # check and package both browsers
```

## License

[AGPL-3.0](LICENSE). [Privacy policy](PRIVACY.md). The architecture, tests and releasing are in [development](docs/development.md).
