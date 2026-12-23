import assert from "node:assert/strict";
import test from "node:test";
import { answer, parkURL, setHidden, visit } from "./parkPage.mjs";

const winter = {
  path: "/", night: "Cerrado por horario", hours: "Horario habitual: 06:00 – 22:00",
  start: "2026-01-15T21:00:00Z", dawn: "2026-01-16T04:59:59Z",
};
const summer = {
  path: "/en", night: "Closed outside regular hours", hours: "Regular hours: 06:00 – 00:00",
  start: "2026-07-15T22:00:00Z", dawn: "2026-07-16T03:59:59Z",
};

async function assertClosed(page, { night, hours }) {
  const status = page.getByRole("status");
  assert.equal(await status.getAttribute("aria-live"), "polite");
  await status.getByRole("heading", { name: night, exact: true }).waitFor();
  assert.ok((await status.innerText()).includes(hours));
  assert.match(await page.locator('main a[href^="https://www.madrid.es/"]').getAttribute("href"), /Estado-de-cierre/);
  assert.doesNotMatch(await page.locator("main").innerText(), /Abre a|Opens at|unavailable|no disponible/);
}

for (const season of [winter, summer]) {
  test(season.path + " serves scheduled closure at closing without JavaScript or upstream access", async t => {
    const { page } = await visit(t, season, { javaScriptEnabled: false });
    await assertClosed(page, season);
  });

  test(season.path + " keeps the scheduled answer through hydration, focus and reconnection", async t => {
    const { page, requests } = await visit(t, season);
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
      const { page, requests } = await visit(t, { ...season, start: season.dawn }, {
        onPark: route => hold(route),
      });
      if (hidden) await setHidden(page, true);
      await page.clock.runFor(999);
      await assertClosed(page, season);
      assert.deepEqual(requests, { park: 0, weather: 0 });

      const park = page.waitForRequest(parkURL);
      const weather = page.waitForRequest("**/api/aemet-warnings");
      await page.clock.runFor(1);
      if (hidden) {
        await page.clock.runFor(61_000);
        assert.deepEqual(requests, { park: 0, weather: 0 });
        await setHidden(page, false);
      }
      const [route] = await Promise.all([firstCheck, weather, park]);
      const checking = season === winter ? "Comprobando estado…" : "Checking status…";
      await page.getByRole("status").getByRole("heading", { name: checking, exact: true }).waitFor();
      const finished = page.waitForEvent("requestfinished", req => req === route.request());
      await answer(route, 6);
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

for (const [season, lateSuccess] of [[winter, true], [summer, false]]) {
  test(season.path + " removes a red alert and ignores a late " + (lateSuccess ? "success" : "failure"), async t => {
    const closing = Date.parse(season.start);
    const start = new Date(closing - 62_000).toISOString();
    let hold;
    const delayed = new Promise(resolve => { hold = resolve; });
    const { page, requests } = await visit(t, { ...season, start }, {
      waitForCheck: true,
      onPark: (route, count) => count === 1 ? answer(route, 6) : hold(route),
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
    if (lateSuccess) await answer(route, 1);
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
    onPark: (route, count) => count === 1 ? answer(route, 6) : route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } }),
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

async function holdFinalRefresh(t) {
  const start = "2026-07-15T21:58:58Z";
  let hold;
  const delayed = new Promise(resolve => { hold = resolve; });
  const { page, requests } = await visit(t, { ...summer, start }, {
    onPark: (route, count) => {
      if (count === 1) return answer(route, 6);
      if (count === 2) return hold(route);
      return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } });
    },
  });
  await page.getByText("Estanque cerrado").waitFor();
  await page.clock.runFor(60_000);
  const route = await delayed;
  return { page, requests, route };
}

for (const outcome of ["success", "failure", "disconnection"]) {
  test("a late " + outcome + " applies closing before suspended timers run", async t => {
    const { page, requests, route } = await holdFinalRefresh(t);
    await page.clock.setSystemTime(await page.evaluate(() => Date.now()) + 5000);
    if (outcome === "disconnection") await page.context().setOffline(true);
    if (outcome === "failure") await route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" } });
    else await answer(route, 1);

    await assertClosed(page, summer);
    assert.deepEqual(await page.evaluate(() => window.headlines), ["Checking status…", "CLOSED", summer.night]);
    assert.equal(await page.locator("main time, main aside").count(), 0);
    assert.deepEqual(requests, { park: 2, weather: 1 });
  });
}

test("a reply after sleeping through closing and opening triggers a new check without history", async t => {
  const { page, requests, route } = await holdFinalRefresh(t);
  await page.clock.setSystemTime(await page.evaluate(() => Date.now()) + 7 * 60 * 60 * 1000);
  await answer(route, 1);
  await page.getByRole("status").getByRole("heading", { name: "Status unavailable" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.headlines),
    ["Checking status…", "CLOSED", "Checking status…", "Status unavailable"]);
  assert.equal(await page.locator("main time, main aside").count(), 0);
  assert.equal(requests.park, 3);
});

for (const season of [winter, summer]) {
  test(season.path + " skips both checks when page delivery crosses closing", async t => {
    const start = new Date(Date.parse(season.start) - 2000).toISOString();
    const { page, requests } = await visit(t, { ...season, start }, {
      deliveryMs: 5000, onPark: route => answer(route, 1),
    });
    await page.clock.runFor(100);
    assert.deepEqual(requests, { park: 0, weather: 0 });
    await assertClosed(page, season);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.clock.runFor(60_000);
    assert.deepEqual(requests, { park: 0, weather: 0 });
  });
}

test("delivery time counts towards the closing timer while the tab stays open", async t => {
  const start = "2026-07-15T21:59:50Z";
  const { page, requests } = await visit(t, { ...summer, start }, {
    deliveryMs: 5000, onPark: route => answer(route, 1),
  });
  await page.getByRole("heading", { name: "OPEN", exact: true }).waitFor();
  await page.clock.runFor(5000);
  await assertClosed(page, summer);
  assert.deepEqual(requests, { park: 1, weather: 1 });
});

test("a slow navigation cannot start park or weather checks before opening", async t => {
  const start = "2026-01-16T04:59:50Z";
  const { page, requests } = await visit(t, { ...winter, start }, { deliveryMs: 5000 });
  await page.clock.runFor(4900);
  await assertClosed(page, winter);
  assert.deepEqual(requests, { park: 0, weather: 0 });
});

test("sleep before the inline script runs counts towards closing", async t => {
  const start = "2026-01-15T20:59:58Z";
  const { page, requests } = await visit(t, { ...winter, start }, {
    sleepMs: 5000, onPark: route => answer(route, 1),
  });
  await page.clock.runFor(100);
  assert.deepEqual(requests, { park: 0, weather: 0 });
  await assertClosed(page, winter);
});
