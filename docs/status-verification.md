# Park status release checks

Use these checks for [browser-based park alerts](https://github.com/james2406/is-retiro-open/issues/50).
Record the commit, deployment URL, UTC time and results for each locale.
Repeat on the public origin after an authorized production release.

## Local checks

With Node 24 and Chromium available to Playwright (set `CHROMIUM_PATH` or
run `npx playwright install chromium`), run the following from the checkout.

```sh
npm ci
npm test
npm run test:startup
npm run test:recovery
```

The suites control the clocks and both feeds. They exercise Madrid record
validation, expiry during download, the full ten-second timeout, browser
traffic, visible and accessible status, recovery and schedule boundaries.
On macOS, also verify that the build works with outbound traffic blocked.

```sh
sandbox-exec -p '(version 1)(allow default)(deny network-outbound)' npm run build
test ! -e dist/status.json
node --test tests/startup.test.mjs tests/schedule.test.mjs
```

## HTTP routes

Use `npm run dev` or `npm run preview` after building for local pages.
Set `origin` to the server or deployment origin without a trailing slash.
Use an authorized session on protected previews. Keep cookies, credentials
and Playwright storage state outside the repository and logs.

```sh
for route in /status.json /api/status '/status.json?code=3' '/api/status?mock=unavailable'; do
  curl -q -sS -o /dev/null \
    -w "$route  %{http_code}  cache=%header{cache-control}  location=%header{location}  bytes=%{size_download}\\n" \
    "$origin$route"
done
curl -q -sS -o /dev/null -w '%{http_code} %header{location}\n' "$origin/en/?code=3&time=day"
```

- Request each retired URL independently with redirect following disabled.
  Expect **410 Gone**, `Cache-Control: no-store`, no `Location`, zero bytes
  and no Madrid request. A browser that remembers the old redirect can go
  straight to `/api/status`. Check the function logs for unexpected upstream
  activity. Local HTTP tests count upstream calls in development and preview.
- Expect a 308 from `/en/` to `/en` preserving the query. Verify `/` and
  `/en` return localized HTML with 200 and `Cache-Control: no-store`.
  Check the Spanish and English manifests, canonical links and alternates.

## Browser checks on the deployment

Use a fresh context for each locale. For a protected preview, set
`PLAYWRIGHT_STORAGE_STATE` to the path of an authorized storage state file.

```sh
node scripts/measure-status.mjs "$origin" --poll
```

The script records request start times in milliseconds since navigation,
the first visible heading, subsequent headings, accessibility snapshots
and the last successful check. It observes both tabs for another 72 seconds
after startup. Inspect the network panel for the response and request
headers. Neither the renderer nor the browser should call either retired
URL. The renderer must make no park alert requests.

1. During regular hours, check for **Comprobando estado…** or **Checking
   status…** in the HTML, first frame and polite announcement through
   hydration. Expect one direct request to `sigma.madrid.es` per visible,
   online tab, then one per minute through the final hour. Check that the
   request sends no cookies or referrer. Investigate hydration errors,
   redirects, overlapping checks or an earlier answer flashing on startup.
2. Compare the result with the El Retiro record in that tab's response.
   Check the restrictions, incident date and hours, original Spanish notes
   and reopening guidance. The last successful check uses Madrid time.
   Keep the answer and original time during a routine refresh. A fresh
   success should advance the time even for an unchanged alert.
3. On denial, disconnection, invalid data, timeout or unverifiable freshness,
   expect **Estado no disponible** or **Status unavailable**, hours and the
   official link. Check that a successful reading from earlier in this
   period appears only as **Estado anterior** or **Previous status** with
   its original time outside the live region. A failed first check has no
   history. Reconnect and verify recovery without reloading. Hidden tabs
   pause polling and check once on return if due or unavailable.
4. Check `/api/aemet-warnings` independently during regular hours on Vercel.
   A forecast cannot establish access. A weather outage leaves a verified
   park status intact.
5. Overnight, expect **Cerrado por horario** or **Closed outside regular
   hours**, hours and the official link. Both request lists should stay
   empty, including after focus and reconnection. Closing removes even a red
   alert and its guidance. At 06:00 Madrid time a visible, online tab must
   check before reporting access. Use controlled tests for transitions
   outside the observation window, including sleep across closing.
6. Disable JavaScript and reload. Check the hours and official link, plus
   the JavaScript explanation during regular hours or scheduled closure
   overnight. Inspect source for neutral localized search, Open Graph and
   Twitter descriptions, titles, images and alt text. No current answer or
   check time belongs in a preview. Fetch the exact social image URLs and
   verify the 1200×630 PNGs (`/og/es.png` and `/og/en.png`). Vercel previews
   use their own image origin. Canonicals always use production.

## Preview simulations

Use the [page simulations](../SDD.md#simulations) in development or preview.
Production ignores these parameters. With `?time=day&code=1` through code 7,
the browser should start with checking and then display the simulated
answer without contacting Madrid. Code 5 points to Spanish observations.
Codes 6 and 7 require completed inspections. Confirm that
`?time=day&mock=unavailable` shows an outage and `?time=night&code=5`
shows scheduled closure without park or weather traffic.

In development or a Vercel preview build, compare
`?time=day&mock=true&code=3&warningScenario=active` with code 7.
The advisory should accompany the yellow restrictions and disappear for
the closure. Social tags must stay neutral across all simulations.

## Recovery and rollback

Pause rollout on an incorrect answer, repeated failures or unexpected
traffic. Record the browser response status, freshness headers, timing
and observed UI without credentials. A visitor running an older version
may need to reload once to start direct checks.

If Madrid is unreachable, verify the unavailable state and official link.
Use a forward fix or a previously verified deployment that preserves direct
checks, scheduled closure, neutral previews and both retirement responses.
Keep stored readings and scheduled builds out of recovery. Obtain separate
authorization for production changes and repeat the HTTP and browser checks
after switching.
