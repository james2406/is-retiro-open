import assert from "node:assert/strict";
import test from "node:test";
import { resolvePrimaryStatus } from "./primaryStatus";

test("a missing reading remains unavailable during regular and night hours", () => {
  for (const state of ["open", "closed_for_night"] as const) {
    const status = resolvePrimaryStatus(null, state);
    assert.equal(status.mode, "unavailable");
    assert.equal(status.theme.bgColor, "#7F8C8D");
  }
});

test("night closure applies to open and restricted alerts only", () => {
  for (const code of [1, 2, 3, 4, 5, 6] as const) {
    const status = resolvePrimaryStatus(code, "closed_for_night");
    assert.equal(status.mode, code <= 4 ? "night" : "official");
    assert.equal(status.theme.bgColor, code <= 4 ? "#1B2A4A" : "#C0392B");
  }
});

test("the yellow alert still applies as closing approaches", () => {
  const status = resolvePrimaryStatus(3, "closing_soon");
  assert.equal(status.mode, "official");
  assert.equal(status.theme.bgColor, "#F1C40F");
});
