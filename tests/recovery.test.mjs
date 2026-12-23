import assert from "node:assert/strict";
import test from "node:test";
import { answer, parkURL, setHidden, visit } from "./parkPage.mjs";

const deny = route => route.fulfill({ status: 403, headers: { "Access-Control-Allow-Origin": "*" } });

for (const [path, unavailable, previous, shut, opened, checking] of [
  ["/", "Estado no disponible", "Estado anterior", "CERRADO", "ABIERTO", "Comprobando estado…"],
  ["/en", "Status unavailable", "Previous status", "CLOSED", "OPEN", "Checking status…"],
]) {
  test(path + " preserves the verified answer even when its timestamp precedes opening", async t => {
    const start = "2026-07-04T04:00:02Z";
    const { page } = await visit(t, { path, start }, {
      waitForCheck: true,
      onPark: (route, count) => count === 1 ? answer(route, 1, 15) : deny(route),
    });
    const status = page.getByRole("status");
    await status.getByRole("heading", { name: opened, exact: true }).waitFor();
    // Age was already 15 seconds. Focus should now trigger a refresh.
    await page.clock.runFor(45_000);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await status.getByRole("heading", { name: unavailable }).waitFor();
    const history = page.locator("main aside");
    assert.ok((await history.innerText()).includes(previous + " · " + opened));
    assert.equal(await history.locator("time").innerText(), "04/07/2026, 05:59");

    // Sleep through several polls during the outage. Recheck on wake and
    // retain the same history if Madrid is still unavailable.
    const retry = page.waitForResponse(parkURL);
    await page.clock.fastForward(300_000);
    await retry;
    await status.getByRole("heading", { name: unavailable }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.headlines.slice(-3)), [unavailable, checking, unavailable]);
    assert.equal(await history.locator("time").innerText(), "04/07/2026, 05:59");
  });

  test(path + " polls every minute through slow checks and repeated failures in the final hour", async t => {
    const start = "2026-07-04T21:00:00Z";
    const { page, requests } = await visit(t, { path, start }, {
      waitForCheck: true,
      onPark: (route, count) => {
        if (count === 2 || count === 3) return answer(route, 6);
        if (count === 4) return; // Hold the refresh through its deadline.
        if (count === 5) return answer(route, 0);
        if (count === 6) return answer(route, 1);
        return deny(route);
      },
    });
    const status = page.getByRole("status");
    const headline = name => status.getByRole("heading", { name, exact: true }).waitFor();
    async function advance(ms) {
      const response = page.waitForResponse(parkURL);
      await page.clock.runFor(ms);
      await response;
    }
    await headline(unavailable);
    assert.equal(await page.locator("main aside").count(), 0);
    // The initial pageshow can arrive after a fast denial.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow")));
    await advance(60_000);
    await headline(shut);
    assert.equal(await status.locator("time").innerText(), "04/07/2026, 23:01");
    await advance(60_000);
    await status.getByText("04/07/2026, 23:02").waitFor();
    const refresh = page.waitForRequest(parkURL);
    await page.clock.runFor(69_999);
    await refresh;
    await headline(shut);
    assert.equal(await status.locator("time").innerText(), "04/07/2026, 23:02");
    assert.equal(requests.park, 4);
    await page.clock.runFor(1);
    await headline(unavailable);
    for (let failure = 0; failure < 2; failure++) {
      if (failure) await advance(50_000);
      assert.match(await status.innerText(), /06:00 – 00:00/);
      assert.match(await status.getByRole("link").getAttribute("href"), /^https:\/\/www\.madrid\.es\//);
      assert.doesNotMatch(await status.ariaSnapshot(), /OPEN|CLOSED|ABIERTO|CERRADO|23:02/);
      assert.doesNotMatch(await page.locator("main").innerText(), /Estanque|inspec|23:30|15.01.2026/);
      const history = page.locator("main aside");
      assert.ok((await history.innerText()).includes(previous + " · " + shut));
      assert.equal(await history.locator("time").innerText(), "04/07/2026, 23:02");
    }
    await advance(60_000);
    await headline(opened);
    assert.equal(requests.park, 6);
    assert.equal(await page.locator("main aside").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.headlines), [checking, unavailable, shut, unavailable, opened]);
    await page.reload();
    await headline(unavailable);
    assert.equal(await page.locator("main time, main aside").count(), 0);
  });

  test(path + " waits for visibility and coalesces overdue returns while skipping short switches", async t => {
    const start = "2026-07-04T10:00:00Z";
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const { page, requests } = await visit(t, { path, start }, {
      hidden: true,
      onPark: (route, count) => {
        if (count === 1) return answer(route, 1);
        if (count === 2) return release(route);
        return deny(route);
      },
    });
    const status = page.getByRole("status");
    await page.clock.runFor(121_000);
    assert.deepEqual(requests, { park: 0, weather: 0 });
    await setHidden(page, false);
    await status.getByRole("heading", { name: opened }).waitFor();
    await setHidden(page, true);
    await page.clock.runFor(5000);
    await setHidden(page, false);
    await resume(page);
    await setHidden(page, true);
    await page.clock.runFor(180_000);
    assert.deepEqual(requests, { park: 1, weather: 1 });
    await setHidden(page, false);
    await resume(page);
    const route = await held;
    await status.getByRole("heading", { name: checking }).waitFor();
    assert.equal(await page.locator("main time, main aside").count(), 0);
    await deny(route);
    await status.getByRole("heading", { name: unavailable }).waitFor();
    assert.equal(requests.park, 2);
    assert.match(await page.locator("main aside").innerText(), /12:02/);

    // Skip closing and opening entirely. A new failure can't use yesterday's answer.
    await page.clock.setSystemTime(await page.evaluate(() => Date.now()) + 86_400_000);
    const morning = page.waitForResponse(parkURL);
    await resume(page);
    await morning;
    await status.getByRole("heading", { name: unavailable }).waitFor();
    assert.equal(requests.park, 3);
    assert.deepEqual(await page.evaluate(() => window.headlines.slice(-2)), [checking, unavailable]);
    assert.equal(await page.locator("main time, main aside").count(), 0);
  });

  for (const wake of ["timer", "events"]) {
    test(path + " replaces an interrupted refresh on wake via " + wake, async t => {
      const start = "2026-07-04T10:00:00Z";
      let hold;
      const interrupted = new Promise(resolve => { hold = resolve; });
      const { page, requests } = await visit(t, { path, start }, {
        waitForCheck: true,
        onPark: (route, count) => {
          if (count === 1) return answer(route, 6);
          if (count === 2) return hold(route);
          return answer(route, 1);
        },
      });
      const status = page.getByRole("status");
      await status.getByRole("heading", { name: shut }).waitFor();
      await page.clock.runFor(60_000);
      const late = await interrupted;
      if (wake === "timer") await page.clock.fastForward(300_000);
      else {
        await page.clock.setSystemTime(await page.evaluate(() => Date.now()) + 300_000);
        await resume(page);
      }
      await status.getByRole("heading", { name: opened }).waitFor();
      await answer(late, 6);
      await page.clock.runFor(100);
      assert.equal(requests.park, 3);
      assert.deepEqual(await page.evaluate(() => window.headlines), [checking, shut, checking, opened]);
    });
  }

  for (const prior of [false, true]) {
    test(path + " reconnect replaces an interrupted " + (prior ? "refresh" : "startup"), async t => {
      const start = "2026-07-04T10:00:00Z";
      let hold, retry;
      const interrupted = new Promise(resolve => { hold = resolve; });
      const replacement = new Promise(resolve => { retry = resolve; });
      const { page, requests } = await visit(t, { path, start }, {
        onPark: (route, count) => {
          if (prior && count === 1) return answer(route, 6);
          if (count === (prior ? 2 : 1)) return hold(route);
          retry(route);
        },
      });
      const status = page.getByRole("status");
      if (prior) {
        await status.getByRole("heading", { name: shut }).waitFor();
        await page.clock.runFor(60_000);
      }
      const late = await interrupted;
      await page.context().setOffline(true);
      await status.getByRole("heading", { name: unavailable }).waitFor();
      await page.clock.runFor(120_000);
      if (prior) await setHidden(page, true);
      await page.context().setOffline(false);
      if (prior) {
        await page.clock.runFor(1000);
        assert.equal(requests.park, 2);
        await setHidden(page, false);
      }
      await resume(page);
      const route = await replacement;
      assert.equal(await status.getByRole("heading").innerText(), unavailable);
      assert.equal(await page.locator("main aside").count(), prior ? 1 : 0);
      await answer(route, 1);
      await status.getByRole("heading", { name: opened }).waitFor();
      await answer(late, 6);
      await page.clock.runFor(100);
      assert.equal(await status.getByRole("heading").innerText(), opened);
      assert.equal(await page.locator("main aside").count(), 0);
      assert.equal(requests.park, prior ? 3 : 2);
    });
  }
}

function resume(page) {
  return page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    for (const name of ["focus", "online", "pageshow"]) window.dispatchEvent(new Event(name));
  });
}

test("reconnecting after device sleep shows checking and restores history if the retry fails", async t => {
  const start = "2026-07-04T10:00:00Z";
  let hold;
  const retry = new Promise(resolve => { hold = resolve; });
  const { page, requests } = await visit(t, { path: "/en", start }, {
    onPark: (route, count) => count === 1 ? answer(route, 6) : hold(route),
  });
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "CLOSED" }).waitFor();
  await page.context().setOffline(true);
  await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
  await page.clock.setSystemTime(await page.evaluate(() => Date.now()) + 600_000);
  await page.context().setOffline(false);
  const route = await retry;
  await status.getByRole("heading", { name: "Checking status…" }).waitFor();
  assert.equal(await page.locator("main time, main aside").count(), 0);
  await deny(route);
  await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
  const history = page.locator("main aside");
  assert.match(await history.innerText(), /Previous status · CLOSED/);
  assert.equal(await history.locator("time").innerText(), "04/07/2026, 12:00");
  assert.equal(requests.park, 2);
});

test("an older cached alert cannot replace a newer check after a brief disconnection", async t => {
  const start = "2026-07-04T08:01:00Z";
  const { page } = await visit(t, { path: "/en", start }, {
    onPark: (route, count) => {
      if (count === 1) return answer(route, 6);
      return answer(route, 1, 30);
    },
  });
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "CLOSED" }).waitFor();
  await page.context().setOffline(true);
  await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
  await page.clock.runFor(5000);
  const retry = page.waitForEvent("requestfinished", req => parkURL.test(req.url()));
  await page.context().setOffline(false);
  await retry;
  await page.clock.runFor(100);
  assert.equal(await status.getByRole("heading").innerText(), "Status unavailable");
  const history = page.locator("main aside");
  assert.match(await history.innerText(), /Previous status · CLOSED/);
  assert.equal(await history.locator("time").getAttribute("datetime"), "2026-07-04T08:01:00.000Z");

  await page.clock.runFor(59_900);
  await status.getByRole("heading", { name: "OPEN" }).waitFor();
  assert.equal(await status.locator("time").getAttribute("datetime"), "2026-07-04T08:01:35.000Z");
  assert.equal(await history.count(), 0);
});

async function reconnectWithAdvisory(page, weatherResponse) {
  const status = page.getByRole("status");
  await Promise.all([page.context().setOffline(false), weatherResponse]);
  await status.getByRole("heading", { name: "OPEN" }).waitFor();
  await page.clock.runFor(100);
  await status.getByText(/Active warning/).waitFor();
}

test("a tab offline at hydration checks AEMET as soon as it reconnects", async t => {
  const { page, requests } = await visit(t, { path: "/en", start: "2026-07-04T10:00:00Z" }, {
    offlineAtHydration: true,
    onPark: route => answer(route, 1),
    onWeather: route => route.fulfill({ json: { hasActiveWarning: true } }),
  });
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
  assert.deepEqual(requests, { park: 0, weather: 0 });

  const weather = page.waitForEvent("requestfinished", req => req.url().endsWith("/api/aemet-warnings"));
  await reconnectWithAdvisory(page, weather);
  assert.deepEqual(requests, { park: 1, weather: 1 });
});

test("an offline weather interval cannot clear an active advisory", async t => {
  const { page, requests } = await visit(t, { path: "/en", start: "2026-07-04T10:00:00Z" }, {
    onPark: route => answer(route, 1),
    onWeather: (route, count) => count === 1
      ? route.fulfill({ json: { hasActiveWarning: true } })
      : route.fulfill({ status: 503 }),
  });
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "OPEN" }).waitFor();
  await page.clock.runFor(100);
  await status.getByText(/Active warning/).waitFor();
  await page.context().setOffline(true);
  await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
  await page.clock.runFor(121_000);
  assert.deepEqual(requests, { park: 1, weather: 1 });
  await reconnectWithAdvisory(page);
});

test("delivery uncertainty cannot make an expired Madrid Date look fresh", async t => {
  const { page } = await visit(t, { path: "/en", start: "2026-07-04T10:00:00Z" }, {
    sleepMs: 5000,
    onPark: route => route.fulfill({
      headers: {
        "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Date",
        "Cache-Control": "no-store", Date: "Sat, 04 Jul 2026 09:59:03 GMT",
      },
      json: { features: [{ attributes: { ZONA_VERDE: "Retiro", ALERTA_DESCRIPCION: 1 } }] },
    }),
  });
  const status = page.getByRole("status");
  await status.getByRole("heading", { name: "Status unavailable" }).waitFor();
  assert.equal(await page.locator("main time").count(), 0);
});
