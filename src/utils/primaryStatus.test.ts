import assert from "node:assert/strict";
import test from "node:test";
import { resolvePrimaryStatus } from "./primaryStatus";

test("a missing daytime reading is unavailable", () => {
  const status = resolvePrimaryStatus(null, "open");
  assert.equal(status.variant, "unavailable");
  assert.equal(status.theme.bgColor, "#7F8C8D");
});

test("scheduled closure applies regardless of the last alert", () => {
  for (const code of [null, 1, 2, 3, 4, 5, 6] as const) {
    const status = resolvePrimaryStatus(code, "closed_for_night");
    assert.equal(status.variant, "night");
    assert.equal(status.theme.bgColor, "#1B2A4A");
  }
});

test("the yellow alert still applies as closing approaches", () => {
  const status = resolvePrimaryStatus(3, "closing_soon");
  assert.equal(status.variant, 3);
  assert.equal(status.theme.bgColor, "#F1C40F");
});
