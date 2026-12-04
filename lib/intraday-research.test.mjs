import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteFromChart, researchSlot } from "./intraday-research.mjs";

test("uses the New York session, including DST, holidays and early closures", () => {
  const slot = (iso) => researchSlot(new Date(iso));
  assert.equal(slot("2026-12-04T12:29:59Z"), null);
  assert.equal(slot("2026-12-04T12:31:01Z").id, "2026-12-04T12:30:00.000Z");
  assert.equal(slot("2026-12-04T14:30:00Z").phase, "regular");
  assert.equal(slot("2026-12-04T21:00:00Z").phase, "post");
  assert.equal(slot("2026-12-05T01:00:59Z").phase, "post");
  assert.equal(slot("2026-12-05T01:01:00Z"), null);
  assert.equal(slot("2026-12-07T01:00:00Z"), null);
  assert.equal(slot("2027-07-06T11:30:00Z").phase, "pre");
  assert.equal(slot("2026-12-25T14:30:00Z"), null);
  assert.equal(slot("2026-11-27T18:00:00Z").phase, "post");
  assert.equal(slot("2026-11-27T22:01:00Z"), null);
  assert.equal(slot("2028-04-14T14:30:00Z"), null);
  assert.equal(slot("2030-04-19T14:30:00Z"), null);
});

test("labels the source session and picks only timestamped prints for that session", () => {
  const epoch = (t) => Date.parse(t) / 1000;
  const chart = {
    meta: {
      symbol: "RTX", currency: "USD", exchangeTimezoneName: "America/New_York", instrumentType: "EQUITY",
      regularMarketPrice: 200, regularMarketTime: epoch("2026-12-04T21:00:00Z"),
      currentTradingPeriod: { regular: { start: epoch("2026-12-04T14:30:00Z"), end: epoch("2026-12-04T21:00:00Z") } },
    },
    timestamp: ["2026-12-04T21:10:00Z", "2026-12-04T21:20:00Z"].map(epoch),
    indicators: { quote: [{ close: [202, 207] }] },
  };
  const now = new Date("2026-12-04T21:16:00Z");
  const slot = researchSlot(now);
  const q = quoteFromChart(chart, "RTX", slot, now);
  assert.equal(q.price, 202);
  assert.equal(q.phase, "post");
  assert.equal(q.ageMinutes, 6);
  assert.ok(Math.abs(q.afterHoursChange - 1) < 0.001);
  assert.equal(quoteFromChart(chart, "AMD", slot, now), null);
});
