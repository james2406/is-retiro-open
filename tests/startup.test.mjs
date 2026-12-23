import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { createCanvas, loadImage } from "canvas";
import { preview } from "vite";
import { launchChromium } from "../scripts/chromium.mjs";
import { readFile } from "node:fs/promises";

const request = globalThis.fetch;
const site = "https://www.estaabiertoelretiro.com";
const daytime = Date.parse("2026-01-15T12:00:00Z");
function reading(code, observations = null) {
  return {
    code,
    status: code >= 5 ? "closed" : code === 4 ? "restricted" : "open",
    message: "Estado actual del parque",
    updated_at: new Date().toISOString(),
    incidents: null, observations, source_updated_at: null,
  };
}

const staleSnapshot = { ...reading(6), updated_at: "2026-01-14T12:00:00Z" };

async function serve(t, respond, { beforeHandlerMs = 0 } = {}) {
  const { default: es } = await import("../api/es.mjs");
  const { default: en } = await import("../api/en.mjs");
  t.mock.method(globalThis, "fetch", respond);
  const server = createServer(async (req, res) => {
    if (beforeHandlerMs) await new Promise(resolve => setTimeout(resolve, beforeHandlerMs));
    const { pathname } = new URL(req.url, site);
    return (pathname === "/en" ? en : es)(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

test("both production pages use only the shared live reading and never cache HTML", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  process.env.VERCEL_ENV = "production";
  const urls = [];
  const origin = await serve(t, async (url, init) => {
    urls.push([url, new Headers(init.headers).get("x-vercel-protection-bypass")]);
    return Response.json(reading(3));
  });
  for (const [path, lang, answer] of [["/", "es", "ABIERTO*"], ["/en", "en", "OPEN*"]]) {
    const response = await request(origin + path + "?code=6&time=night&mock=unavailable");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const html = await response.text();
    assert.equal(metadata(html)["og:image"], site + "/og/" + lang + "-3.png");
    assert.ok(html.includes('lang="' + lang + '"'));
    assert.ok(html.includes(">" + answer + "</h1>"));
    assert.ok(html.includes("06:00 – 22:00"));
    assert.ok(html.includes('name="theme-color" content="#F1C40F"'));
  }
  assert.deepEqual(urls, [[site + "/api/status", null], [site + "/api/status", null]]);
});

test("protected preview checks its own deployment and keeps the bypass header server-side", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "fixture.vercel.app";
  process.env.VERCEL_AUTOMATION_BYPASS_SECRET = "preview-test-secret";
  const checks = [];
  const origin = await serve(t, async (url, init) => {
    checks.push([url, new Headers(init.headers).get("x-vercel-protection-bypass")]);
    return Response.json(reading(3));
  });
  const response = await request(origin + "/en?code=3&time=night&ref=ad");
  const html = await response.text();
  assert.deepEqual(checks, [["https://fixture.vercel.app/api/status?code=3", "preview-test-secret"]]);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.ok(!html.includes("preview-test-secret"));
  const meta = metadata(html);
  assert.equal(meta["og:image"], "https://fixture.vercel.app/og/en-night.png");
  assert.equal(meta["twitter:image"], meta["og:image"]);
  assert.equal(meta["og:url"], site + "/en");
  assert.ok(html.includes('rel="canonical" href="' + site + '/en"'));
  assert.ok(html.includes(">CLOSED</h1>"));
  assert.ok(html.includes("Night hours"));
  assert.ok(html.includes('name="theme-color" content="#1B2A4A"'));
});

async function startPreview(t) {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.httpServer.address().port;
}

async function openPage(t, { now = daytime, realClock = false, javaScriptEnabled = true } = {}) {
  const browser = await launchChromium();
  t.after(() => browser.close());
  const page = await browser.newPage({ javaScriptEnabled, timezoneId: "America/Los_Angeles" });
  page.setDefaultTimeout(5000);
  if (javaScriptEnabled && !realClock) {
    await page.clock.install({ time: now - 1000 });
    await page.clock.pauseAt(now);
  }
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (/hydrat|React error/i.test(message.text())) errors.push(message.text());
  });
  t.after(() => assert.deepEqual(errors, []));
  await page.route("**/*", route => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname !== "127.0.0.1") {
      errors.push("Unexpected browser traffic: " + hostname);
      return route.abort();
    }
    if (pathname === "/" || pathname === "/en") return route.continue();
    if (pathname.startsWith("/_vercel/")) return route.fulfill({ body: "" });
    if (pathname === "/status.json") return route.fulfill({ json: staleSnapshot });
    return route.fulfill({ path: "dist" + pathname });
  });
  return page;
}

async function holdScripts(page) {
  let release;
  const script = new Promise(resolve => { release = resolve; });
  await page.route("**/assets/*.js", async route => { await script; await route.fallback(); });
  return release;
}

async function releaseScriptsAfterDelay(t, page, release, delayMs) {
  t.mock.timers.tick(delayMs);
  await page.clock.runFor(delayMs);
  const recheck = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/status"));
  release();
  await recheck;
  await page.clock.runFor(100);
}

function setupProductionReading(t, ageMs, code = 3) {
  process.env.VERCEL_ENV = "production";
  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  return { ...reading(code), updated_at: new Date(daytime - ageMs).toISOString() };
}

function stubFailedWeather(page) {
  return page.route("**/api/aemet-warnings*", route => route.fulfill({ status: 503 }));
}

async function advanceToNextPoll(t, page) {
  t.mock.timers.tick(60_000);
  const poll = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/status"));
  await page.clock.runFor(60_000);
  await poll;
  await page.clock.runFor(100);
}

async function checkSearchMetadata(page, lang) {
  const es = lang === "es";
  const meta = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    title: document.title,
    description: document.querySelector('meta[name="description"]').content,
    canonical: document.querySelector('link[rel="canonical"]').href,
    alternates: Object.fromEntries(Array.from(document.querySelectorAll('link[hreflang]'),
      link => [link.hreflang, link.href])),
    manifest: document.querySelector('link[rel="manifest"]').getAttribute("href"),
    hours: JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)
      .about.openingHoursSpecification,
    protected: !!document.querySelector("h1").closest("[data-nosnippet]"),
  }));
  assert.equal(meta.lang, lang);
  assert.equal(meta.title, es ? "¿Está abierto el Retiro?" : "Is Retiro Open?");
  assert.match(meta.description, es ? /a qué hora cierra hoy/ : /today's opening hours/);
  assert.doesNotMatch(meta.description, /ABIERTO|OPEN|CLOSED|CERRADO|\d\d:\d\d/);
  assert.equal(meta.canonical, es ? site + "/" : site + "/en");
  assert.deepEqual(meta.alternates, { es: site + "/", en: site + "/en", "x-default": site + "/" });
  assert.equal(meta.hours.opens, "06:00");
  assert.equal(meta.hours.closes, "22:00");
  assert.equal(meta.protected, true);
  assert.equal(meta.manifest, es ? "/manifest.webmanifest" : "/en/manifest.webmanifest");
  const manifest = JSON.parse(await readFile("dist" + meta.manifest, "utf8"));
  assert.equal(manifest.start_url, es ? "/" : "/en");
  assert.equal(manifest.name, es ? "¿Retiro Abierto?" : "Is Retiro Open?");
}

for (const [path, lang, answer, restriction] of [
  ["/", "es", "ABIERTO*", "acceso restringido a zonas infantiles"],
  ["/en", "en", "OPEN*", "restricted access to children"],
]) {
  test(lang + " yellow alert is visible and announced before, during and after hydration", async t => {
    process.env.VERCEL_ENV = "production";
    t.mock.timers.enable({ apis: ["Date"], now: daytime });
    let current = reading(3);
    const origin = await serve(t, async url => Response.json(url.endsWith("/status.json") ? staleSnapshot : current));
    // A fast device clock must not trigger a redundant request.
    const page = await openPage(t, { now: lang === "en" ? daytime + 300_000 : daytime });
    const polls = [];
    await page.route("**/api/status*", route => {
      polls.push(route.request().url());
      return route.fulfill({ json: current });
    });
    const loadScript = await holdScripts(page);
    let sendWeather;
    const weather = new Promise(resolve => { sendWeather = resolve; });
    await page.route("**/api/aemet-warnings*", async route => {
      await weather;
      await route.fulfill({ json: { hasActiveWarning: true } });
    });
    await page.addInitScript(() => {
      window.headlines = [];
      new MutationObserver(() => {
        const headline = document.querySelector('[aria-live] h1')?.textContent;
        if (headline && !window.headlines.includes(headline)) window.headlines.push(headline);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const response = await page.goto(origin + path, { waitUntil: "commit" });
    const status = page.getByRole("status");
    const headline = status.getByRole("heading", { level: 1 });
    const checkYellow = async () => {
      await headline.waitFor({ state: "visible" });
      assert.equal(await headline.innerText(), answer);
      assert.ok((await status.ariaSnapshot()).includes(restriction));
      assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(241, 196, 15)");
    };
    assert.ok((await response.text()).includes(">" + answer + "</h1>"));
    await checkYellow();
    await checkSearchMetadata(page, lang);
    const weatherRequested = page.waitForRequest("**/api/aemet-warnings*");
    loadScript();
    await weatherRequested;
    await checkYellow();
    const weatherDone = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/aemet-warnings"));
    sendWeather();
    await weatherDone;
    await page.clock.runFor(10);
    await status.getByText(/@MADRID/).waitFor();
    await checkYellow();
    await checkSearchMetadata(page, lang);
    const banner = page.frameLocator(`iframe[src="/ads/suru/${lang}.html"]`);
    assert.equal(await banner.locator('meta[name="robots"]').getAttribute("content"), "noindex, nofollow");
    assert.deepEqual(await page.evaluate(() => window.headlines), [answer]);
    assert.deepEqual(polls, []);
    // Simulate the shared endpoint returning a new reading after cache expiry.
    t.mock.timers.setTime(daytime + 60_000);
    current = reading(6);
    const closed = lang === "en" ? "CLOSED" : "CERRADO";
    const freshHtml = await (await request(origin + path)).text();
    assert.ok(freshHtml.includes(">" + closed + "</h1>"));
    assert.ok(freshHtml.includes(current.updated_at));
    const pollDone = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/status"));
    await page.clock.runFor(60_000);
    await pollDone;
    await page.clock.runFor(10);
    await status.getByRole("heading", { name: closed }).waitFor();
    assert.equal(await status.locator("time").getAttribute("datetime"), current.updated_at);
    assert.deepEqual(polls, [origin + "/api/status"]);
  });
}

test("the server's status request counts only once toward the age at hydration", async t => {
  const cached = setupProductionReading(t, 57_000);
  const origin = await serve(t, async () => {
    t.mock.timers.tick(2_000);
    return Response.json(cached);
  });
  const page = await openPage(t);
  const release = await holdScripts(page);
  let polls = 0;
  await page.route("**/api/status", route => { polls++; return route.fulfill({ json: cached }); });
  await stubFailedWeather(page);
  await page.goto(origin + "/en", { waitUntil: "commit" });
  await page.clock.runFor(2_000); // The same two seconds elapsed on the device.
  release();
  await page.locator("iframe").waitFor({ state: "attached" });
  await page.clock.runFor(100);
  assert.equal(polls, 0);
  assert.equal(await page.getByRole("status").locator("time").getAttribute("datetime"), cached.updated_at);
});

test("delay before the page handler starts does not invalidate a fresh poll", async t => {
  const cached = setupProductionReading(t, 59_000);
  const origin = await serve(t, async () => Response.json(cached), { beforeHandlerMs: 2200 });
  const page = await openPage(t, { realClock: true });
  await stubFailedWeather(page);
  // A distinct check time proves the UI accepted the 58.5-second-old poll.
  const polled = { ...cached, updated_at: new Date(daytime - 58_500).toISOString() };
  await page.route("**/api/status", route => route.fulfill({ json: polled }));
  await page.goto(origin + "/en");
  const status = page.getByRole("status");
  await status.locator(`time[datetime="${polled.updated_at}"]`).waitFor();
  assert.doesNotMatch(await status.innerText(), /Status unavailable/);
});

test("a reading can expire before the first HTML byte arrives", async t => {
  const cached = setupProductionReading(t, 59_000);
  const origin = await serve(t, async () => Response.json(cached));
  // Keep the browser's real navigation timing while delaying delivery of the rendered HTML.
  const page = await openPage(t, { realClock: true });
  await page.route("**/en", async route => {
    const response = await route.fetch();
    await new Promise(resolve => setTimeout(resolve, 1200));
    t.mock.timers.tick(1200);
    await route.fulfill({ response });
  });
  await stubFailedWeather(page);
  await page.route("**/api/status", route => route.fulfill({ json: reading(6) }));
  const recheck = page.waitForResponse("**/api/status");
  const response = await page.goto(origin + "/en");
  assert.ok((await response.text()).includes(">OPEN*</h1>"));
  await recheck;
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "CLOSED" }).waitFor();
  assert.equal(await status.locator("time").getAttribute("datetime"), new Date(daytime + 1200).toISOString());
});

test("a reading that expires while scripts load is rechecked on hydration", async t => {
  const cached = setupProductionReading(t, 50_000);
  const origin = await serve(t, async () => Response.json(cached));
  const page = await openPage(t, { now: daytime - 300_000 }); // A slow device clock must not hide expiry.
  const release = await holdScripts(page);
  await stubFailedWeather(page);
  let checks = 0;
  await page.route("**/api/status", route => route.fulfill({ json: ++checks === 1 ? cached : reading(6) }));

  await page.goto(origin + "/en", { waitUntil: "commit" });
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "OPEN*" }).waitFor();
  await releaseScriptsAfterDelay(t, page, release, 30_000);
  // The repeated cached response is now 80 seconds old.
  await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
  assert.equal(checks, 1);
  await advanceToNextPoll(t, page);
  await status.getByRole("heading", { name: "CLOSED" }).waitFor();
  assert.equal(checks, 2);
});

async function schedulePage(t, { now, device = now, preview = false }) {
  process.env.VERCEL_ENV = preview ? "preview" : "production";
  if (preview) process.env.VERCEL_URL = "fixture.vercel.app";
  t.mock.timers.enable({ apis: ["Date"], now });
  const origin = await serve(t, async () => Response.json(reading(3)));
  const page = await openPage(t, { now: device });
  await stubFailedWeather(page);
  return { origin, page, status: page.getByRole("status") };
}

test("a slow or manually changed device clock cannot reopen El Retiro after winter closing", async t => {
  const now = Date.parse("2026-01-15T21:01:00Z");
  const { origin, page, status } = await schedulePage(t, { now, device: now - 300_000 });
  await page.route("**/api/status", route => route.fulfill({ json: reading(3) }));
  const response = await page.goto(origin + "/en");
  assert.ok((await response.text()).includes(">CLOSED</h1>"));
  await page.locator("iframe").waitFor({ state: "attached" });
  assert.equal(await status.getByRole("heading").innerText(), "CLOSED");
  assert.match(await status.innerText(), /Night hours/);

  await page.clock.setSystemTime(now + 8 * 60 * 60_000);
  await advanceToNextPoll(t, page);
  assert.equal(await status.getByRole("heading").innerText(), "CLOSED");
  assert.match(await status.innerText(), /Night hours/);
});

test("a fast device waits for Madrid opening during hydration and winter closing in an active tab", async t => {
  const opening = Date.parse("2026-01-15T05:00:00Z");
  const closing = Date.parse("2026-01-15T21:00:00Z");
  const { origin, page, status } = await schedulePage(t, {
    now: opening - 1000, device: opening - 1000 + 300_000,
  });
  const release = await holdScripts(page);
  await page.goto(origin + "/en", { waitUntil: "commit" });
  await status.getByText("Night hours").waitFor();
  t.mock.timers.tick(2_000);
  await page.clock.runFor(2_000);
  release();
  await status.getByRole("heading", { name: "OPEN*" }).waitFor();
  t.mock.timers.setTime(closing - 1000);
  await page.clock.setSystemTime(closing - 1000 + 300_000);
  await page.reload();
  await page.locator("iframe").waitFor({ state: "attached" });
  assert.ok((await status.innerText()).includes("Closes at 22:00"));
  t.mock.timers.tick(1000);
  await page.clock.runFor(1000);
  await status.getByText("Night hours").waitFor();
});

test("a cached response after sleep restores the Madrid schedule across the change to winter hours", async t => {
  const now = Date.parse("2026-09-30T21:59:40Z");
  const device = now - 300_000;
  const { origin, page, status } = await schedulePage(t, { now, device });
  await page.route("**/api/status", route => route.fulfill({
    headers: { Date: new Date().toUTCString() },
    json: { ...reading(3), updated_at: "2026-09-30T21:59:50Z" },
  }));
  await page.goto(origin + "/en");
  await page.locator("iframe").waitFor({ state: "attached" });
  assert.match(await status.innerText(), /Closes at 00:00/);

  // Some devices pause performance.now() throughout sleep.
  t.mock.timers.tick(30_000);
  await page.clock.setSystemTime(device + 30_000);
  const poll = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/status"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await poll;
  await page.clock.runFor(100);
  assert.equal(await status.getByRole("heading").innerText(), "CLOSED");
  assert.match(await status.innerText(), /06:00 – 22:00/);
});

test("a poll after sleep cannot use the paused clock to certify a delayed cache hit", async t => {
  const cached = setupProductionReading(t, 57_000);
  const origin = await serve(t, async () => Response.json(cached));
  const page = await openPage(t);
  await stubFailedWeather(page);
  let release;
  const delay = new Promise(resolve => { release = resolve; });
  let checks = 0;
  await page.route("**/api/status", async route => {
    if (++checks === 1) {
      await delay;
      return route.fulfill({ json: cached, headers: { Age: "59" } });
    }
    return route.fulfill({ json: reading(6), headers: { Age: "0" } });
  });
  await page.goto(origin + "/en");
  await page.locator("iframe").waitFor({ state: "attached" });
  t.mock.timers.tick(2_000);
  await page.clock.setSystemTime(daytime + 2_000);
  const poll = page.waitForRequest("**/api/status");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await poll;
  t.mock.timers.tick(2_000);
  await page.clock.runFor(2_000);
  const confirmed = page.waitForResponse(r => r.url().endsWith("/api/status") && r.headers().age === "0");
  const first = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/status"));
  release();
  await first;
  t.mock.timers.tick(1000);
  await page.clock.runFor(1000);
  await confirmed;
  await page.clock.runFor(100);
  assert.equal(await page.getByRole("status").getByRole("heading").innerText(), "CLOSED");
  assert.equal(checks, 2);
});

test("preview night hours stay fixed during hydration and polling in daytime", async t => {
  const { origin, page, status } = await schedulePage(t, { now: daytime, preview: true });
  await page.route("**/api/status", route => route.fulfill({ json: reading(3) }));
  await page.goto(origin + "/en?time=night");
  await page.locator("iframe").waitFor({ state: "attached" });
  assert.match(await status.innerText(), /Night hours/);
  await advanceToNextPoll(t, page);
  assert.match(await status.innerText(), /Night hours/);
});

test("Madrid night takes precedence only for alerts 1–4 and follows the current season", async t => {
  const cases = [
    ["2026-03-31T21:00Z", "22:00", "22:00", true],
    ["2026-04-01T21:00Z", "00:00", "23:59", false],
    ["2026-07-15T22:00Z", "00:00", "23:59", true],
    ["2026-09-30T22:00Z", "22:00", "22:00", true],
  ];
  process.env.VERCEL_ENV = "production";
  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  let code;
  const origin = await serve(t, async () => Response.json(reading(code)));
  for (const [instant, close, schemaClose, night] of cases) {
    t.mock.timers.setTime(Date.parse(instant));
    for (code of [1, 2, 3, 4, 5, 6]) {
      const html = await (await request(origin + "/en")).text();
      assert.ok(html.includes("06:00 – " + close));
      assert.ok(html.includes('"closes":"' + schemaClose + '"'));
      assert.equal(html.includes("Night hours"), night && code <= 4);
      assert.equal(html.includes("Closed due to weather warning"), code >= 5);
      assert.equal(html.includes("Closes at 00:00"), !night && code <= 4);
    }
  }
});

test("municipal text stays literal across server rendering and hydration", async t => {
  process.env.VERCEL_ENV = "production";
  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  const observation = '</script><script>window.injected=true</script> $& __THEME__ <!--app-html--> ñ';
  const origin = await serve(t, async () => Response.json(reading(2, observation)));
  const page = await openPage(t);
  await stubFailedWeather(page);
  const response = await page.goto(origin);
  assert.ok(!(await response.text()).includes("<script>window.injected"));
  await page.locator("iframe").waitFor({ state: "attached" });
  assert.equal(await page.evaluate(() => window.injected), undefined);
  assert.ok((await page.getByRole("status").innerText()).includes(observation));
});

test("without JavaScript, both pages track new readings and show hours and an official link on failure", async t => {
  process.env.VERCEL_ENV = "production";
  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  let code;
  const origin = await serve(t, async () =>
    code ? Response.json(reading(code)) : new Response(null, { status: 502 }));
  const page = await openPage(t, { javaScriptEnabled: false });
  for (const [path, text] of [["/", "Estado no disponible"], ["/en", "Status unavailable"]]) {
    const status = page.getByRole("status");
    code = 3;
    await page.goto(origin + path);
    await checkSearchMetadata(page, path === "/" ? "es" : "en");
    assert.equal(await status.getByRole("heading").innerText(), path === "/" ? "ABIERTO*" : "OPEN*");
    code = 6;
    await page.reload();
    assert.equal(await status.getByRole("heading").innerText(), path === "/" ? "CERRADO" : "CLOSED");
    code = null;
    await page.reload();
    assert.ok(await status.getByRole("heading", { name: text }).isVisible());
    assert.match(await status.innerText(), /06:00 – 22:00/);
    assert.match(await status.getByRole("link").getAttribute("href"), /^https:\/\/www\.madrid\.es\//);
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#7F8C8D");
  }
});

function metadata(html) {
  return Object.fromEntries(Array.from(
    html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)"/g),
    ([, key, value]) => [key, value],
  ));
}

test("social descriptions date the cached check in Madrid, even across a closing boundary", async t => {
  process.env.VERCEL_ENV = "production";
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-15T21:00:10Z") });
  const origin = await serve(t, async () => Response.json({
    ...reading(3), updated_at: "2026-01-15T20:59:50Z", source_updated_at: "14/01/2026",
  }));
  for (const [path, label] of [
    ["/", "Última comprobación (hora de Madrid)"],
    ["/en", "Last successful check (Madrid time)"],
  ]) {
    const meta = metadata(await (await request(origin + path)).text());
    assert.match(meta["og:image"], /-night\.png$/);
    for (const name of ["og:description", "twitter:description"]) {
      assert.ok(meta[name].includes(label + " · 15/01/2026, 21:59"), meta[name]);
    }
  }
});

test("social cards match the initial status and serve localized PNGs", async t => {
  process.env.VERCEL_ENV = "preview";
  const origin = await startPreview(t);
  const open = ["ABIERTO", "OPEN"];
  const restricted = ["ABIERTO*", "OPEN*"];
  const closed = ["CERRADO", "CLOSED"];
  const alert = ["alerta meteorológica", "weather warning"];
  const unavailable = ["Estado no disponible", "Status unavailable"];
  const cases = [
    ["code=1&time=day", 1, "2ecc71", open, ["está abierto.", "is open."]],
    ["code=2&time=day", 2, "3498db", restricted, ["incidencias", "incidents"]],
    ["code=3&time=day", 3, "f1c40f", restricted, ["precaución", "caution"]],
    ["code=4&time=day", 4, "e67e22", restricted, ["acceso restringido", "restricted access"]],
    ["code=5&time=day", 5, "c0392b", closed, alert],
    ["code=6&time=night", 6, "c0392b", closed, alert],
    ["code=7&time=night", 6, "c0392b", closed, alert],
    ["mock=unavailable&time=night", "unavailable", "7f8c8d", unavailable, unavailable],
    ["code=3&time=night", "night", "1b2a4a", closed, ["horario nocturno", "for the night"]],
  ];
  for (const [path, lang, i] of [["/", "es", 0], ["/en", "en", 1]]) {
    for (const [query, variant, color, answers, details] of cases) {
      const response = await request(origin + path + "?" + query);
      assert.equal(response.status, 200);
      const html = await response.text();
      const meta = metadata(html);
      assert.ok(html.includes(">" + answers[i] + "</h1>"));
      assert.match(meta.description, i ? /today's opening hours/ : /a qué hora cierra hoy/);
      assert.doesNotMatch(meta.description, /\d\d:\d\d|comprobación|last successful check/i);
      for (const field of ["description", "image", "image:alt"]) {
        assert.equal(meta["og:" + field], meta["twitter:" + field]);
      }
      const alt = meta["og:image:alt"];
      assert.ok(alt.includes(answers[i]));
      assert.equal(alt.includes(i ? "Night hours" : "Horario nocturno"), variant === "night");
      const description = meta["og:description"];
      assert.ok(description.includes(details[i]), description);
      if (variant === "unavailable") {
        assert.doesNotMatch(description, /\d|comprobación|last successful check|abierto|cerrado|open|closed/i);
      } else {
        assert.ok(description.includes(i ? "Last successful check" : "Última comprobación"));
      }

      assert.equal(meta["og:image"], `${site}/og/${lang}-${variant}.png`);
      const image = await request(origin + new URL(meta["og:image"]).pathname);
      assert.equal(image.status, 200);
      assert.match(image.headers.get("content-type"), /image\/png/);
      const png = await loadImage(Buffer.from(await image.arrayBuffer()));
      assert.deepEqual([png.width, png.height], [1200, 630]);
      const ctx = createCanvas(1, 1).getContext("2d");
      ctx.drawImage(png, 0, 0);
      assert.equal(Buffer.from(ctx.getImageData(0, 0, 1, 1).data).toString("hex"), color + "ff");
    }
  }
});

test("the legacy URL redirects to the current reading and propagates outages", async t => {
  const origin = await startPreview(t);
  const legacy = origin + "/status.json";
  const redirect = await request(legacy, { redirect: "manual" });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), "/api/status");

  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  let code = 3;
  t.mock.method(globalThis, "fetch", async () => Response.json({
    features: [{ attributes: { ZONA_VERDE: "El Retiro", ALERTA_DESCRIPCION: code } }],
  }));
  const current = await request(legacy);
  assert.equal(current.url, origin + "/api/status");
  const reading = await current.json();
  assert.equal(reading.code, 3);
  assert.deepEqual(reading, await (await request(origin + "/api/status")).json());

  code = null;
  const unavailable = await request(legacy);
  assert.equal(unavailable.status, 502);
  assert.equal(unavailable.headers.get("cache-control"), "no-store");
});

const madridFeed = "https://sigma.madrid.es/hosted/rest/services/MEDIO_AMBIENTE/ALERTAS_PARQUES/MapServer/0/query";

async function mockBrowserFeed(page, origin) {
  const feed = {
    code: 1,
    headers: { "Cache-Control": "max-age=0, no-cache, no-store" },
    checks: 0,
    waitForCheck: () => page.waitForEvent("requestfinished",
      request => request.url().startsWith(madridFeed + "?")),
  };
  await page.route(madridFeed + "?*", route => {
    feed.checks++;
    assert.equal(route.request().headers().referer, undefined);
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": origin, ...feed.headers },
      json: { features: [{ attributes: {
        ZONA_VERDE: "Jardines del Buen Retiro", ALERTA_DESCRIPCION: feed.code,
      } }] },
    });
  });
  return feed;
}

async function openAfterMadridDenial(t, path, feedHeaders) {
  setupProductionReading(t, 0);
  const origin = await serve(t, async () => new Response(null, { status: 502 }));
  const page = await openPage(t);
  await stubFailedWeather(page);
  const feed = await mockBrowserFeed(page, origin);
  if (feedHeaders) feed.headers = feedHeaders;
  await page.route("**/api/status", route => route.fulfill({
    status: 502, headers: { Date: new Date(daytime).toUTCString(), "X-Madrid-Status": "403" },
  }));
  const direct = feed.waitForCheck();
  await page.goto(origin + path);
  await direct;
  await page.clock.runFor(100);
  return { page, feed, status: page.getByRole("status") };
}

test("the next poll replaces a direct alert with the shared reading in the same tab", async t => {
  const { page, feed, status } = await openAfterMadridDenial(t, "/en");
  assert.equal(await status.getByRole("heading").innerText(), "OPEN");

  const restored = { ...reading(6), updated_at: "2026-01-15T12:01:00.000Z" };
  await page.route("**/api/status", route => route.fulfill({ json: restored }));
  await advanceToNextPoll(t, page);
  assert.equal(await status.getByRole("heading").innerText(), "CLOSED");
  assert.equal(await status.locator("time").getAttribute("datetime"), restored.updated_at);
  assert.equal(feed.checks, 1);
});

test("a cacheable direct reply with CORS-hidden freshness headers stays unavailable", async t => {
  const { status } = await openAfterMadridDenial(t, "/", {
    "Cache-Control": "public, max-age=300",
    Age: "120",
    Date: new Date(daytime - 120_000).toUTCString(),
  });
  assert.equal(await status.getByRole("heading").innerText(), "Estado no disponible");
  assert.equal(await status.locator("time").count(), 0);
});

test("Madrid 403 on the server recovers only from a valid direct browser check", async t => {
  const origin = await startPreview(t);
  let upstreamStatus = 403;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).startsWith(origin + "/")) return request(url, init);
    assert.equal(String(url).split("?")[0], madridFeed);
    return new Response("Access Denied", { status: upstreamStatus });
  });
  const page = await openPage(t, { now: Date.now() + 5 * 3_600_000 });
  await stubFailedWeather(page);
  await page.route("**/api/status", route => route.continue());
  const feed = await mockBrowserFeed(page, origin);
  const heading = page.getByRole("status").getByRole("heading");
  for (const [status, alert, expected, count] of [
    [403, 1, "ABIERTO", 1], [403, 7, "CERRADO", 2],
    [403, 0, "Estado no disponible", 3], [503, 1, "Estado no disponible", 3],
  ]) {
    upstreamStatus = status;
    feed.code = alert;
    const poll = page.waitForResponse(origin + "/api/status");
    const direct = status === 403 && feed.waitForCheck();
    const html = await page.goto(origin + "/?time=day");
    assert.match(await html.text(), />Estado no disponible<\/h1>/);
    const response = await poll;
    assert.equal(response.status(), 502);
    assert.equal(response.headers()["x-madrid-status"], status === 403 ? "403" : undefined);
    if (direct) await direct;
    await page.clock.runFor(100);
    assert.equal(await heading.innerText(), expected);
    assert.equal(feed.checks, count);
    if (expected !== "Estado no disponible") {
      const checkedAt = await page.locator("main time").getAttribute("datetime");
      assert.ok(Math.abs(Date.parse(checkedAt) - Date.now()) < 5000);
    }
  }
});

test("an expired API reading stays unavailable through startup until a new check succeeds", async t => {
  const expired = setupProductionReading(t, 60_001, 6);
  const origin = await serve(t, async () => Response.json(expired));
  const page = await openPage(t, { now: daytime + 300_000 }); // A fast device clock cannot invalidate a fresh check.
  await stubFailedWeather(page);
  let checks = 0;
  await page.route("**/api/status", route => route.fulfill({ json: ++checks === 1 ? expired : reading(3) }));
  const checked = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/status"));
  const response = await page.goto(origin + "/en");
  const html = await response.text();
  assert.ok(html.includes(">Status unavailable</h1>"));
  assert.ok(!html.includes(expired.updated_at));
  const meta = metadata(html);
  for (const prefix of ["og", "twitter"]) {
    assert.equal(meta[prefix + ":image"], site + "/og/en-unavailable.png");
    assert.match(meta[prefix + ":description"], /^Status unavailable/);
    assert.doesNotMatch(meta[prefix + ":description"], /Last successful check/);
  }
  await checked;
  await page.clock.runFor(100);
  const status = page.getByRole("status");
  assert.equal(await status.getByRole("heading").innerText(), "Status unavailable");
  assert.equal(checks, 1);
  await advanceToNextPoll(t, page);
  assert.equal(await status.getByRole("heading").innerText(), "OPEN*");
  assert.equal(checks, 2);
});

test("status pages preserve the original palette and dark unavailable details", async t => {
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "fixture.vercel.app";
  const closingSoon = Date.parse("2026-01-15T20:30:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: closingSoon });
  let code;
  const origin = await serve(t, async () => Response.json({
    ...reading(code, "Acceso al estanque cerrado"), incidents: "14:00 a 20:00",
    source_updated_at: "15/01/2026", reopening_guidance: code === 5 ? 2 : undefined,
  }));
  const page = await openPage(t, { now: closingSoon });
  await page.route("**/api/aemet-warnings*", route => route.fulfill({ json: { hasActiveWarning: true } }));
  // The original palette intentionally allows some text below 4.5:1 contrast.
  const white = "rgb(255, 255, 255)";
  const black = "rgb(0, 0, 0)";
  async function assertTextColors(primaryColor, detailColor = primaryColor) {
    const colors = selector => page.locator(selector).evaluateAll(elements =>
      [...new Set(elements.map(el => getComputedStyle(el).color))]
    );
    assert.deepEqual(await colors("header h2, main h1, footer p, footer a"), [primaryColor]);
    assert.deepEqual(await colors("main p, main a, main time, main span"), [detailColor]);
  }

  const effectiveOpacity = text => page.getByText(text).evaluate(el => {
    let opacity = 1;
    for (let node = el; node; node = node.parentElement) {
      opacity *= Number(getComputedStyle(node).opacity);
    }
    return opacity;
  });

  // Normalize translucent CSS colours to sRGB before comparing them.
  const background = locator => locator.evaluate(el => {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r} ${g} ${b} / ${Math.round(a / 255 * 100)}%)`;
  });

  const themes = [
    [1, "rgb(46 204 113 / 100%)"], [2, "rgb(52 152 219 / 100%)"],
    [3, "rgb(241 196 15 / 100%)"], [4, "rgb(230 126 34 / 100%)"],
    [5, "rgb(192 57 43 / 100%)"], [6, "rgb(192 57 43 / 100%)"],
    ["night", "rgb(27 42 74 / 100%)"],
  ];
  for (const [variant, expectedBackground] of themes) {
    const night = variant === "night";
    code = night ? 3 : variant;
    const weatherDone = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/aemet-warnings"));
    await page.goto(origin + "/en" + (night ? "?time=night" : ""));
    await weatherDone;
    await page.clock.runFor(100);
    assert.equal(await background(page.locator("body")), expectedBackground);
    const observations = page.getByText("Acceso al estanque cerrado").locator("..");
    assert.equal(await background(observations), "rgb(255 255 255 / 10%)");
    assert.equal(await effectiveOpacity(/Regular hours:/), 0.9);
    assert.equal(await effectiveOpacity(/Last successful check/), 0.8);
    if (!night && code < 5) {
      const advisory = page.getByRole("link", { name: /@MADRID/ });
      assert.equal(await effectiveOpacity(/Official park status may lag/), 0.8);
      const pill = page.getByText("Closes at 22:00").locator("..");
      assert.equal(await background(pill), "rgb(0 0 0 / 20%)");
      assert.equal(await background(advisory), "rgb(0 0 0 / 20%)");
      await advisory.hover();
      await advisory.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      assert.equal(await background(advisory), "rgb(0 0 0 / 30%)");
      await page.mouse.move(0, 0);
    }
    await assertTextColors(variant === 3 ? black : white);
  }
  await page.context().setOffline(true);
  await page.getByText(/Previous status/).waitFor();
  assert.equal(await background(page.locator("body")), "rgb(127 140 141 / 100%)");
  await assertTextColors(white, "rgb(17, 17, 17)");
  assert.equal(await effectiveOpacity(/Regular hours:/), 1);
  assert.equal(await effectiveOpacity(/Previous status/), 1);
  assert.equal(await effectiveOpacity(/Last successful check/), 1);
  assert.equal(await effectiveOpacity(/Check official site/), 1);
});

test("the English trailing slash redirects permanently and preserves the query", async t => {
  process.env.VERCEL_ENV = "preview";
  const origin = await startPreview(t);
  const redirect = await request(origin + "/en/?code=3&time=day", { redirect: "manual" });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), "/en?code=3&time=day");

  const page = await request(origin + redirect.headers.get("location"), { redirect: "error" });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(">OPEN*</h1>"));
  const manifest = await request(origin + "/en/manifest.webmanifest", { redirect: "error" });
  assert.equal((await manifest.json()).start_url, "/en");
});

test("without navigation timing, delayed hydration rechecks park status and polling continues", async t => {
  const initial = setupProductionReading(t, 0);
  const origin = await serve(t, async () => Response.json(initial));
  const page = await openPage(t);
  await page.addInitScript(() => { performance.getEntriesByType = undefined; });
  const release = await holdScripts(page);
  await stubFailedWeather(page);
  let code = 6;
  await page.route("**/api/status", route => route.fulfill({ json: reading(code) }));

  await page.goto(origin + "/en", { waitUntil: "commit" });
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "OPEN*" }).waitFor();
  await releaseScriptsAfterDelay(t, page, release, 61_000);
  await status.getByRole("heading", { name: "CLOSED" }).waitFor();

  code = 1;
  await advanceToNextPoll(t, page);
  await status.getByRole("heading", { name: "OPEN", exact: true }).waitFor();
});
