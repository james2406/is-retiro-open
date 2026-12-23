import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test, { after, before } from "node:test";
import { launchChromium } from "../scripts/chromium.mjs";
import es from "../api/es.mjs";
import en from "../api/en.mjs";

const parkURL = /sigma\.madrid\.es|api\/status/;
let browser;
before(async () => { browser = await launchChromium(); });
after(async () => browser?.close());

const winter = {
  path: "/", night: "Cerrado por horario", hours: "Horario habitual: 06:00 – 22:00",
  start: "2026-01-15T21:00:00Z", dawn: "2026-01-16T04:59:59Z",
};
const summer = {
  path: "/en", night: "Closed outside regular hours", hours: "Regular hours: 06:00 – 00:00",
  start: "2026-07-15T22:00:00Z", dawn: "2026-07-16T03:59:59Z",
};

async function visit(t, { path, start }, { javaScriptEnabled = true, onPark, waitForCheck = false } = {}) {
  const now = Date.parse(start);
  t.mock.timers.enable({ apis: ["Date"], now });
  const renderer = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const server = createServer(path === "/" ? es : en);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const page = await browser.newPage({ javaScriptEnabled, timezoneId: "America/Los_Angeles" });
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const requests = { park: 0, weather: 0 };
  if (javaScriptEnabled) {
    // The device reads twelve hours ahead and the visitor is in California.
    const device = now + 12 * 60 * 60 * 1000;
    await page.clock.install({ time: device - 1000 });
    await page.clock.pauseAt(device);
    await page.addInitScript(() => {
      window.headlines = [];
      new MutationObserver(() => {
        const heading = document.querySelector('[role="status"] h1')?.textContent;
        if (heading && heading !== window.headlines.at(-1)) window.headlines.push(heading);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
  }
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "sigma.madrid.es" || ["/api/status", "/status.json"].includes(url.pathname)) {
      requests.park++;
      if (onPark) return onPark(route, requests.park);
      return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    if (url.pathname === "/api/aemet-warnings") {
      requests.weather++;
      return route.fulfill({ status: 503 });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === path) return route.continue();
    if (url.pathname.startsWith("/_vercel/")) return route.fulfill({ body: "" });
    return route.fulfill({ path: "dist" + url.pathname });
  });
  const first = waitForCheck && page.waitForResponse(parkURL);
  await page.goto(origin + path);
  await first;
  if (javaScriptEnabled) await page.locator("iframe").waitFor({ state: "attached" });
  return { page, requests, rendererRequests: renderer.mock.callCount() };
}

async function assertClosed(page, { night, hours }) {
  const status = page.getByRole("status");
  assert.equal(await status.getAttribute("aria-live"), "polite");
  await status.getByRole("heading", { name: night, exact: true }).waitFor();
  assert.ok((await status.innerText()).includes(hours));
  assert.match(await page.locator('main a[href^="https://www.madrid.es/"]').getAttribute("href"), /Estado-de-cierre/);
  assert.doesNotMatch(await page.locator("main").innerText(), /Abre a|Opens at|unavailable|no disponible/);
}

async function setHidden(page, hidden) {
  await page.evaluate(hidden => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

for (const season of [winter, summer]) {
  test(season.path + " serves scheduled closure at closing without JavaScript or upstream access", async t => {
    const { page, rendererRequests } = await visit(t, season, { javaScriptEnabled: false });
    assert.equal(rendererRequests, 0);
    await assertClosed(page, season);
  });

  test(season.path + " keeps the scheduled answer through hydration, focus and reconnection", async t => {
    const { page, requests, rendererRequests } = await visit(t, season);
    assert.equal(rendererRequests, 0);
    await page.clock.runFor(121_000);
    await page.context().setOffline(true);
    await page.context().setOffline(false);
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await page.clock.runFor(1000);
    await assertClosed(page, season);
    assert.deepEqual(await page.evaluate(() => window.headlines), [season.night]);
    assert.deepEqual(requests, { park: 0, weather: 0 });
  });

  for (const hidden of [false, true]) {
    test(season.path + " starts one park and weather check " + (hidden ? "on return after opening" : "at 06:00"), async t => {
      let hold;
      const firstCheck = new Promise(resolve => { hold = resolve; });
      const { page, requests, rendererRequests } = await visit(t, { ...season, start: season.dawn }, {
        onPark: route => hold(route),
      });
      assert.equal(rendererRequests, 0);
      if (hidden) await setHidden(page, true);
      await page.clock.runFor(999);
      await assertClosed(page, season);
      assert.deepEqual(requests, { park: 0, weather: 0 });

      const weather = page.waitForRequest("**/api/aemet-warnings");
      await page.clock.runFor(1);
      if (hidden) {
        await page.clock.runFor(61_000);
        assert.deepEqual(requests, { park: 0, weather: 0 });
        await setHidden(page, false);
      }
      const [route] = await Promise.all([firstCheck, weather]);
      const finished = page.waitForEvent("requestfinished", req => req === route.request());
      await answer(route, 6, Date.parse(season.dawn) + (hidden ? 62_000 : 1000));
      await finished;
      await page.clock.runFor(100);
      await page.getByText("Estanque cerrado").waitFor();
      assert.equal(await page.getByRole("status").getByRole("heading").innerText(), season === winter ? "CERRADO" : "CLOSED");
      assert.deepEqual(requests, { park: 1, weather: 1 });
    });
  }
}

for (const [season, start, hoursAfterMidnight] of [
  [winter, "2026-03-31T19:58:00Z", "Horario habitual: 06:00 – 00:00"],
  [summer, "2026-09-30T21:58:00Z", "Regular hours: 06:00 – 22:00"],
]) {
  test(season.path + " checks until closing and switches season at midnight", async t => {
    const { page, requests } = await visit(t, { ...season, start }, { waitForCheck: true });
    const poll = page.waitForResponse(parkURL);
    await page.clock.runFor(60_000);
    await poll;
    assert.deepEqual(requests, { park: 2, weather: 1 });
    assert.ok((await page.getByRole("status").innerText()).includes(season.hours));
    await page.clock.runFor(60_000);
    if (season === winter) {
      await assertClosed(page, season);
      await page.clock.fastForward(2 * 60 * 60 * 1000);
    }
    await assertClosed(page, { ...season, hours: hoursAfterMidnight });
    assert.deepEqual(requests, { park: 2, weather: 1 });
  });
}

test("focus after a device sleep applies the schedule before either service resumes", async t => {
  const { page, requests } = await visit(t, { ...winter, start: "2026-01-15T20:30:00Z" }, { waitForCheck: true });
  const device = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(device + 60 * 60 * 1000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await assertClosed(page, winter);
  assert.deepEqual(requests, { park: 1, weather: 1 });
});

function answer(route, code, checkedAt) {
  const details = code === 6 ? {
    FECHA_INCIDENCIA: "15/01/2026", HORARIO_INCIDENCIA: "De 20:00H a 23:30H",
    PREVISION_APERTURA: 1, OBSERVACIONES: "Estanque cerrado",
  } : {};
  const data = {
    features: [{ attributes: { ZONA_VERDE: "El Retiro", ALERTA_DESCRIPCION: code, ...details } }],
  };
  if (route.request().url().endsWith("/api/status")) {
    return route.fulfill({ json: {
      code, status: code === 6 ? "closed" : "open", message: "",
      updated_at: new Date(checkedAt).toISOString(),
      incidents: details.HORARIO_INCIDENCIA ?? null, observations: details.OBSERVACIONES ?? null,
      source_updated_at: details.FECHA_INCIDENCIA ?? null, reopening_guidance: details.PREVISION_APERTURA,
    } });
  }
  return route.fulfill({
    json: data,
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", Date: new Date(checkedAt).toUTCString() },
  });
}

for (const [season, lateSuccess] of [[winter, true], [summer, false]]) {
  test(season.path + " removes a red alert and ignores a late " + (lateSuccess ? "success" : "failure"), async t => {
    const closing = Date.parse(season.start);
    const start = new Date(closing - 62_000).toISOString();
    let hold;
    const delayed = new Promise(resolve => { hold = resolve; });
    const { page, requests } = await visit(t, { ...season, start }, {
      waitForCheck: true,
      onPark: (route, count) => count === 1 ? answer(route, 6, start) : hold(route),
    });
    await page.clock.runFor(100);
    await page.getByText("Estanque cerrado").waitFor();
    const poll = page.waitForRequest(parkURL);
    await page.clock.runFor(60_000);
    await poll;
    const route = await delayed;
    assert.equal(requests.park, 2);
    await page.clock.runFor(1900);
    await assertClosed(page, season);
    if (lateSuccess) await answer(route, 1, closing);
    else await route.fulfill({ status: 503 });
    await page.clock.runFor(120_000);
    await assertClosed(page, season);
    assert.equal(await page.locator("main time, main aside").count(), 0);
    assert.doesNotMatch(await page.locator("main").innerText(), /Estanque|inspec|23:30|15.01.2026/);
    assert.deepEqual(requests, { park: 2, weather: 1 });

    const morning = page.waitForRequest(parkURL);
    await page.clock.fastForward((season === winter ? 8 : 6) * 60 * 60 * 1000 - 120_000);
    await morning;
    assert.equal(await page.locator("main time, main aside").count(), 0);
    assert.doesNotMatch(await page.locator("main").innerText(), /Estanque|inspec|23:30|15.01.2026/);
  });
}

test("closing clears history after a failed final refresh", async t => {
  const start = "2026-07-15T21:58:50Z";
  const { page } = await visit(t, { ...summer, start }, {
    waitForCheck: true,
    onPark: (route, count) => count === 1 ? answer(route, 6, start) : route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } }),
  });
  await page.clock.runFor(100);
  await page.getByText("Estanque cerrado").waitFor();
  const failed = page.waitForResponse(parkURL);
  await page.clock.runFor(60_000);
  await failed;
  await page.clock.runFor(100);
  await page.getByText(/Previous status/).waitFor();
  await page.clock.runFor(9800);
  await assertClosed(page, summer);
  assert.equal(await page.locator("main time, main aside").count(), 0);
});
