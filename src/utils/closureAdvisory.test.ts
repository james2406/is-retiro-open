import assert from "node:assert/strict";
import test from "node:test";
import type { WeatherWarningSignal } from "../types";
import { resolveClosureAdvisory } from "./closureAdvisory";

function makeSignal(overrides: Partial<WeatherWarningSignal> = {}): WeatherWarningSignal {
  return {
    hasActiveWarning: false,
    hasWarningWithin2Hours: false,
    hasWarningLaterToday: false,
    activeWarningSeverity: null,
    nextWarningOnset: null,
    nextWarningSeverity: null,
    fetchedAt: "2026-02-05T12:00:00.000Z",
    ...overrides,
  };
}

test("closed codes suppress predictive advisories", () => {
  const advisory = resolveClosureAdvisory(6, makeSignal({ hasActiveWarning: true }));
  assert.equal(advisory.state, "none");

  const advisory5 = resolveClosureAdvisory(5, makeSignal({ hasActiveWarning: true }));
  assert.equal(advisory5.state, "none");
});

test("active warning becomes likely_closed_now", () => {
  const advisory = resolveClosureAdvisory(
    1,
    makeSignal({ hasActiveWarning: true, nextWarningOnset: "2026-02-05T11:00:00.000Z" })
  );

  assert.equal(advisory.state, "likely_closed_now");
});

test("upcoming warning inside 2 hours becomes warning_soon", () => {
  const advisory = resolveClosureAdvisory(
    1,
    makeSignal({ hasWarningWithin2Hours: true, nextWarningOnset: "2026-02-05T12:20:00.000Z" })
  );

  assert.equal(advisory.state, "warning_soon");
});

test("later warning today becomes closing_later_today", () => {
  const advisory = resolveClosureAdvisory(
    1,
    makeSignal({ hasWarningLaterToday: true, nextWarningOnset: "2026-02-05T19:00:00.000Z" })
  );

  assert.equal(advisory.state, "closing_later_today");
});

test("active warning has priority over upcoming signals", () => {
  const advisory = resolveClosureAdvisory(
    1,
    makeSignal({
      hasActiveWarning: true,
      hasWarningWithin2Hours: true,
      hasWarningLaterToday: true,
    })
  );

  assert.equal(advisory.state, "likely_closed_now");
});

test("weather simulations are limited to non-cacheable development and preview checks", async () => {
  const { default: handler } = await import("../../api/aemet-warnings");
  const original = process.env;
  try {
    for (const env of ["preview", "development", "production"]) {
      process.env = { ...original, VERCEL_ENV: env, AEMET_API_KEY: "" };
      const headers = new Headers();
      let status = 0;
      const response = {
        setHeader: (name: string, value: string) => headers.set(name, value),
        status(code: number) { status = code; return this; },
        json() {},
      };
      await handler(
        { method: "GET", query: { mock: "true", warning: "true" } } as unknown as Parameters<typeof handler>[0],
        response as unknown as Parameters<typeof handler>[1],
      );
      assert.equal(status, env === "production" ? 503 : 200);
      assert.equal(headers.get("cache-control"), "no-store");
    }
  } finally {
    process.env = original;
  }
});
