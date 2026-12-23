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
function supplies the locale, regular hours and a server time reference.
HTML uses `Cache-Control: no-store`. Neither the renderer nor the build
requests a park alert. Each visible, online tab checks Madrid directly
during regular hours.

```mermaid
graph LR
    Page[Localized page function] -->|Schedule and server time| Browser
    Browser -->|Park alert during regular hours| Madrid[Madrid City Council]
    Browser -->|Weather during regular hours| Weather["/api/aemet-warnings"]
    Weather --> AEMET
```

On 23 December 2026 Madrid repeatedly denied requests from Vercel while
a visitor's browser could reach the feed. The cause is unknown. The
[decision to check in the browser](https://github.com/james2406/is-retiro-open/issues/50)
makes each active tab an independent caller. Madrid sees the visitor's IP
address and site origin. Requests omit credentials and the referrer, bypass
the browser cache and reject redirects. Madrid can also deny browser
requests. Reconsider shared checks if Vercel can reliably reach Madrid again.

### 2.1 Schedule and first paint

Use `Europe/Madrid` throughout. Regular hours start at 06:00 inclusive and
end at 22:00 October–March or midnight April–September, exclusive. The
browser uses navigation timing to bound the time between server rendering
and parsing the page. The server rendered after the request started and
before the first response byte arrived. Without those timings, the browser
uses the full navigation duration up to parsing as the upper bound.

The upper bound includes device sleep during delivery. After parsing,
both estimates advance by elapsed device time, including sleep. The browser
checks only when both estimates fall in the same period of regular hours.
This can delay opening checks or bring closure forward by the uncertainty
in delivery time. The tab recalculates the schedule on wake, focus,
visibility changes and reconnection before checking either service.
There is no clock request. Changing the device clock during a visit can
skew the estimate until reload.

- During regular hours, the visible heading and polite status announcement
  begin with **Comprobando estado…** or **Checking status…**. Hydration
  preserves that answer until the first check settles. Without JavaScript,
  the page explains that checking access requires JavaScript and provides
  regular hours and Madrid's official link.
- Outside regular hours, show **Cerrado por horario** or **Closed outside
  regular hours**, regular hours and the official link, with or without
  JavaScript. At closing, discard current and previous readings, check times,
  incident details and reopening guidance, even after a red alert. Ignore
  late replies. A tab that slept through closing also drops the old reading.
- Neither park nor weather requests run overnight. At 06:00 a visible,
  online tab starts a new check and resumes weather checks. A hidden tab
  waits until visible. An alert can still prevent entry at 06:00.

### 2.2 Builds and deployment

`npm run build` type-checks the app, bundles the client and page renderer,
and prepares static assets and localized manifests. The build needs no
live feeds and emits no park reading. A new park alert reaches active tabs
through polling without a rebuild, scheduled job or deploy hook.

The Vite development and preview servers use the same retirement handler
as Vercel. An internal rewrite sends `/status.json` to `/api/status`.
Both paths return **410 Gone** with `Cache-Control: no-store`, an empty
body and no redirect or upstream request. Some browsers remember the old
permanent redirect and request the destination directly. Visitors running
the older app may need to reload to start direct checks.

The permanent redirect from `/en/` to `/en` preserves the query string.
The independent AEMET service retains its own caching rules. Follow the
[release and recovery checks](docs/status-verification.md) on preview
and after deployment.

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
> user and is normalized in the browser.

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
- **Regular hours** remain visible in every state. During the final hour,
  the page can show a closing reminder alongside a verified alert.

## 5. Technical Implementation Details

### 5.1 Direct checks and recovery

A visible, online tab makes one park request on startup during regular hours
and refreshes every 60 seconds through the final hour. A routine refresh
keeps the verified answer and its original check time visible for up to the
ten-second request deadline, including the body download.

Use the page time reference when the headers arrive. Take the older age
estimate from Madrid's visible `Date` and `Age`. Check a visible `Date`
against the latest possible time, and use the earlier bound to avoid
overstating how recently the check succeeded. When `Age` is missing,
hidden by CORS or malformed, require an explicit `no-store` directive in
the response's `Cache-Control`. An intermediary can refresh `Date` alone.
Allow for whole-second header precision, transit and body download when
enforcing the 60-second limit on incoming readings. Reject any reading
whose freshness cannot be established. Even within that limit, a response
older than this tab's last successful check in the same period of regular
hours is unverifiable. Show status unavailable and preserve the newer
reading as history. Compare check times only within that period. The first
valid check after opening can have a timestamp just before 06:00.

A denial, timeout, invalid or stale reading, or disconnection shows
**Estado no disponible** or **Status unavailable**, regular hours and the
official link. Disregard late replies from interrupted checks. Only a
successful check in this tab during the same period of regular hours can
supply **Estado anterior** or **Previous status**. Display that answer
with its original Madrid date and time outside the live region. Keep it
in memory until recovery, closing or reload. There is no separate expiry
timer, persistent storage or sharing between tabs.

Pause polling while hidden or offline. On return or reconnection, check
once if due or unavailable, coalescing simultaneous events and avoiding
overlapping requests. After a long sleep, show checking while obtaining a
fresh answer. A successful check automatically restores the verified status.

### 5.2 Reading the Status Response

The browser converts a validated Madrid record into `RetiroStatus` in `src/types.ts`.

- `updated_at` is the ISO timestamp of the last successful Madrid check.
  Each fresh valid result advances it even when the code is unchanged.
  Failed checks leave it unchanged. Display it in Madrid time.
- `source_updated_at` carries Madrid's incident date or dates
  (`FECHA_INCIDENCIA`), independent of when the browser checked the feed.
- `incidents` carries incident hours. `observations` carries Madrid's notes.
  Optional `reopening_guidance` means inspections must finish (1) or visitors
  should consult the observations (2). Preserve the original Spanish notes.
  If Madrid refers to missing observations, explain that none were provided.
  Neither instruction predicts a reopening time.

## 6. Development and Testing

### 6.1 Local checks

After `npm ci`, run `npm test` for Madrid feed validation, freshness,
schedule and AEMET checks. With Chromium installed for Playwright (or
`CHROMIUM_PATH` set), run `npm run test:startup` for the built pages,
hydration, schedule boundaries and both retired URLs, then
`npm run test:recovery` for outages and reconnects. See the
[release checks](docs/status-verification.md) for a network-isolated build.

#### Simulations

Open a page with `npm run dev`, `npm run preview` after building, or on a
Vercel preview. Production ignores simulation parameters. The page passes
the simulation to the browser. The browser supplies the simulated reading
during regular hours without contacting Madrid. Both retired URLs always
return 410, including with simulation parameters.

| Page | Expected result |
| --- | --- |
| `/?code=3&time=day` | Checking, then yellow restrictions |
| `/en?code=5&time=day` | Closure with Spanish observations about reopening |
| `/en?code=6&time=day` or code 7 | Closure pending inspections |
| `/?mock=unavailable&time=day` | Failed check with no history on first load |
| `/en?code=5&time=night` | Scheduled closure without park or weather checks |
| `/?mock=true&code=1&time=day&warningScenario=active` | Open with a separate weather advisory |

`code` accepts 1–7. An invalid code simulates failure. `mock=true` without
a code picks a random code from 1–6. `time=day` and `time=night` fix only
the schedule. To simulate weather, use `mock=true` with `warningScenario`
set to `none`, `active`, `soon` or `later` in development or a Vercel
preview build. A park simulation alone can still request weather.

### 6.2 License & Attribution

Data is used under the _Madrid Open Data_ license.

- **Requirement:** Attribution to "Ayuntamiento de Madrid" is mandatory and
  included in the footer. The advertising banner (section 9) reserves space at
  the end of the page so it never covers the attribution.

## 7. Rich Media Previews

`src/pageMetadata.ts` supplies neutral localized search, Open Graph and
Twitter descriptions. The title asks about access. The description,
image and alt text cover regular hours and park alerts without a current
answer or check time, even during closures or outages. Social platforms
can keep older previews in their own caches.

Each locale has one 1200×630 PNG, `public/og/es.png` or `public/og/en.png`.
On Vercel previews the absolute image URLs use that deployment's HTTPS
origin without credentials. Canonical and language alternate links always
point to production. To change the artwork or copy, run `npm run generate-og`
and commit both regenerated images.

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

During regular hours the browser requests weather warnings after hydration
through the independent AEMET proxy. A tab that starts offline requests
weather as soon as it is visible and online during regular hours. Skipping
a check preserves the last successful advisory for that period without
renewing its cache lifetime. Park checks proceed independently.

**Why a proxy:**

- AEMET does not enable CORS; direct client-side fetch would fail
- Proxy keeps API key server-side (not exposed to client)
- Proxy endpoint allows server-side caching to reduce AEMET requests
- Client gets fresh data on page load and periodic background polling

```mermaid
graph LR
    User[User Browser] -- 1. Load Page --> Page[Page function]
    Page -- 2. HTML with schedule and time --> React[React App]
    React -- 3. Fetch Warnings --> Proxy["/api/aemet-warnings"]
    Proxy -- 4. Call AEMET API with key --> AEMET[AEMET OpenData API]
    Proxy -- 5. Return warnings --> React
    React -- 6. Cross-reference --> UI[Show verify if needed]
```

#### Data Flow

1. React hydrates and waits for regular hours in a visible, online tab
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
9. The client uses `closureAdvisory` to evaluate the signal alongside a verified park code.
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

1. Fetches `/api/aemet-warnings` during regular hours when visible and online
2. Caches result for 5 minutes (client-side)
3. Does not refetch on window focus
4. Refetches every 2 minutes while visible and online during regular hours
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
