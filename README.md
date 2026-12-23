# ContestPulse

**[Open the live dashboard](https://lively-recipe-35a1.ryan7307sutaria.workers.dev/)** · [Run locally](#run-locally) · [Deploy your own copy](HOSTING.md) · [Report an issue](https://github.com/ryan7307sutaria-creator/ContestPulse/issues)

ContestPulse is a read-only, F1-inspired dashboard for Codeforces. Submit a solution on Codeforces, move on to the next problem, and follow judging, friends and the official standings from one screen.

![ContestPulse showing the latest verdict, problem tracker, submission history and standings for Codeforces Round 1142](previews/round.png)

## Try it

1. Open [ContestPulse](https://lively-recipe-35a1.ryan7307sutaria.workers.dev/). If you see sample data, select **Track contest**.
2. Enter a Codeforces handle. Leave the contest field blank to find a running round, or paste a contest ID or URL.
3. Select **Find contest**. If several divisions are running, choose the one you entered.

For a quick check outside a live round, try public handle `toan149` and contest ID `2304`. Public tracking needs no password, API key or registration.

> **Deployment status** — The linked site currently opens in demo mode. This repository includes a newer setup screen and an optional saved friend list. Publishing the latest static build enables both changes.

[Desktop setup preview](previews/start.png) · [Mobile setup preview](previews/start-mobile.png)

## During a contest

| View | What you can do |
| --- | --- |
| Problem tracker | Select a problem to see its attempts. The newest verdict stays pinned even while you filter. |
| Submissions | Follow testing, pretests and system-test results. Open a verdict on Codeforces or check the browser tab title while coding. |
| Friends | Compare group positions, global ranks and scores. Friends without an official row are listed separately. |
| Overall | Jump to the leaders, browse around your own rank or search for a handle or team. Movement compares consecutive official snapshots. |
| Session header | Check the countdown, contest phase, score and when each feed was last checked. |

The narrow layout puts **Attempts**, **Friends** and **Overall** in tabs. Practice and virtual submissions are separated from official attempts when available. Official rank and points always come from the public standings.

### Update timing

The clock ticks every second. During coding, ContestPulse targets a submission check every five seconds and roughly every 2.75 seconds while judging. Both standings panels share a scoreboard checked roughly once a minute, subject to upstream caching.

[Codeforces API limits](https://codeforces.com/apiHelp), cached standings and browser background throttling can delay results. A check timestamp tells you when the app last heard from Codeforces. Ranks may trail verdicts by several minutes. Pretests can change after system testing, and a frozen board cannot show unpublished changes.

## Connect friends

1. Track **your own** handle, then open **Friends**.
2. Create a dedicated key in [Codeforces API settings](https://codeforces.com/settings/api). Enter the key and secret only in a deployment you trust. Never enter your Codeforces password.
3. In the latest build, select **Remember my friends on this browser** if you want to reuse the list on this device. Choose **Connect friends**.

The [friends API](https://codeforces.com/apiHelp/methods#user.friends) returns the key owner's friends. The web edition signs requests in the browser and sends the API key, timestamp and signature directly to Codeforces. The secret stays in memory for the tab's signed session. The website operator controls the JavaScript, so use your own local build if you prefer.

- **Remember friends** stores the selected handle, friend handles and import time. Anyone using the same browser profile can see them. Keep it off on shared devices.
- **Refresh friend list** updates membership after you add or remove friends. After reloading the web edition, you need the key again for a new import. Saved handles continue to receive ranking updates without reauthorization.
- **Disconnect** removes the saved list. **Change contest → Forget this device** also clears the remembered round. To invalidate a key, revoke it on Codeforces.

## Run locally

Use [Node.js 24](https://nodejs.org/) and a modern browser. No runtime packages are required.

```sh
git clone https://github.com/ryan7307sutaria-creator/ContestPulse.git
cd ContestPulse
node build.mjs
node preview.mjs
```

Open [the static build](http://127.0.0.1:4318/). Rebuild after changing source files. Stop the preview with Ctrl+C.

### Windows desktop edition

Double-click **Start Dashboard.cmd** or run `node server.mjs` and open [the desktop dashboard](http://127.0.0.1:4317/). Keep the terminal open while tracking.

The desktop edition uses a loopback-only Node service and server-sent events. It can optionally remember credentials with Windows user-scoped encryption under `%LOCALAPPDATA%\ContestPulse\sessions`. This is separate from saving friend handles. Disconnect before clearing browser cookies to remove the linked credential file. Keep this service private.

## Deploy

Run `node build.mjs --zip` to generate `ContestPulse-public.zip`, or publish the contents of `dist/` on a dedicated HTTPS origin. Only the generated static site belongs on the public host. See [HOSTING.md](HOSTING.md) for Cloudflare, security headers, checks and rollback.

## Development

| Files | Responsibility |
| --- | --- |
| `index.html`, `style.css`, `app.js`, `model.js` | Interface, saved preferences and standings logic |
| `api-core.mjs`, `streams.mjs` | Shared API scheduling, snapshots and retries |
| `public-site/transport.js` | Direct browser API requests, tab coordination and friend signing |
| `server.mjs`, `transport.js`, `private.mjs`, `codeforces.mjs` | Desktop service, local sessions and Windows encryption |
| `build.mjs`, `preview.mjs` | Static packaging and local preview |

Run the core tests with `node --test dashboard.test.mjs`. The browser tests also require Google Chrome and Playwright.

```sh
npm install --no-save --package-lock=false playwright
node build.mjs --zip
node --test hosted.test.cjs
node check.cjs
```

To check a real archived round, run `node check.cjs --hosted --live`. This test depends on the public API and the historical data for contest 2304. Automated friend tests use simulated credentials. They do not verify private access with a real account or measure latency during a live round.

When filing an issue, include the browser, contest ID and reproduction steps. Remove credentials, signed URLs and private friend data from screenshots and logs.

ContestPulse is an independent project and is unaffiliated with Codeforces or Formula 1.
