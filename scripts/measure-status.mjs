// Run manually against a deployment. Leave the cache and the browser clock alone.
import { chromium } from "playwright";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const origin = new URL(process.argv[2]).origin;
const poll = process.argv.includes("--poll");
const mac = "/Applications/Chromium.app/Contents/MacOS/Chromium";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (existsSync(mac) ? mac : undefined),
});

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
      if (window.headings.at(-1) !== h1.textContent) window.headings.push(h1.textContent);
      if (!window.first) requestAnimationFrame(() => {
        if (!window.first && h1.getBoundingClientRect().height) {
          window.first = [Math.round(performance.now()), h1.innerText];
        }
      });
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

  const start = Date.now();
  page.on("request", req => {
    const { hostname, pathname } = new URL(req.url());
    if (hostname.endsWith("madrid.es") || pathname === "/status.json") errors.push(hostname + pathname);
    if (pathname === "/api/status") log(path, { statusRequestMs: Date.now() - start });
  });
  const response = await page.goto(origin + path, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.first, undefined, { timeout: 10000 });
  await page.waitForTimeout(500);
  const headers = response.headers();
  const status = page.getByRole("status");
  log(path, {
    http: response.status(), cache: headers["x-vercel-cache"], cc: headers["cache-control"],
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
    const next = await page.waitForResponse(origin + "/api/status", { timeout: 75000 });
    const data = await next.json();
    await page.waitForTimeout(500);
    log(path, {
      poll: next.status(), cache: next.headers()["x-vercel-cache"], updated: data.updated_at,
      aria: await status.ariaSnapshot(), errors,
      checked: await status.locator("time").evaluateAll(times => times[0]?.dateTime),
    });
  }
  await page.close();
}

try {
  if (poll) {
    // Stagger the tabs to see whether the second poll reuses the first reading.
    await Promise.all([visit("/"), delay(3000).then(() => visit("/en"))]);
  } else {
    for (let i = 0; i < 3; i++) {
      await visit("/");
      await visit("/en");
    }
  }
} finally {
  await browser.close();
}
