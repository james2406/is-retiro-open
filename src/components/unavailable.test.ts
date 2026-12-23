import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getTranslations } from "../i18n";
import { resolveParkHours } from "../utils/parkHours";
import { StatusCard } from "./StatusCard";

const weatherWarnings = {
  hasActiveWarning: false, hasWarningWithin2Hours: false, hasWarningLaterToday: false,
  activeWarningSeverity: null, nextWarningOnset: null, nextWarningSeverity: null, fetchedAt: null,
};

for (const [locale, headline, hours, link] of [
  ["es", "Estado no disponible", "Horario habitual", "Ver web oficial"],
  ["en", "Status unavailable", "Regular hours", "Check official site"],
] as const) {
  test(`${locale}: unavailable HTML announces no status and still provides hours and the official link`, () => {
    const html = renderToStaticMarkup(createElement(StatusCard, {
      data: null, previous: null, t: getTranslations(locale), weatherWarnings,
      parkHours: resolveParkHours(new Date("2026-01-15T12:00:00Z")),
    }));
    assert.match(html, new RegExp(`role="status"[^]*<h1[^>]*>${headline}</h1>`));
    assert.match(html, new RegExp(`${hours}: 06:00 – (22|00):00`));
    assert.match(html, new RegExp(`href="https://www.madrid.es/portales/[^"]+"[^>]*>${link}</a>`));
    assert.doesNotMatch(html, /<time|ABIERTO|CERRADO|OPEN|CLOSED/);
  });
}

test("history reflects the hours at the last successful check even after opening", () => {
  const html = renderToStaticMarkup(createElement(StatusCard, {
    data: null,
    previous: {
      code: 1, status: "open", updated_at: "2026-07-04T03:59:00Z",
      incidents: null, observations: null, source_updated_at: null, message: "",
    },
    parkHours: resolveParkHours(new Date("2026-07-04T04:02:00Z")),
    weatherWarnings,
    t: getTranslations("en"),
  }));
  assert.match(html, /Previous status · CLOSED/);
  assert.match(html, /05:59/);
});
