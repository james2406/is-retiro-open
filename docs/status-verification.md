# Park status release check · #46

**Evidence from 20 December 2026.** The [integrated preview](https://is-retiro-open-rdzvf7zup-james-morans-projects-37b3b193.vercel.app)
at `c09180b` passed the deployed checks below. Production was read only.
The main trade-off is slower first responses from request-time rendering.

## After review (UTC, cdg1)

The [revised preview](https://is-retiro-open-9eia1mz3y-james-morans-projects-37b3b193.vercel.app)
at `dbbe40e` passed on 20 December 2026. All 86 automated tests passed
(69 unit and HTTP, 13 startup, 4 recovery), including interrupted requests
on reconnect, expired responses and secondary text contrast. The build also
passed with outbound networking disabled.

- Madrid and GET agreed on orange code 4, restricted access, 12:00–18:00.
  At 11:00:44 the original `c09180b` deployment below also served code 4
  from both pages and the API, replacing code 3 without a rebuild.
- GET, HEAD and OPTIONS returned 200. The 308 redirect, both HTML responses
  and GET shared the 11:00:10.610 check (905 ms MISS). A HIT at age 57
  retained that time. The next MISS at 11:01:14.208 took 605 ms. Vercel
  logged both browser polls as static HITs at 11:01:24 and 11:01:27.
  Each tab showed the refreshed timestamp after a single poll, without a
  startup poll, hydration warning or direct Madrid request.
- Raw HTML, disabled JavaScript, the first heading and accessibility tree
  all showed the same restrictions in both languages. Both guidance fixtures,
  outage history, reconnect and advisory checks passed. The AEMET proxy
  returned 200 JSON from cdg1. With the browser clock controlled against the
  deployed pages, both languages crossed winter closing, summer opening and
  midnight closing correctly.
- The exact Open Graph and Twitter image URLs used the protected preview
  origin and matched all 16 decoded 1200×630 PNGs. Canonicals still used the
  public domain. The production URLs require a post-release check.

## Initial preview evidence (UTC, cdg1)

- At 10:42:21.687 Madrid reported Jardines del Buen Retiro, code 3, 20/12/2026,
  `De 10:00H a 12:00H`, null observations and guidance. GET returned 200 JSON,
  `open`, code 3, matching date, hours and observations, no guidance field.
  OPTIONS returned 200, origin `*`, methods `GET, OPTIONS`, header `Content-Type`.
  `/status.json` returned 308 to `/api/status`. Following it gave the same 200
  reading as both fresh HTML responses at 10:46:21.
- The first API MISS took 800 ms and set `updated_at` to 10:42:22.274.
  HITs at ages 0, 1 and 57 kept that timestamp. At +63 s a MISS took 518 ms,
  set 10:43:25.750 and was immediately reused. Browser policy was
  `public, max-age=0, must-revalidate`. Between live hits, two
  `?mock=unavailable` requests (502), `?code=0` (400) and `?code=7` (200,
  closed code 6) were all MISS, `no-store`. These failures used separate fixture
  keys. Live code and time stayed intact. We never forced the live key to fail.
- In the isolated 10:44:29–10:45:43 runtime log window, both HTML requests
  were 200 serverless MISS, `no-store`. Four GETs to `/api/status` triggered
  **two status function executions**. No fixture traffic in this window.

| Caller | UTC request | Vercel source/cache | Check shown in page |
|---|---|---|---|
| Spanish page | 10:44:33.556 | serverless MISS | 10:44:33.748 |
| English page | 10:44:36.307 | static HIT | 10:44:33.748 |
| Spanish poll (+60.44 s) | 10:45:33.936 | serverless MISS | 10:45:34.320 |
| English poll (+60.34 s) | 10:45:36.561 | static HIT | 10:45:34.320 |

Both locales showed yellow `ABIERTO*` / `OPEN*`, restrictions, incident details
and 06:00–22:00 in raw and JS-disabled HTML. The first frame, polite status
accessibility tree and hydrated page agreed. No other headline, hydration error,
initial poll, legacy request or browser call to Madrid. The tabs fetched weather
after startup and displayed the new check without a build. The live code stayed
3. The controlled startup test demonstrated a 3→6 change on the same build.

Both languages passed preview day, night, closure, unavailable and offline
checks. The last successful check stayed with labeled history outside the live
region. Reconnecting restored the answer. Active AEMET advice left code 3
primary and disappeared for code 7, which required inspections. Search titles,
evergreen descriptions, canonicals, alternates, manifests, winter JSON-LD hours,
snippet and ad protections passed. OG and Twitter text, check time, alt and
image agreed, with no invented outage time. All 16 localized preview PNG paths
returned 200 and decoded at 1200×630 with the expected colors. At `c09180b`
the tags pointed to production, so these checks used the paths on preview.
The revised preview above fixed the image origin.

## Controlled checks

Local tests supplied guidance 2 with and without observations and crossed
opening, closing and seasonal boundaries with controlled clocks. The deployed
day and night fixtures selected fixed hours. The live Madrid reading supplied
neither reopening instruction and we did not observe a live schedule crossing.
The HTTP test runs success → failure → success on the same plain `/api/status`
URL with a controlled Madrid response. It verifies the cache headers and check
timestamps at the function boundary. CDN behavior during a live outage remains
unverified.

## Timing

Same workstation via Paris (cdg1), unthrottled Chromium, fresh contexts,
two runs of three visits per locale and site. Medians in ms. First frame means
the first animation frame with the status heading, a visibility estimate.
FCP is the browser's first contentful paint. Production's first answer was
**wrong in all 12 visits** (closed, then corrected to yellow).

| HTML / status cache | Locale | n | TTFB | First frame | FCP |
|---|---|---:|---:|---:|---:|
| Production HIT / static snapshot | es | 6 | 158 | 273 | 310 |
| Production HIT / static snapshot | en | 6 | 115 | 185 | 227 |
| Initial preview MISS / HIT | es | 6 | 177 | 251 | 283 |
| Initial preview MISS / HIT | en | 6 | 208 | 293 | 334 |
| Initial preview MISS / MISS (isolated run above) | es | 1 | 334 | 381 | 429 |
| Revised preview MISS / HIT | es | 6 | 214 | 316 | 366 |
| Revised preview MISS / HIT | en | 6 | 216 | 300 | 347 |

Production API failed 3/3 (500 MISS, 831/368/302 ms), so no warm baseline.
Preview API warm HITs took 128/37/62 ms in the matching three rounds.
First preview navigations reached 758 ms TTFB even on API hits. In the
10:43:30–40 round, all nine status requests (six renders, three probes) hit
cache. First page functions took ~515/596 ms before requesting status, then
21–91 ms, consistent with function startup. Earlier `8a59d07` rendered in
iad1 and got a different check from a cdg1 API probe. Co-locating in cdg1 restored
reuse here. Other regions can still miss independently.

On the revised preview the median first correct heading took 43 ms longer
in Spanish and 115 ms longer in English than the incorrect production heading.
The first Spanish navigation during the separate polling check took 1,042 ms
to first byte. In the second timing round, the stylesheet finished 31–171 ms
after its request and the first heading followed within 2 ms. Both function
startup and asset delivery can affect the result. These small protected
preview samples include startup and network variability, including a 3.2 s
production TTFB outlier. Recheck public latency after rollout.

## Repeat on preview and after a separately authorized production release

1. Run `npm ci`, `npm test`, `npm run test:startup` and `npm run test:recovery`
   with Node 24 and Chromium (`CHROMIUM_PATH` or `npx playwright install chromium`).
   The original run at `c09180b` passed 68 + 11 + 2 tests covering invalid data, deadlines,
   both reopening instructions, offline retries, schedule transitions, weather
   and hydration across opening. On macOS,
   `sandbox-exec -p '(version 1)(allow default)(deny network*)' npm run build`
   passed with no `dist/status.json` or scheduled workflow in the checkout.
2. Use the public origin below after release. For protected previews use an
   authorized session, e.g. `vercel curl /api/status --deployment "$origin"`
   from the linked project and existing Playwright storage state outside the
   repo (`PLAYWRIGHT_STORAGE_STATE`). Keep credentials and cookies out of logs.
   For logs use the immutable deployment URL if the public alias does not resolve.

```sh
origin=https://www.estaabiertoelretiro.com
curl -sS -G https://sigma.madrid.es/hosted/rest/services/MEDIO_AMBIENTE/ALERTAS_PARQUES/MapServer/0/query \
  --data-urlencode 'where=1=1' --data 'f=json' \
  --data 'outFields=ZONA_VERDE,ALERTA_DESCRIPCION,FECHA_INCIDENCIA,HORARIO_INCIDENCIA,OBSERVACIONES,PREVISION_APERTURA' |
  jq '.features[].attributes | select(.ZONA_VERDE | contains("Retiro"))'
probe_status() {
  curl -sS -w '\n%{http_code} %{time_starttransfer}s %header{x-vercel-id} %header{x-vercel-cache} age=%header{age} %header{cache-control}\n' "$origin/api/status"
}
probe_status && probe_status && sleep 63 && probe_status && probe_status
curl -sSI "$origin/api/status"
curl -sS -X OPTIONS -o /dev/null -w '%{http_code} %header{access-control-allow-origin} %header{access-control-allow-methods}\n' "$origin/api/status"
curl -sS -o /dev/null -w '%{http_code} %header{location}\n' "$origin/status.json"
curl -fsSL "$origin/status.json"
node scripts/measure-status.mjs "$origin"
# Allow expiry. Only count a cold page if the logs show a status MISS.
sleep 63
node scripts/measure-status.mjs "$origin" --poll
vercel logs "$origin" --since 5m --limit 500 --json |
  jq -c 'select(.requestPath == "/" or .requestPath == "/en" or .requestPath == "/api/status") |
    {timestamp, requestPath, requestMethod, responseStatusCode, source, cache}'
```

3. Compare API fields with Madrid (7 maps to 6), headers, timestamps, region
   and timings with the evidence above. Use ordinary GETs without cache busting.
   Match the two staggered tabs to logs by UTC, excluding preflights, simulations
   and unrelated traffic. Expect one poll per fresh tab after ~60 s. Compare
   `raw`, `first`, `headings`, `aria`, `errors`, `updated` and `checked`.
   Confirm advancing times on a fixed deployment and no rebuild. At the next
   alert change, verify new HTML and active tabs converge within about two minutes.
4. View source and reload both paths with JS disabled. Check status, hours,
   official fallback where applicable, search and sharing fields listed above.
   Fetch each manifest and the exact absolute image URLs in both social tags.
   On preview, use an authorized session on the deployment origin. Verify image
   URLs use that origin with no credentials and canonical links use production.
   **Preview only**, repeat with `?code=1&time=day` through code 7,
   `?code=3&time=night` and `?mock=unavailable`. Bracket API fixtures with live
   probes as above. Code 5 should direct visitors to the Spanish observation
   “La reapertura se anunciará en los accesos del parque.” Codes 6 and 7 should
   say that inspections must finish. Confirm the fixture API replies are
   `no-store`. Avoid forcing any outage on the live key. Check the ordinary
   `/api/aemet-warnings` response after hydration. With JS on, try `?mock=true&code=3&time=day&warningScenario=active`
   and code 7. Toggle offline then online and check history and recovery.
   Investigate mismatches, persistent 5xx, stale readings or repeated same-region
   misses before signing off.

## Recovery and rollback

1. If status is wrong, frozen or repeatedly failing, pause rollout. Record the
   deployment URL, UTC, Madrid reading and probe results. Keep a tab open in
   each language. If Madrid itself is down, verify the unavailable state and
   official link. Never substitute an old snapshot for a live reading.
2. Prefer a forward fix or a previously verified runtime deployment. Repeat
   the preview checks above before switching. Preserve the direct `/api/status`
   response format, 60-second cache limit, uncached errors and `/status.json`
   redirect. Obtain separate authorization for any production change.
3. After the switch, repeat the public probes, including the 308 with and
   without following it. Check the API directly too, since clients can remember
   the redirect. Watch logs and both existing tabs through at least two active
   polls without reloading. Confirm advancing check times, compare fresh HTML
   and social tags with Madrid, and monitor through the next alert change.

**Never roll back to the static site by moving the alias alone.** This leaves
the rebuild workflow deleted, so HTML and social tags can stay wrong indefinitely.
The old API returned 500 in all three probes. Even successful responses could
be cached for five minutes and served stale during revalidation. Open runtime
tabs reject readings older than 60 seconds.

**Emergency exception only.** If static rendering is unavoidable, retain
the compatible API and 308. Restore
the prerender build and `.github/workflows/rebuild.yml` on the default branch.
Write the build snapshot to a separate path and update the workflow to read
it. The original comparison treats a 308 as a missing snapshot and rebuilds
every run. Verify `VERCEL_DEPLOY_HOOK_URL` targets the production branch with
these fixes, dispatch **Rebuild Site** and check the fresh deployment against
Madrid. Verify the next scheduled comparison and the next change-triggered
rebuild. Monitor for snapshot drift until runtime rendering returns.
