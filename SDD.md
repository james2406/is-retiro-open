# Software Design Document: ¿Está abierto el Retiro? (Is Retiro Open?)

## 1. Introduction

### 1.1 Purpose

The purpose of this document is to outline the architecture and design for "Is
Retiro Open?", a lightweight web application. The application answers a single
question: "Is Retiro Park in Madrid open right now?" It provides a clear visual
indicator and detailed status information based on real-time data from the
Madrid City Council.

### 1.2 Scope

- **Target Audience:** Residents and tourists in Madrid.
- **Localization:** **Spanish First**, with English translations for key status
  text.
- **Key Functionality:** Real-time status checking, color-coded accessibility
  interface, description of weather/protocol restrictions.
- **Functional Scope:** Madrid's park alert and regular hours determine
  access. Code 7 maps to closed (code 6). AEMET warnings are supplementary.
- **Out of Scope:** Extraordinary non-weather closures (e.g., fire, police or
  security incidents, public health restrictions, maintenance or event
  closures) unless explicitly reflected in the municipal alert feed.

## 2. Architecture Overview

Vercel renders Spanish (`/`) and English (`/en`) on each request. The page
function reads `GET /api/status` and resolves regular hours in Europe/Madrid.
The same reading, locale and initial hours drive the HTML, theme, accessible
announcement, social metadata and React hydration. Both pages work without
JavaScript. HTML uses `Cache-Control: no-store`.

```mermaid
graph LR
    Browser -->|Page request| Page[Spanish or English page function]
    Page -->|GET /api/status| CDN[Regional Vercel cache]
    Browser -->|Poll /api/status| CDN
    CDN -->|Miss or expiry| Status[Status function]
    Status -->|Check park alert| Madrid[Madrid City Council]
    Browser -.->|Only if Madrid denied the server request| Madrid
```

### 2.1 Freshness

- The status function checks Madrid. Successful responses have a
  **60-second regional Vercel CDN lifetime**. Browsers must revalidate
  before reuse. There is no stale-while-revalidate period for park alerts.
  Different regions may check Madrid independently.
- When Madrid returns HTTP 403, the status function returns an uncached
  502 with `X-Madrid-Status: 403`. The server-rendered page and metadata
  show status unavailable. On hydration or a poll, the browser can then
  check the same public feed directly within the original ten-second deadline.
  This sends the visitor's IP and origin to Madrid, without credentials or
  a referrer. The browser uses the same alert validation as the server.
  A successful direct reading stays in that tab. The next poll starts with
  the shared API again.
- Both locales and browser polls use the same path without query parameters
  for live checks. Production rendering uses the canonical site origin.
  Protected previews use their own `VERCEL_URL` and the server-side
  `VERCEL_AUTOMATION_BYPASS_SECRET` for the status request.
- The renderer rejects a last successful check older than 60 seconds. It
  serves unavailable HTML and social metadata and the browser retries on
  hydration. The browser uses elapsed time instead of comparing device and
  server clocks. To decide when to recheck, it counts from the page request
  (or navigation start if timing is missing). This can prompt an early check
  if the request spent time waiting to reach the server.
- A poll checks the reading against the server clock estimates and the
  response's `Date` and `Age` headers. For a direct check, the browser uses
  the uncached API error's `Date` plus elapsed time until Madrid's headers
  arrive. It subtracts any age indicated by Madrid's visible `Date` or `Age`,
  using the older estimate. The browser requests the feed with `cache: no-store`.
  If `Age` is missing, hidden by CORS or malformed, the direct response must
  explicitly include `no-store` in `Cache-Control`. A proxy can refresh `Date`
  independently, so a recent date alone cannot establish freshness.
  On both paths, the body download counts toward age. If the browser
  cannot rule out expiry in transit, it
  checks `/api/status` once more within the original ten-second deadline.
  Only another qualifying denial triggers another direct Madrid request.
  When a whole-second cache header leaves the final
  second uncertain, it lets that second elapse before checking again.
  A second uncertain reply yields status unavailable.
  A failed check or expired reading shows status unavailable. For the
  HTTP 403 exception above, the browser check fails only if the direct
  request also fails or cannot supply a valid, fresh reading.
- A fresh reading skips the initial browser fetch. Active tabs poll every
  60 seconds, check overdue readings on focus or return to visibility, and
  recheck on reconnect. A change just after a successful check can take
  nearly two minutes to reach a tab if it polls just before cache expiry.
- `/status.json` permanently redirects (HTTP 308) to `/api/status`. Following
  the redirect gives the same response, including errors, with no separate
  status cache or static fallback.
- `/en/` permanently redirects to `/en` and preserves the query string.

### 2.2 Builds and deployment

Use the normal Vercel deployment process for code and asset changes.
For incident response, follow the [rollback procedure](docs/status-verification.md#recovery-and-rollback).
`npm run build` type-checks the app, bundles the client and page renderer,
and prepares static assets and localized manifests. It requires no Madrid
connection and emits no park reading. A new alert reaches visitors through
cache expiry and polling without a scheduled job, deploy hook or release.

All functions run in Paris (`cdg1`). In preview, placing the renderer in
`iad1` split its status checks from browser polls reaching the Paris cache.
[Vercel limits Hobby deployments to one region](https://vercel.com/docs/functions/configuring-functions/region#limits).
The shared setting also moves the AEMET proxy to Paris, which may change
upstream latency. Its cache, advisory rules and post-hydration loading are
unchanged. Check `/api/aemet-warnings` on preview before rollout.

## 3. Data Source Integration

### 3.1 External API Endpoint

- **URL:**
  `https://sigma.madrid.es/hosted/rest/services/MEDIO_AMBIENTE/ALERTAS_PARQUES/MapServer/0/query`
- **Method:** `GET`
- **Validation:** Require an El Retiro record and an integer alert code from 1
  through 7. Missing or invalid values make the status unavailable.
- **Dataset Scope:** This source is an alerts feed for meteorological park
  protocol states, not a complete taxonomy of all closure causes.

### 3.2 Data Mapping

**Timezone Rule:** All time displays must be strictly formatted in
**Europe/Madrid** time, regardless of the user's local device time.

| API Code | Meaning         | UI State (Big Text)    | Theme Color              | Text Color | UI Description (ES/EN)                                                                                                             |
| -------- | --------------- | ---------------------- | ------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **1**    | Abierto         | **ABIERTO / OPEN**     | **Green** (`#2ECC71`)    | White      | Abierto en horario habitual.<br>_Open regular hours._                                                                              |
| **2**    | Incidencias     | **ABIERTO\* / OPEN\*** | **Blue** (`#3498DB`)     | White      | **Incidencias:** [Display `OBSERVACIONES` field].<br>_Incidents reported._                                                         |
| **3**    | Alerta Amarilla | **ABIERTO\* / OPEN\*** | **Yellow** (`#F1C40F`)   | **Black**  | **Precaución:** Se restringe el acceso a zonas infantiles, deportivas y de mayores, y a los Jardines de Cecilio Rodríguez (acceso al Pabellón por la puerta del Paseo de Uruguay). Se recomienda no permanecer bajo el arbolado.<br>_Caution: Access is restricted to children's, sports, and senior areas, and Cecilio Rodríguez Gardens (Pavilion access via the Paseo de Uruguay gate). Do not stay under trees._ |
| **4**    | Alerta Naranja  | **ABIERTO\* / OPEN\*** | **Orange** (`#E67E22`)   | White      | **Restricciones de acceso:** zonas infantiles, deportivas y de mayores; área canina, Pinar de San Blas, Cementerio, Planteles, Jardines de Cecilio Rodríguez y Jardines de Herrero Palacios. **Eventos al aire libre suspendidos.** Se recomienda abandonar el parque si no es imprescindible permanecer.<br>_Access restrictions apply to designated areas; outdoor events are suspended. Recommendation: leave the park unless staying is essential._ |
| **5**    | Previsión Roja  | **CERRADO / CLOSED**   | **Dark Red** (`#C0392B`) | White      | **Cerrado:** [Display `HORARIO_INCIDENCIA`].<br>_Closed due to weather alert (Standard Red Alert)._                                |
| **6**    | Cerrado         | **CERRADO / CLOSED**   | **Dark Red** (`#C0392B`) | White      | **Cerrado:** [Display `HORARIO_INCIDENCIA`].<br>_Closed due to weather alert (Emergency Closure)._                                 |
| **7**    | Cerrado         | **CERRADO / CLOSED**   | **Dark Red** (`#C0392B`) | White      | Normalized to internal code 6 before rendering.                                                                                     |

> **Note on Code 5:** Historically treated as "Closing", empirical evidence
> confirms that Code 5 represents a standard "Red Alert" where gates are locked
> and access is prohibited, indistinguishable from Code 6 for the end user.
> Madrid code 7 is likewise indistinguishable from internal code 6 for the end
> user and is normalized by the status function.

## 4. Frontend Design

### 4.1 Technology Stack

- **Framework:** React 19 + TypeScript (via Vite).
- **Styling:** Tailwind CSS 4.
- **Icons:** Lucide React.
- **Build Tooling:** TypeScript, Vite and esbuild.

### 4.2 User Interface (UI)

- **Primary View:** Large status card with color-coded background.
- **Status colours and accessibility.** Verified status pages use white text
  except on yellow, which uses black. Regular hours use 90% opacity, and
  advisory notes and check times use 80%. This preserves the original design
  even where text falls below the WCAG AA contrast threshold of 4.5:1 for
  normal text. The grey unavailable page keeps a white heading and dark,
  full-opacity details and history. A polite live region announces status updates.
- **Localization:** Both languages are available in the first HTML response.
- **Regular hours:** 06:00 to midnight from April through September and
  06:00 to 22:00 from October through March. Outside those hours, alerts 1–4
  show regular night closure. Alerts 5–7 retain the alert closure. Active
  tabs recalculate hours at minute boundaries and on return to visibility.
  They advance Madrid time from the server render using elapsed time. After
  sleep, a successful check can move the clock forward using the verified
  timestamp and response headers. A device clock set fast or slow cannot
  override the server's schedule.

## 5. Technical Implementation Details

### 5.1 Request Logic and Resilience

The status function bounds the Madrid request to eight seconds. An upstream
timeout returns HTTP 504. Other upstream errors, missing park data and invalid
payloads return HTTP 502. These JSON errors use `Cache-Control: no-store`.
The page function and browser allow up to ten seconds for the status request.

On failure or disconnection the page shows **Status unavailable**, regular
hours and the official link. A prior reading in an open tab appears only as
history with its last successful check. Automatic checks continue and restore
the current answer on success.

### 5.2 Reading the Status Response

See `RetiroStatus` in `src/types.ts` for the successful response contract.

- `updated_at` is the ISO timestamp of the last successful Madrid check.
  Cache hits, page loads and failed checks do not advance it. The page
  displays it in Madrid time.
- `source_updated_at` carries Madrid's incident date or dates
  (`FECHA_INCIDENCIA`), independent of when the service checked the feed.
- `incidents` carries incident hours. `observations` carries Madrid's notes.
  Optional `reopening_guidance` means inspections must finish (1) or visitors
  should consult the observations (2). Neither value predicts a time.

## 6. Development and Testing

### 6.1 Local checks

After `npm ci`, run `npm test` for the domain and HTTP checks. With Chromium
installed for Playwright (or `CHROMIUM_PATH` set), run `npm run test:startup`
for built pages, hydration, polling and the legacy redirect, and
`npm run test:recovery` for outages and reconnects.

To check build independence on macOS, deny outbound connections for the
build alone, then run the startup tests against that same output.

```sh
sandbox-exec -p '(version 1)(allow default)(deny network-outbound)' npm run build
node --test tests/startup.test.mjs
```

Use `npm run dev` for development or `npm run preview` to serve an existing
build. Local servers exercise the HTTP routes without Vercel's regional
cache. Verify CDN reuse and expiry separately on a deployed preview.

#### Simulations

Use development or Vercel preview for these fixtures. Simulated responses
are uncached. Production ignores simulation parameters.

- `/?code=3&time=day` shows a yellow alert during regular hours.
- `/en?code=3&time=night` shows regular night closure in English.
- `/?code=5` shows guidance 2 and the accompanying Spanish observations.
- `/en?code=6` shows guidance 1 about finishing inspections.
- `/?mock=unavailable` simulates a failed check.
- `/?mock=true&code=1&time=day&warningScenario=active` adds a weather
  advisory. Other warning scenarios are `none`, `soon` and `later`.

`code` accepts 1–7. `time=day` and `time=night` freeze only regular hours.

### 6.2 License & Attribution

Data is used under the _Madrid Open Data_ license.

- **Requirement:** Attribution to "Ayuntamiento de Madrid" is mandatory and
  included in the footer. The advertising banner (section 9) reserves space at
  the end of the page so it never covers the attribution.

## 7. Rich Media Previews

`src/pageMetadata.ts` fills the Open Graph and Twitter tags at request time.
The description, image and alt text follow the same localized park status
as the first visible answer. Include the last successful check in the social
description when available. Search descriptions stay evergreen. Social
platforms may keep earlier previews in their own caches. On Vercel previews,
image URLs point to that deployment's HTTPS origin. Canonical and language
alternate links always point to production. Preview credentials never appear
in image URLs.

The 1200×630 PNGs in `public/og/` cover six normalized alert codes, navy
night closure and gray status unavailable in Spanish and English. To change
artwork or copy, run `npm run generate-og` and commit the regenerated images.
The generator uses `canvas`, the bundled Inter Bold font and the app's themes.
An alert change only changes which image the page selects.

Check the raw HTML in both locales for resolved image URLs and localized
descriptions and alt text. Verify the images load for daytime, night and
unavailable fixtures.

## 8. Weather Alert Integration (AEMET)

### 8.1 Purpose

The Madrid park status API can lag behind actual conditions by several hours. To
help users make informed decisions, we cross-reference the park status with
official weather warnings from AEMET (Agencia Estatal de Meteorología - Spain's
national weather service).

**Problem:** When weather conditions deteriorate, the park may close before the
API updates. Users seeing "ABIERTO" might waste a trip.

**Solution:** Keep the park alert and regular hours as the primary answer and use
AEMET warnings as advisory context:

- **Closed (official):** Madrid status code `5/6`
- **Open with active warning (`likely_closed_now`):** Park code `1-4`, but an active warning may indicate imminent/ongoing closure risk
- **Open (watch soon - `warning_soon`):** Park code `1-4` with warning starting in ≤2 hours
- **Open (watch - `closing_later_today`):** Park code `1-4` with warning later today (Madrid time)

### 8.2 Madrid Park Closure Protocol

Madrid operates a formal protocol for park closures, approved June 2019 and
revised July 2023. The protocol applies to nine parks including El Retiro.

Source:
[Ayuntamiento de Madrid - Protocolo de actuación](https://www.madrid.es/portales/munimadrid/es/Inicio/Medio-ambiente/Parques-y-jardines/Protocolo-de-actuacion-en-los-jardines-del-Buen-Retiro-ante-situaciones-meteorologicas-adversas/)

#### Alert Levels and Thresholds

| Level      | Wind (normal conditions) | Wind (heat >35°C or wet soil >75%) | Snow (24h) | Action                                               |
| ---------- | ------------------------ | ---------------------------------- | ---------- | ---------------------------------------------------- |
| **Green**  | <40 km/h                 | <30 km/h                           | <2 cm      | Normal operations                                    |
| **Yellow** | 40-50 km/h               | 30-40 km/h                         | 2-5 cm     | Access restricted to children's/sports/senior areas and Jardines de Cecilio Rodríguez; stay away from trees |
| **Orange** | 50-65 km/h               | 40-55 km/h                         | 5-20 cm    | Access restricted in designated zones; outdoor events cancelled; recommendation to leave park |
| **Red**    | ≥65 km/h                 | ≥55 km/h                           | ≥20 cm     | Full closure                                         |

#### Protocol Effectiveness

According to the Ayuntamiento de Madrid, El Retiro is closed approximately **1%
of the year**, but during that time **80.7% of branch and tree falls occur**.

Source:
[El País - El Ayuntamiento defiende los cierres](https://elpais.com/espana/madrid/2025-06-20/el-ayuntamiento-de-madrid-defiende-los-cierres-de-el-retiro-y-descarta-modificar-el-protocolo.html)

#### Why AEMET Warnings Are Useful

AEMET's wind warning thresholds are **higher** than Madrid's park thresholds:

| AEMET Level | Wind Threshold | Madrid Park Equivalent        |
| ----------- | -------------- | ----------------------------- |
| Yellow      | ≥70 km/h       | Already exceeds Red (65 km/h) |
| Orange      | ≥90 km/h       | Well above Red                |
| Red         | ≥120 km/h      | Extreme                       |

_AEMET threshold verified from actual warning data for zone 722802 (Madrid
Metropolitana) on 2026-02-03, which showed a yellow warning at 70 km/h._

**Implication:** If AEMET issues ANY wind warning for Madrid, the park protocol
should already be at Red (closure). The feature catches cases where AEMET has
warned but the park API hasn't updated yet.

### 8.3 AEMET Data Source

#### OpenData API (Free API Key Required)

- **Base URL:** `https://opendata.aemet.es/opendata/api`
- **Endpoint:** `/avisos_cap/ultimoelaborado/area/{areaId}`
- **Area ID:** `72` (Comunidad de Madrid)
- **Format:** JSON response with URL to TAR archive of CAP XML files
- **CORS:** Not enabled (requires server-side proxy)
- **API Key:** Free, register at
  https://opendata.aemet.es/centrodedescargas/altaUsuario

#### Why API over RSS

| Approach | Pros                                                                        | Cons                                                                                 |
| -------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **RSS**  | No API key                                                                  | Fetches all of Spain (~50KB), complex XML parsing, multiple requests for CAP details |
| **API**  | Single request for Madrid region, JSON format, includes all warning details | Requires free API key                                                                |

#### Madrid Identifiers

- **Area Code:** `72` (Comunidad de Madrid - used in API endpoint)
- **Zone Codes for Madrid:**
  - `722801` = Sierra de Madrid (mountains - not relevant for Retiro)
  - `722802` = Metropolitana y Henares (**Retiro Park is here**)
  - `722803` = Sur, Vegas y Oeste (southern suburbs - not relevant for Retiro)

#### Relevant Warning Types

Wind and snow warnings are the primary triggers per the park protocol:

| Code   | Type           | Relevance                                  |
| ------ | -------------- | ------------------------------------------ |
| **VI** | Vientos (Wind) | Primary - directly triggers park protocol  |
| **NE** | Nevadas (Snow) | Secondary - rare in Madrid but in protocol |

Other warning types and why they're not checked:

| Code   | Type                  | Handling                                                                                                                     |
| ------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **TC** | Temperaturas extremas | Heat lowers wind threshold (65→55 km/h), but AEMET yellow (70 km/h) exceeds both, so wind warnings already cover the danger. |
| **TO** | Tormentas (Storms)    | Storms with dangerous wind trigger separate wind warnings.                                                                   |
| **LL** | Lluvias (Rain)        | Rain is not in the park closure protocol.                                                                                    |

**Note on heat:** Heat alone does not close parks, but it significantly
increases risk by lowering the wind threshold. All summer 2025 closures involved
both heat (>35°C) AND wind. Since AEMET's yellow wind warning (70 km/h) exceeds
even the heat-adjusted threshold (55 km/h), checking for wind warnings
effectively covers heat scenarios.

#### API Response Format

The AEMET OpenData API uses a two-step process:

**Step 1:** Request warnings for area 72 (Comunidad de Madrid)

```http
GET /avisos_cap/ultimoelaborado/area/72
Header: api_key: {your_key}
```

Response:

```json
{
  "descripcion": "exito",
  "estado": 200,
  "datos": "https://opendata.aemet.es/opendata/sh/{hash}",
  "metadatos": "https://opendata.aemet.es/opendata/sh/{hash}"
}
```

**Step 2:** Fetch the `datos` URL to get actual warning data (CAP format or
JSON)

The warning data is a TAR archive containing CAP (Common Alerting Protocol) XML files. Each XML file contains `<info>` blocks with:

- `onset` / `expires`: Warning validity period (check if currently active)
- `severity`: Minor / Moderate / Severe / Extreme
- `eventCode > value`: VI (wind), NE (snow), etc.
- `geocode > value`: 722802 for Madrid Metropolitana

### 8.4 Architecture

#### Client-Side Fetch via Proxy API

Weather warnings are fetched **client-side** after hydration, via a proxy
API endpoint that fetches from AEMET.

**Why a proxy:**

- AEMET does not enable CORS; direct client-side fetch would fail
- Proxy keeps API key server-side (not exposed to client)
- Proxy endpoint allows server-side caching to reduce AEMET requests
- Client gets fresh data on page load and periodic background polling

```mermaid
graph LR
    User[User Browser] -- 1. Load Page --> Page[Page function]
    Page -- 2. HTML with park status --> React[React App]
    React -- 3. Fetch Warnings --> Proxy["/api/aemet-warnings"]
    Proxy -- 4. Call AEMET API with key --> AEMET[AEMET OpenData API]
    Proxy -- 5. Return warnings --> React
    React -- 6. Cross-reference --> UI[Show verify if needed]
```

#### Data Flow

1. Client loads page, React hydrates
2. `useWeatherWarnings` hook fetches `/api/aemet-warnings`
3. Proxy endpoint checks cache; if stale (>5 min), calls AEMET API
4. Proxy calls `/avisos_cap/ultimoelaborado/area/72` with API key
5. Proxy fetches the `datos` URL from response
6. Proxy filters for zone `722802` and types `VI`/`NE`
7. Proxy computes predictive signal fields:
   - `hasActiveWarning`: `onset` ≤ now < `expires`
   - `hasWarningWithin2Hours`: next warning starts in ≤2h
   - `hasWarningLaterToday`: next warning is later on same Madrid date
   - `nextWarningOnset`, `activeWarningSeverity`, `nextWarningSeverity`
8. Proxy returns full signal payload
9. Client combines signal + park code in two decision helpers:
   - `closureAdvisory`: advisory state (`likely_closed_now`, `warning_soon`, `closing_later_today`)
   - `primaryStatus`: main UI status (`official`, `night` or `unavailable`)
10. React displays any applicable advisory separately from the park status

#### Caching Strategy

The proxy endpoint caches AEMET responses server-side:

- **Cache duration:** 5 minutes (`s-maxage=300`)
- **Stale-while-revalidate:** 10 minutes (`stale-while-revalidate=600`)
- **Rationale:** Faster reaction to short-term warning updates while keeping API usage manageable.

This means:

- First request in 5 min window → hits AEMET
- Subsequent requests → served from edge cache
- Typical upper bound is ~288 AEMET requests/day

### 8.5 UI Logic

During regular hours with a verified park alert:

| Madrid Park Code | Warning Signal State      | Main Status (Big Text)      | Theme  | Notes |
| ---------------- | ------------------------- | --------------------------- | ------ | ----- |
| `5-6`            | Any                       | `CERRADO / CLOSED`          | Red    | Official closure always wins |
| `1-4`            | `likely_closed_now`       | Official code-based status  | Code theme | Advisory-only (active warning; may already be closed) |
| `1-4`            | `warning_soon`            | Official code-based status  | Code theme | Advisory-only (warning starts in ≤2h) |
| `1-4`            | `closing_later_today`     | Official code-based status  | Code theme | Advisory-only |
| `1-4`            | `none`                    | Official code-based status  | Code theme | No advisory |

Advisory banner behavior:

- For `likely_closed_now`, `warning_soon`, and `closing_later_today`, show a
  verification banner linking to `@MADRID`.
- Advisory banner copy is intentionally neutral and does **not** show a single
  onset time (to avoid implying an exact closure minute).
- When `likely_closed_now` is active, show a transparency note that official
  park updates may lag during active AEMET warnings.

#### Translations

| Key                     | Spanish                                                              | English                                              |
| ----------------------- | -------------------------------------------------------------------- | ---------------------------------------------------- |
| `likelyClosedNowAlert`  | "Alerta activa · Verifica en @MADRID →" | "Active warning · Verify on @MADRID →" |
| `likelyClosedNowDescription` | "Podría estar cerrado por alerta meteorológica activa." | "It may already be closed due to an active weather warning." |
| `warningSoonAlert`      | "Aviso próximo · Verifica en @MADRID →" | "Warning soon · Verify on @MADRID →" |
| `closingLaterTodayAlert` | "Aviso hoy · Verifica en @MADRID →" | "Warning today · Verify on @MADRID →" |
| `warningSoonDescription` | "Podría cerrar pronto." | "May close soon." |
| `closingLaterTodayDescription` | "Posible cierre más tarde hoy." | "May close later today." |

The verify link points to `https://x.com/MADRID`. The prompt is styled as a
prominent clickable box with an alert icon, not a subtle text link.

#### No Severity Differentiation

Severity is parsed and returned in the API response, but MVP still uses the
same user-facing advisory copy regardless of severity level.

### 8.6 Implementation

#### Environment Variables

| Variable        | Description                                                               |
| --------------- | ------------------------------------------------------------------------- |
| `AEMET_API_KEY` | Free API key from https://opendata.aemet.es/centrodedescargas/altaUsuario |

#### Files to Create/Modify

| File                              | Action | Change                                   |
| --------------------------------- | ------ | ---------------------------------------- |
| `api/aemet-warnings.ts`           | Create | Proxy endpoint + predictive warning signal builder |
| `src/hooks/useWeatherWarnings.ts` | Create | Client hook returning full warning signal |
| `src/components/StatusCard.tsx`   | Modify | Render predictive advisory banners        |
| `src/utils/closureAdvisory.ts`    | Create | Conservative decision helper for advisory state |
| `src/utils/primaryStatus.ts`      | Create | Resolve the alert, night closure or unavailable state |
| `src/i18n.ts`                     | Modify | Add predictive advisory translation keys  |
| `src/types.ts`                    | Modify | Add `WeatherWarningSignal` type           |

#### Proxy Endpoint Behavior

The `/api/aemet-warnings` endpoint:

1. Calls AEMET API `/avisos_cap/ultimoelaborado/area/72` with API key
2. Fetches the `datos` URL from response to get warning data
3. Filters warnings for zone `722802` and types `VI` (wind) or `NE` (snow)
4. Computes active + upcoming windows (now, within 2h, later today)
5. Client-side advisory helper classifies upcoming warnings:
   - `warning_soon` when onset is within ≤2h
   - `closing_later_today` when onset is later on the same Madrid date
6. Returns:

```json
{
  "hasActiveWarning": false,
  "hasWarningWithin2Hours": true,
  "hasWarningLaterToday": false,
  "activeWarningSeverity": null,
  "nextWarningOnset": "2026-02-05T13:00:00.000Z",
  "nextWarningSeverity": "moderate",
  "fetchedAt": "2026-02-05T12:00:00.000Z"
}
```

7. On error, returns fail-open empty signal (all flags false)
8. Supports mock scenarios via `warningScenario=none|active|soon|later`,
   plus legacy `warning=true|false` compatibility in mock mode.

#### Client Hook Behavior

The `useWeatherWarnings` hook:

1. Fetches `/api/aemet-warnings` on mount
2. Caches result for 5 minutes (client-side)
3. Does not refetch on window focus
4. Refetches every 2 minutes while page is open
5. Returns full warning signal object (defaults to empty signal on error)

### 8.7 Limitations and Future Improvements

#### Current Limitations

1. **5-minute cache staleness**: Warnings issued within the cache window won't
   show immediately. Acceptable since warnings typically last hours.

2. **Not instant real-time**: Client polling runs every 2 minutes and proxy
   cache is 5 minutes, so short delays are still possible.

3. **Zone code hardcoded**: If AEMET reorganizes zones, code needs updating. Low
   risk; zone codes are stable.

4. **Non-weather closures not guaranteed**: The MVP is scoped to weather/protocol
   signals. Exceptional closures (for example fire, security incidents, or
   emergency operations) may not be captured unless published via the same alert
   channels.

#### Potential Future Improvements

- **Push notifications**: For users who opt in, notify when warnings are issued.
- **Adaptive polling**: Increase refresh frequency when a warning window is near
  (for example, when onset is within 60 minutes).
- **Severity-aware UI**: Different advisory intensity/copy for yellow/orange/red.

### 8.8 Fallback Behavior

If AEMET API is unreachable when proxy is called:

- Log error to console
- Return empty warning signal (all advisory flags false)
- Client continues without predictive advisory prompt
- Core park status functionality unaffected

Weather warnings are supplementary; the site must work without them.

## 9. Advertising (Suru Café banner)

### 9.1 Purpose

A sponsored banner for Suru Café sits at the bottom of both the Spanish and
English pages. Search visibility is the priority, so the ad is built to leave
no trace in how Google indexes, ranks or summarises the page.

### 9.2 SEO Safeguards

- **Separate noindex page in an iframe:** The ad lives at
  `public/ads/suru/{es,en}.html`, marked `noindex, nofollow` by both a meta tag
  and an `X-Robots-Tag` header (`vercel.json`). Google does not index a noindex
  page's content as part of a page that embeds it, so none of the ad's words
  count towards the status page. This matters because the status page has very
  little text of its own.
- **Paid links:** Every link in the ad uses `rel="sponsored nofollow noopener"`,
  as Google requires for paid links. `nofollow` covers engines that don't read
  `sponsored`.
- **No layout shift:** The page reserves the banner's height (per screen-width
  breakpoint, see `RESERVED_HEIGHT` in `src/components/SuruAd.tsx`) in the
  server-rendered HTML, so nothing moves when the ad loads. The banner itself is
  `position: fixed`. If the banner turns out taller than the reserved space
  (e.g. a visitor with enlarged text), the space grows to match, so the
  attribution stays visible.
- **Loads after the status:** The iframe is added after hydration, and its font
  (Archivo) is self-hosted in `public/ads/suru/`, so the ad never competes with
  the status text and makes no third-party requests.

### 9.3 Behaviour

- The iframe reports its height and × clicks to the page through `postMessage`.
  The page only accepts messages from its own origin and from the ad iframe.
- Closing the ad stores `suruAdDismissed` in `localStorage`. An inline script in
  `index.html` reads it before first paint and hides the ad and its reserved
  space, so returning visitors who closed it see no shift and never load the
  iframe.

### 9.4 Changing the Ad

- Copy lives in `public/ads/suru/es.html` and `en.html`. If it changes length,
  re-measure the banner's height at each breakpoint and update
  `RESERVED_HEIGHT`.
- Links: the CTA goes to `https://loyalty.granops.com/s/cggyuk?src=retiro` and the address
  goes to Suru Café's Google Maps listing.
