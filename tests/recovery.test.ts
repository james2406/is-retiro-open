import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { Browser, Route } from "playwright";
import { launchChromium } from "../scripts/chromium.mjs";
import { build } from "vite";

let browser: Browser;
let script: string;

before(async () => {
  const bundle = await build({
    configFile: false,
    logLevel: "error",
    build: { write: false, rollupOptions: { input: "tests/recovery.tsx" } },
  });
  assert.ok(!Array.isArray(bundle) && "output" in bundle);
  script = bundle.output[0].code;
  browser = await launchChromium();
});
after(async () => browser?.close());

const closed = {
  status: "closed", code: 6, message: "Estado actual del parque",
  incidents: "De 10:00H a 13:30H", observations: "Acceso al estanque cerrado",
  source_updated_at: "03/07/2026", reopening_guidance: 2,
  updated_at: "2026-07-04T10:01:00.000Z",
};
const open = {
  status: "open", code: 1, message: closed.message, incidents: null, observations: null,
  source_updated_at: null, updated_at: "2026-07-04T10:04:00.000Z",
};

async function recoveryPage(t: test.TestContext, onCheck: (route: Route) => Promise<void> | void) {
  const page = await browser.newPage({ timezoneId: "America/Los_Angeles" });
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  await page.clock.install({ time: new Date("2026-07-04T10:00:00Z") });
  const direct: string[] = [];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname.endsWith("madrid.es")) direct.push(url.href);
    if (url.pathname === "/api/status") return onCheck(route);
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
    if (route.request().isNavigationRequest() && route.request().frame() === page.mainFrame()) {
      return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
    }
    return route.abort();
  });
  return { page, direct };
}

for (const [locale, unavailable, previous, shut, opened, link, hours] of [
  ["es", "Estado no disponible", "Estado anterior", "CERRADO", "ABIERTO", "Ver web oficial", "Horario habitual"],
  ["en", "Status unavailable", "Previous status", "CLOSED", "OPEN", "Check official site", "Regular hours"],
]) {
  test(`${locale}: checks recover and preserve history during outages`, async t => {
    let checks = 0;
    const { page, direct } = await recoveryPage(t, route => {
      checks++;
      if (checks === 1) return route.fulfill({ status: 502 });
      if (checks === 2) return route.fulfill({ json: closed });
      if (checks === 3 && locale === "en") return; // Hold the poll until the browser's real deadline.
      if (checks === 3) return route.fulfill({ status: 502 });
      if (checks === 4) return route.fulfill({ body: "bad JSON" });
      if (checks === 5) return route.fulfill({ json: open });
      if (checks === 6) return route.fulfill({ json: { ...closed, updated_at: "2026-07-04T10:04:30Z" } });
      if (checks === 7) return route.fulfill({ json: { ...open, updated_at: "2026-07-04T10:05:40Z" } });
      return route.fulfill({ json: { ...open, code: 0 } });
    });
    const status = page.getByRole("status");
    const headline = (name: string) => status.getByRole("heading", { name, exact: true }).waitFor();
    async function minute() {
      const response = page.waitForResponse("**/api/status");
      await page.clock.fastForward(61_000);
      await response;
    }
    await page.goto(`http://localhost/${locale === "en" ? "en" : ""}`);
    await headline(unavailable);
    assert.equal(checks, 1);
    assert.equal(await page.getByText(previous, { exact: false }).count(), 0);

    await minute();
    await headline(shut);
    assert.match(await status.innerText(), /estanque/);
    if (locale === "en") {
      const canceled = page.waitForEvent("requestfailed", {
        predicate: request => request.url().endsWith("/api/status"), timeout: 12_000,
      });
      await page.clock.fastForward(61_000);
      await canceled;
    } else {
      await minute();
    }
    await headline(unavailable);
    for (let failure = 0; failure < 2; failure++) {
      if (failure) await minute();
      assert.match(await status.innerText(), new RegExp(`${hours}: 06:00 – 00:00`));
      assert.doesNotMatch(await status.innerText(), /OPEN|CLOSED|ABIERTO|CERRADO/);
      assert.doesNotMatch(await page.locator("main").innerText(), /13:30|03.07.2026|estanque|reopening|reapertura/);
      assert.ok(await page.getByRole("link", { name: link }).isVisible());
      assert.equal(await page.evaluate(() => document.body.style.backgroundColor), "rgb(127, 140, 141)");
      const history = page.getByText(previous, { exact: false });
      assert.match(await history.innerText(), new RegExp(shut, "i"));
      assert.match(await page.locator("main time").innerText(), /12:01/);
      assert.equal(await page.locator("main time").getAttribute("datetime"), closed.updated_at);
    }
    await minute();
    await headline(opened);
    assert.equal(await page.getByText(previous, { exact: false }).count(), 0);
    assert.equal(checks, 5);
    await page.context().setOffline(true);
    await headline(unavailable);
    assert.doesNotMatch(await status.innerText(), /OPEN|ABIERTO/);
    assert.match(await page.getByText(previous, { exact: false }).innerText(), new RegExp(opened, "i"));
    assert.equal(await page.locator("main time").getAttribute("datetime"), open.updated_at);
    await page.clock.fastForward(61_000);
    assert.equal(checks, 5);
    await page.context().setOffline(false);
    await headline(shut);
    assert.equal(checks, 6);
    // The returned reading was already 35 seconds old when it reached the tab.
    await page.clock.fastForward(30_000);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await headline(opened);
    assert.equal(checks, 7);
    await page.clock.fastForward(61_000);
    await headline(unavailable);
    assert.equal(checks, 8);
    assert.deepEqual(direct, []);
  });
}

for (const prior of [false, true]) {
  test(`reconnect replaces an outstanding ${prior ? "poll" : "initial check"}`, async t => {
    let checks = 0;
    let hold!: (route: Route) => void;
    const held = new Promise<Route>(resolve => { hold = resolve; });
    const { page } = await recoveryPage(t, route => {
      checks++;
      if (prior && checks === 1) return route.fulfill({ json: closed });
      if (checks === (prior ? 2 : 1)) return hold(route);
      return route.fulfill({ json: open });
    });
    const status = page.getByRole("status");
    await page.goto("http://localhost/en");
    if (prior) {
      await status.getByRole("heading", { name: "CLOSED" }).waitFor();
      await page.clock.fastForward(61_000);
    }
    const outstanding = await held;
    await page.context().setOffline(true);
    await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
    await page.context().setOffline(false);
    await status.getByRole("heading", { name: "OPEN" }).waitFor();
    await outstanding.fulfill({ json: closed });
    await page.clock.runFor(100);
    assert.equal(await status.getByRole("heading").innerText(), "OPEN");
    assert.equal(checks, prior ? 3 : 2);
  });
}
