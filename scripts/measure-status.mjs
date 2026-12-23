// Observe each locale in a fresh browser context with the real clock.
import { launchChromium } from "./chromium.mjs";
import { setTimeout as delay } from "node:timers/promises";

const origin = new URL(process.argv[2]).origin;
const poll = process.argv.includes("--poll");
const browser = await launchChromium();

function log(path, result) {
  console.log(JSON.stringify({ utc: new Date(), path, ...result }));
}

async function visit(path) {
  const page = await browser.newPage({
    storageState: process.env.PLAYWRIGHT_STORAGE_STATE,
    timezoneId: "America/Los_Angeles",
  });
  const errors = [];
  page.on("pageerror", () => errors.push("page error"));
  page.on("console", msg => {
    if (/hydrat|React error/i.test(msg.text())) errors.push("React warning");
  });
  await page.addInitScript(() => {
    window.headings = [];
    new MutationObserver(() => {
      const h1 = document.querySelector("[role=status] h1");
      if (!h1 || !h1.textContent) return;
      if (window.headings.at(-1) !== h1.innerText) window.headings.push(h1.innerText);
      if (!window.first) requestAnimationFrame(() => {
        if (!window.first && h1.getBoundingClientRect().height) {
          window.first = [Math.round(performance.now()), h1.innerText];
        }
      });
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

  const start = Date.now();
  const parkRequestsMs = [];
  const weatherRequestsMs = [];
  page.on("request", req => {
    const { hostname, pathname } = new URL(req.url());
    if (hostname === "sigma.madrid.es") parkRequestsMs.push(Date.now() - start);
    if (pathname === "/api/aemet-warnings") weatherRequestsMs.push(Date.now() - start);
    if (pathname === "/status.json" || pathname === "/api/status") errors.push("Retired URL: " + pathname);
  });
  const response = await page.goto(origin + path, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.first, undefined, { timeout: 10000 });
  await page.locator("[role=status] h1 .requires-js").waitFor({ state: "hidden", timeout: 12000 })
    .catch(() => errors.push("Still checking after 12 seconds"));
  const headers = response.headers();
  const status = page.getByRole("status");
  log(path, {
    http: response.status(), parkRequestsMs, weatherRequestsMs, cc: headers["cache-control"],
    region: headers["x-vercel-id"]?.split("::")[0], errors,
    raw: (await response.text()).match(/<h1[^>]*>(.*?)<\/h1>/)?.[1],
    aria: await status.ariaSnapshot(),
    ...await page.evaluate(() => ({
      ttfb: Math.round(performance.getEntriesByType("navigation")[0].responseStart),
      fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime),
      first: window.first, headings: window.headings,
      checked: document.querySelector("[role=status] time")?.dateTime,
    })),
  });
  if (poll) {
    // Observe a full interval and the response deadline, even overnight when
    // neither service should receive a request.
    await delay(72_000);
    log(path, {
      parkRequestsMs, weatherRequestsMs, errors,
      aria: await status.ariaSnapshot(),
      checked: await status.locator("time").evaluateAll(times => times[0]?.dateTime),
    });
  }
  await page.close();
}

try {
  await Promise.all([visit("/"), visit("/en")]);
} finally {
  await browser.close();
}
