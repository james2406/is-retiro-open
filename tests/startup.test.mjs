import assert from "node:assert/strict";
import { observeHeadlines } from "./headlines.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { loadImage } from "canvas";
import { createServer as createDevServer, preview } from "vite";
import { launchChromium } from "../scripts/chromium.mjs";
import { readFile } from "node:fs/promises";

const request = globalThis.fetch;
const site = "https://www.estaabiertoelretiro.com";
const daytime = Date.parse("2026-01-15T12:00:00Z");

async function serve(t) {
  const { default: es } = await import("../api/es.mjs");
  const { default: en } = await import("../api/en.mjs");
  process.env.VERCEL_ENV = "production";
  t.mock.timers.enable({ apis: ["Date"], now: daytime });
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, site);
    return (pathname === "/en" ? en : es)(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    assert.equal(upstream.mock.callCount(), 0, "renderer contacted upstream");
  });
  return "http://127.0.0.1:" + server.address().port;
}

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
    if (pathname === "/status.json" || pathname === "/api/status") {
      errors.push("Legacy status request: " + pathname);
      return route.abort();
    }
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

async function assertLiveHeading(page, expected) {
  const status = page.getByRole("status");
  const heading = status.getByRole("heading", { level: 1, name: expected, exact: true });
  await heading.waitFor({ state: "visible" });
  assert.equal(await heading.innerText(), expected);
  assert.equal(await status.getAttribute("aria-live"), "polite");
  assert.ok((await status.ariaSnapshot()).includes(expected));
  assert.match(await status.innerText(), /06:00 – 22:00/);
  assert.equal(await page.locator("main time, main aside").count(), 0);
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

test("retired park URLs return uncached 410s without fetching a reading", async t => {
  const dev = await createDevServer({
    server: { host: "127.0.0.1", port: 0 },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => dev.close());
  await dev.listen();
  const origins = {
    development: "http://127.0.0.1:" + dev.httpServer.address().port,
    preview: await startPreview(t),
  };
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  for (const [mode, origin] of Object.entries(origins)) {
    for (const path of ["/status.json", "/api/status"]) {
      await t.test(mode + " " + path, async () => {
        const response = await request(origin + path, { redirect: "manual" });
        assert.equal(response.status, 410);
        assert.equal(response.headers.get("location"), null);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(await response.text(), "");
        assert.equal(upstream.mock.callCount(), 0);
      });
    }
  }
});

const madridFeed = "https://sigma.madrid.es/hosted/rest/services/MEDIO_AMBIENTE/ALERTAS_PARQUES/MapServer/0/query";

test("the English trailing slash redirects permanently and preserves the query", async t => {
  process.env.VERCEL_ENV = "preview";
  const origin = await startPreview(t);
  const redirect = await request(origin + "/en/?code=3&time=day", { redirect: "manual" });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), "/en?code=3&time=day");

  const page = await request(origin + redirect.headers.get("location"), { redirect: "error" });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes("Checking status…"));
  const manifest = await request(origin + "/en/manifest.webmanifest", { redirect: "error" });
  assert.equal((await manifest.json()).start_url, "/en");
});

for (const [path, lang, checking, answer, restriction] of [
  ["/", "es", "Comprobando estado…", "ABIERTO*", "acceso restringido a zonas infantiles"],
  ["/en", "en", "Checking status…", "OPEN*", "restricted access to children"],
]) {
  test(lang + " announces checking from first paint through hydration until Madrid answers", async t => {
    const origin = await serve(t);
    const page = await openPage(t, { now: daytime + 300_000 });
    const loadScript = await holdScripts(page);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const requests = [];
    await page.route(madridFeed + "?*", async route => {
      requests.push(route.request());
      await pending;
      await route.fulfill({
        headers: { "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store" },
        json: { features: [{ attributes: {
          ZONA_VERDE: "Jardines del Buen Retiro", ALERTA_DESCRIPCION: 3,
        } }] },
      });
    });
    await page.route("**/api/aemet-warnings*", route => route.fulfill({ status: 503 }));
    await page.addInitScript(observeHeadlines);
    const response = await page.goto(origin + path + "?code=6&time=night&mock=unavailable", { waitUntil: "commit" });
    assert.match(response.headers()["cache-control"], /no-store/);
    const status = page.getByRole("status");
    const headline = status.getByRole("heading", { level: 1 });
    await assertLiveHeading(page, checking);
    await checkSearchMetadata(page, lang);
    assert.equal(requests.length, 0);
    const direct = page.waitForRequest(madridFeed + "?*");
    await page.clock.runFor(61_000);
    loadScript();
    await direct;
    await assertLiveHeading(page, checking);
    const done = page.waitForEvent("requestfinished", req => req.url().startsWith(madridFeed));
    release();
    await done;
    await page.clock.runFor(100);
    assert.equal(await headline.innerText(), answer);
    assert.ok((await status.ariaSnapshot()).includes(restriction));
    assert.deepEqual(await page.evaluate(() => window.headlines), [checking, answer]);
    assert.equal(requests.length, 1);
    const headers = await requests[0].allHeaders();
    assert.equal(headers.referer, undefined);
    assert.equal(headers.cookie, undefined);
    assert.equal(await status.locator("time").innerText(), "15/01/2026, 13:01");
    const banner = page.frameLocator(`iframe[src="/ads/suru/${lang}.html"]`);
    assert.equal(await banner.locator('meta[name="robots"]').getAttribute("content"), "noindex, nofollow");
    const refresh = page.waitForEvent("requestfinished", req => req.url().startsWith(madridFeed));
    await page.clock.runFor(60_000);
    await refresh;
    await page.clock.runFor(100);
    assert.equal(requests.length, 2);
    assert.equal(await status.locator("time").innerText(), "15/01/2026, 13:02");
  });
}

test("without JavaScript, visitors see how to check access, regular hours and the official link", async t => {
  const origin = await serve(t);
  const page = await openPage(t, { javaScriptEnabled: false });
  for (const [path, message] of [
    ["/", /Activa JavaScript para comprobar el acceso actual/],
    ["/en", /Enable JavaScript to check current access/],
  ]) {
    await page.goto(origin + path);
    const status = page.getByRole("status");
    assert.match(await status.getByRole("heading").innerText(), message);
    assert.doesNotMatch(await status.ariaSnapshot(), /Checking status|Comprobando estado/);
    assert.match(await status.innerText(), /06:00 – 22:00/);
    assert.match(await status.getByRole("link").getAttribute("href"), /^https:\/\/www\.madrid\.es\//);
  }
});

test("search and social metadata share neutral localized text and PNGs", async t => {
  const origin = await startPreview(t);
  for (const [path, lang, label] of [
    ["/", "es", "¿Está abierto el Retiro? Horario habitual y alertas del parque"],
    ["/en", "en", "Is Retiro Open? Regular hours and park alerts"],
  ]) {
    for (const query of ["?code=3&time=day", "?code=6&time=night", "?mock=unavailable&time=day"]) {
      const html = await (await request(origin + path + query)).text();
      const meta = Object.fromEntries(Array.from(
        html.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)"/g),
        ([, key, value]) => [key, value],
      ));
      assert.match(meta.description, lang === "en" ? /regular hours and park alerts/ : /horario habitual y las alertas/);
      assert.doesNotMatch(meta.description, /\d\d:\d\d|comprobación|last successful check/i);
      assert.doesNotMatch(html, /"dateModified"/);
      for (const prefix of ["og", "twitter"]) {
        assert.equal(meta[prefix + ":description"], meta.description);
        assert.equal(meta[prefix + ":image:alt"], label);
        assert.equal(meta[prefix + ":image"], site + "/og/" + lang + ".png");
      }
    }
    const image = await request(origin + "/og/" + lang + ".png");
    assert.match(image.headers.get("content-type"), /image\/png/);
    const png = await loadImage(Buffer.from(await image.arrayBuffer()));
    assert.deepEqual([png.width, png.height], [1200, 630]);
  }
});

test("preview simulations check in the browser without calling the city", async t => {
  const origin = await startPreview(t);
  const page = await openPage(t, { realClock: true });
  await page.route("**/api/aemet-warnings*", route => route.fulfill({ status: 503 }));
  const status = page.getByRole("status");
  for (const [query, heading, detail] of [
    ["mock=true&code=3", "OPEN*", /restricted access/],
    ["code=5", "CLOSED", /See Madrid’s observations/],
    ["code=7", "CLOSED", /inspections are complete/],
    ["mock=unavailable", "Status unavailable", /couldn’t verify/],
  ]) {
    const response = await page.goto(origin + "/en?time=day&" + query);
    assert.ok((await response.text()).includes("Checking status…"));
    await status.getByRole("heading", { name: heading, exact: true }).waitFor();
    assert.match(await status.innerText(), detail);
  }
});

for (const [path, lang, checking, unavailable] of [
  ["/", "es", "Comprobando estado…", "Estado no disponible"],
  ["/en", "en", "Checking status…", "Status unavailable"],
]) {
  test(lang + " reports no previous status after a failed first check, even with an active warning", async t => {
    const origin = await serve(t);
    const page = await openPage(t);
    const status = page.getByRole("status");
    await page.addInitScript(observeHeadlines);
    await page.route("**/api/aemet-warnings*", route => route.fulfill({ json: { hasActiveWarning: true } }));
    const failures = [
      { status: 403 },
      { json: { features: [] } },
      { headers: { Age: "120", "Access-Control-Expose-Headers": "Age" } },
      // CORS hides Age and Date. The visible policy permits caching.
      { headers: { Age: "0", Date: new Date(daytime).toUTCString(), "Cache-Control": "public" } },
      { timeout: true },
    ];
    let checks = 0;
    for (const [index, failure] of failures.entries()) {
      const loadScript = await holdScripts(page);
      let release;
      const pending = new Promise(resolve => { release = resolve; });
      await page.route(madridFeed + "?*", async route => {
        checks++;
        await pending;
        if (failure.timeout) return route.abort();
        await route.fulfill({
          json: { features: [{ attributes: { ZONA_VERDE: "Retiro", ALERTA_DESCRIPCION: 1 } }] },
          ...failure,
          headers: { "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store", ...failure.headers },
        });
      }, { times: 1 });
      const direct = page.waitForRequest(madridFeed + "?*");
      const weather = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/aemet-warnings"));
      await page.goto(origin + path, { waitUntil: "commit" });
      await assertLiveHeading(page, checking);
      assert.equal(checks, index);
      loadScript();
      await Promise.all([weather, direct]);
      await page.clock.runFor(100);
      await assertLiveHeading(page, checking);
      assert.deepEqual(await page.evaluate(() => window.headlines), [checking]);
      if (failure.timeout) {
        await page.clock.runFor(10_000);
      } else {
        const done = page.waitForResponse(madridFeed + "?*");
        release();
        await done;
      }
      await page.clock.runFor(100);
      await assertLiveHeading(page, unavailable);
      if (failure.timeout) release();
      assert.deepEqual(await page.evaluate(() => window.headlines), [checking, unavailable]);
      assert.match(await status.getByRole("link").getAttribute("href"), /^https:\/\/www\.madrid\.es\//);
    }
    assert.equal(checks, failures.length);
  });
}

test("direct Madrid alerts preserve the palette, restrictions, weather advisory and reopening details", async t => {
  const origin = await serve(t);
  const closingSoon = Date.parse("2026-01-15T20:30:00Z");
  t.mock.timers.setTime(closingSoon);
  const page = await openPage(t, { now: closingSoon });
  const observation = "Acceso al estanque cerrado";
  let code;
  await page.route(madridFeed + "?*", route => route.fulfill({
    headers: { "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store" },
    json: { features: [{ attributes: {
      ZONA_VERDE: "El Retiro", ALERTA_DESCRIPCION: code, FECHA_INCIDENCIA: "14/01/2026",
      HORARIO_INCIDENCIA: "De 14:00 a 20:00", OBSERVACIONES: code === 7 ? null : observation,
      PREVISION_APERTURA: code === 6 ? 1 : code >= 5 ? 2 : null,
    } }] },
  }));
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
    [7, "rgb(192 57 43 / 100%)"],
  ];
  for (const [variant, expectedBackground] of themes) {
    code = variant;
    const direct = page.waitForEvent("requestfinished", req => req.url().startsWith(madridFeed));
    const weatherDone = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/aemet-warnings"));
    await page.goto(origin + "/en");
    await Promise.all([weatherDone, direct]);
    await page.clock.runFor(100);
    assert.equal(await background(page.locator("body")), expectedBackground);
    const status = page.getByRole("status");
    const text = await status.innerText();
    assert.match(text, /Incident date · 14\/01\/2026/);
    assert.match(text, /14:00 - 20:00/);
    assert.match(text, /15\/01\/2026, 21:30/);
    if (code !== 7) {
      const observations = status.getByText(observation);
      assert.equal(await observations.getAttribute("lang"), "es");
      assert.equal(await background(observations.locator("..")), "rgb(255 255 255 / 10%)");
    }
    if (code === 5) assert.match(text, /See Madrid’s observations/);
    if (code === 6) assert.match(text, /inspections are complete/);
    if (code === 7) assert.match(text, /none were provided/);
    assert.equal(await effectiveOpacity(/Regular hours:/), 0.9);
    assert.equal(await effectiveOpacity(/Last successful check/), 0.8);
    if (code < 5) {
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

test("HTML held in transit past winter closing cannot trigger either feed", async t => {
  const origin = await serve(t);
  t.mock.timers.setTime(Date.parse("2026-01-15T20:59:59.900Z"));
  // Keep Chromium's native navigation timings. Hold the already-rendered
  // document across 22:00 Madrid time before delivering its first byte.
  const page = await openPage(t, { realClock: true });
  await page.route(origin + "/en", async route => {
    const response = await route.fetch();
    await new Promise(resolve => setTimeout(resolve, 200));
    await route.fulfill({ response });
  });
  const requests = [];
  await page.route(/sigma\.madrid\.es|\/api\/aemet-warnings/, route => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto(origin + "/en");
  await page.getByRole("status").getByRole("heading", { name: "Closed outside regular hours" }).waitFor();
  assert.deepEqual(requests, []);
});
