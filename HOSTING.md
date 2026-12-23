# Publish ContestPulse

Run `node build.mjs --zip` to create `ContestPulse-public.zip`. The archive is a standalone static website. It contains only the browser modules, artwork, styles, HTML and security headers. It has no Node server, database, deployment tokens or master Codeforces key. Visitors need a modern browser with JavaScript and access to Codeforces.

## Update an existing deployment

Upload the new ZIP or its extracted contents to the existing static project using the same hosting workflow as the first release. Keep the existing hostname to preserve browser preferences. The archive contains index.html at its root. Keep the last working release available for rollback. After publishing, test the setup screen in a private browser window and confirm the opt-in friend list survives reload in a separate trusted profile.

## Publish with Cloudflare Pages

1. Sign in to [Cloudflare Pages](https://dash.cloudflare.com/) and follow [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/). Create a Pages project using drag and drop.
2. Pick a project name, upload **ContestPulse-public.zip** and deploy. The ZIP has `index.html` at the root. You can also upload the **dist** folder. Do not upload the project folder, the Windows launcher, or local credentials.
3. Use the HTTPS address Cloudflare gives you. On the **Track a contest** screen, try handle `toan149` and contest `2304`, and check for 11 submissions. Then check the round picker with the contest field empty.
4. Verify the response headers on the published URL. Pages reads the [included _headers file](https://developers.cloudflare.com/pages/configuration/headers/). Check that no hosting plugins inject scripts or log form values. Test the friends flow only on your own trusted deployment, with a dedicated revocable key.

This is a direct-upload workflow. Keep a copy of the last working ZIP. To update the site, build and test a new ZIP and upload it to the same Pages project. To roll back, upload the known-good copy. For Git-based deployment, select this repository, set the build command to `node build.mjs` and the publish directory to `dist`.

## Build and preview

Use Node 24 in this folder. There are no runtime packages to install.

| Task | Command |
| --- | --- |
| Build a static site | `node build.mjs` |
| Create a release ZIP on Windows | `node build.mjs --zip` |
| Preview the generated output | `node preview.mjs` |
| Test core data and local behavior | `node --test dashboard.test.mjs` |
| Test the ZIP and multiple browser sessions | `node --test hosted.test.cjs` |
| Check live public API reads against an archived round | `node check.cjs --hosted --live` |

The last two commands require Playwright and Chrome in the development environment. The ZIP command uses the system tar utility on Windows or the zip utility on other systems. Preview at [127.0.0.1 on port 4318](http://127.0.0.1:4318/). Opening index.html directly from disk will not work. The Windows service on port 4317 is a separate product mode and must stay private.

Other static hosts can serve **dist**. Set the build command to `node build.mjs` and the output directory to `dist`. Select a dedicated HTTPS origin. Hosts that ignore `_headers` need the equivalent response headers configured separately. Serve JavaScript with a JavaScript MIME type. Keep the HTTPS URL stable, revalidate assets after releases, and do not add external analytics or third-party scripts.

## Privacy and capacity

- Public handles and contest IDs are sent from each visitor's browser directly to Codeforces. The static host serves files and may retain normal hosting access logs. Public handle and contest preferences stay in browser storage only when the visitor opts in.
- Connecting friends is optional. The visitor supplies their own dedicated API key and secret. The page signs the friend-list request in memory using Web Crypto. The key, time and signature go directly to Codeforces. The raw secret is never sent by this build. Do not collect credentials in support requests or ask anyone to share signed URLs.
- The page operator controls the JavaScript that handles credentials. Only use friend access on a trusted deployment. The site does not store the secret in local or session storage. Reloading, leaving, changing handles or disconnecting clears the connection. A browser password manager or extension has its own behavior.
- Same-origin tabs tracking the same contest and handle share public updates in browsers supporting Web Locks and BroadcastChannel. Separate visitors have independent schedules. The signed connection remains private to its tab. If the visitor opts in, the same browser profile on this origin can reuse friend handles and the import timestamp without another signed request. Do not use that option on shared devices.
- [Codeforces' API limits](https://codeforces.com/apiHelp) still apply. Users sharing a network can experience delays. Browser background throttling, cached standings, hidden data and upstream CORS policy can also affect freshness. A temporary outage retains the last successful snapshot and backs off subsequent requests. Avoid increasing polling speed to work around these limits.
- Each visitor downloads the full official scoreboard from Codeforces. A large board can use several megabytes of decoded memory. Monitor performance on low-memory devices and network response sizes before promoting the site widely. This is a static delivery design, not a measured concurrent-user guarantee.

## Verification record

- The ZIP check matched all ten files byte-for-byte with the static preview. No desktop services or test files were included.
- A Chrome check against the real public API loaded 11 submissions, 10 problem slots and 8,350 ranking rows from round 2304 without a Node data service.
- A browser restart test covered opt-in list storage, switching contests, refreshing membership, failed imports, disconnecting and blocked storage. An isolated test with two visitors and a duplicate tab verified independent handles, sharing and takeover of public polling, rate-limit recovery, the signature on a dummy friend request, tab isolation and disconnect. Only static asset requests reached the preview host.
- Signed access with a real private key, live-round latency and large-scale concurrency remain unverified. No real credentials were used.

## Source layout

Edit the shared interface in `app.js`, `index.html`, `style.css` and `model.js`. The two editions share `api-core.mjs` and `streams.mjs`. The web build uses `public-site/transport.js` instead of the local transport. Edit sources and rebuild rather than editing generated files. The build refuses unexpected files in dist so they cannot slip into a release.
