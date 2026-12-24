import test from "node:test";
import assert from "node:assert/strict";
import { sunUp } from "../src/pages/sky";

test("the sun rises and sets in Kansas City when the almanac says", () => {
  const up = (iso: string) => sunUp(Date.parse(iso), 39.0997, -94.5786);
  // Dec 24: 7:35 AM to 5:00 PM. Jun 21: 5:53 AM to 8:48 PM.
  assert.deepEqual(["2026-12-24T07:27-06:00", "2026-12-24T07:43-06:00", "2026-12-24T16:52-06:00", "2026-12-24T17:08-06:00"].map(up), [false, true, true, false]);
  assert.deepEqual(["2026-06-21T05:45-05:00", "2026-06-21T06:01-05:00", "2026-06-21T20:40-05:00", "2026-06-21T20:56-05:00"].map(up), [false, true, true, false]);
});
