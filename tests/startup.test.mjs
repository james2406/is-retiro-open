import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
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

async function serve(t, respond) {
  const { default: es } = await import("../api/es.mjs");
  const { default: en } = await import("../api/en.mjs");
  t.mock.method(globalThis, "fetch", respond);
  const server = createServer((req, res) => {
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
  assert.ok(html.includes(">CLOSED</h1>"));
  assert.ok(html.includes("Night hours"));
  assert.ok(html.includes('name="theme-color" content="#1B2A4A"'));
});

const macChromium = "/Applications/Chromium.app/Contents/MacOS/Chromium";

async function openPage(t, now = daytime, javaScriptEnabled = true) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync(macChromium) ? macChromium : undefined),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ javaScriptEnabled, timezoneId: "America/Los_Angeles" });
  page.setDefaultTimeout(5000);
  if (javaScriptEnabled) {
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
    const page = await openPage(t);
    const polls = [];
    await page.route("**/api/status*", route => {
      polls.push(route.request().url());
      return route.fulfill({ json: current });
    });
    let loadScript, sendWeather;
    const script = new Promise(resolve => { loadScript = resolve; });
    const weather = new Promise(resolve => { sendWeather = resolve; });
    await page.route("**/assets/*.js", async route => { await script; await route.fallback(); });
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

test("Madrid opening crossed during hydration and winter closing in an active tab", async t => {
  process.env.VERCEL_ENV = "production";
  const opening = Date.parse("2026-01-15T05:00:00Z");
  const closing = Date.parse("2026-01-15T21:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: opening - 1000 });
  const origin = await serve(t, async () => Response.json(reading(3)));
  const page = await openPage(t, opening + 1000);
  await page.route("**/api/aemet-warnings*", route => route.fulfill({ status: 503 }));
  const status = page.getByRole("status");
  const response = await page.goto(origin + "/en");
  assert.ok((await response.text()).includes("Night hours"));
  await status.getByRole("heading", { name: "OPEN*" }).waitFor();
  t.mock.timers.setTime(closing - 1000);
  await page.clock.setSystemTime(closing - 1000);
  await page.reload();
  await page.locator("iframe").waitFor({ state: "attached" });
  assert.ok((await status.innerText()).includes("Closes at 22:00"));
  await page.clock.runFor(1000);
  assert.ok((await status.innerText()).includes("Night hours"));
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
  await page.route("**/api/aemet-warnings*", route => route.fulfill({ status: 503 }));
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
  const page = await openPage(t, daytime, false);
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

test("the legacy URL redirects to the current reading and propagates outages", async t => {
  const { preview } = await import("vite");
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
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
