import assert from "node:assert/strict";
import { observeHeadlines } from "./headlines.mjs";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before } from "node:test";
import { launchChromium } from "../scripts/chromium.mjs";
import es from "../api/es.mjs";
import en from "../api/en.mjs";

export const parkURL = /^https:\/\/sigma\.madrid\.es\//;
let browser;
before(async () => { browser = await launchChromium(); });
after(async () => browser?.close());

export async function visit(t, { path, start }, {
  javaScriptEnabled = true, hidden = false, offlineAtHydration = false,
  deliveryMs = 0, sleepMs = 0, onPark, onWeather, waitForCheck = false,
} = {}) {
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
    if (hidden) await page.addInitScript(changeVisibility, true);
    await page.addInitScript(observeHeadlines);
  }
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (["/api/status", "/status.json"].includes(url.pathname)) {
      errors.push("Legacy park request: " + url.pathname);
      return route.abort();
    }
    if (url.hostname === "sigma.madrid.es") {
      requests.park++;
      if (onPark) return onPark(route, requests.park);
      return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    if (url.pathname === "/api/aemet-warnings") {
      requests.weather++;
      if (onWeather) return onWeather(route, requests.weather);
      return route.fulfill({ json: { hasActiveWarning: false } });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === path) return route.continue();
    if (url.pathname.startsWith("/_vercel/")) return route.fulfill({ body: "" });
    return route.fulfill({ path: "dist" + url.pathname });
  });
  if (offlineAtHydration) {
    await page.route("**/assets/*.js", async route => {
      await page.context().setOffline(true);
      await route.fallback();
    }, { times: 1 });
  }
  if (deliveryMs || sleepMs) {
    // Hold a parser-blocking resource so the server-rendered page ages
    // before its inline time reference can run.
    await page.route("**/assets/*.css", async route => {
      if (deliveryMs) await page.clock.runFor(deliveryMs);
      if (sleepMs) await page.clock.setSystemTime(await page.evaluate(() => Date.now()) + sleepMs);
      await route.fallback();
    }, { times: 1 });
  }
  const first = waitForCheck && page.waitForResponse(parkURL);
  await page.goto(origin + path);
  await first;
  if (javaScriptEnabled) await page.locator("iframe").waitFor({ state: "attached" });
  assert.equal(renderer.mock.callCount(), 0, "renderer requests");
  return { page, requests };
}

function changeVisibility(hidden) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
}

export function setHidden(page, hidden) {
  return page.evaluate(changeVisibility, hidden);
}

export function answer(route, code, age = 0) {
  const details = code === 6 ? {
    FECHA_INCIDENCIA: "15/01/2026", HORARIO_INCIDENCIA: "De 20:00H a 23:30H",
    PREVISION_APERTURA: 1, OBSERVACIONES: "Estanque cerrado",
  } : {};
  const data = {
    features: [{ attributes: { ZONA_VERDE: "El Retiro", ALERTA_DESCRIPCION: code, ...details } }],
  };
  return route.fulfill({
    json: data,
    headers: {
      "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store",
      Age: String(age), "Access-Control-Expose-Headers": "Age",
    },
  });
}
