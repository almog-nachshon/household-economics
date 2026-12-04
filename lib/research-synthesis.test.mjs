import assert from "node:assert/strict";
import { test } from "node:test";
import { compareResearch, pairVersion, reviewRecord, sourceKey } from "./research-synthesis.mjs";

const now = new Date("2026-12-04T16:00:00Z");
const item = (verdict, urls) => ({
  symbol: "ANET", verdict, score: verdict === "buy" ? 0.8 : -0.5, confidence: 4, asOf: now, summary: "Test",
  reasons: "[]", components: "{}", sources: JSON.stringify(urls.map((url) => ({ url }))),
});
const earnings = "https://issuer.example/reports/2026-q3";
const market = "https://exchange.example/stocks/anet/history/";
const filing = "https://regulator.example/filings/2026-q3";
const common = "https://issuer.example/earnings";
const claude = item("buy", [earnings, common]);
const gpt = item("buy", [market, filing, common + "?utm_source=app"]);
const reviewed = {
  verdict: "buy", summary_he: "Test",
  findings: [{ status: "agrees", text_he: "One", sources: [earnings, filing] }, { status: "agrees", text_he: "Two", sources: [market] }],
};

test("a saved verdict only belongs to the exact original versions", () => {
  const s = reviewRecord(claude, gpt, reviewed, now);
  assert.equal(compareResearch(claude, gpt, s, now).final.verdict, "buy");
  assert.equal(compareResearch(claude, gpt, s, now).shared, 1);
  assert.equal(compareResearch(claude, { ...gpt, summary: "Changed" }, s, now).final, null);
  assert.equal(compareResearch(claude, gpt, s, new Date("2027-01-05T16:00:00Z")).state, "stale");
  assert.notEqual(pairVersion(gpt, claude), s.version);
});

test("contradictions and unsupported linkage cannot yield a decisive recommendation", () => {
  assert.equal(reviewRecord(claude, { ...gpt, verdict: "sell" }, reviewed, now).verdict, "wait");
  const score = (status, sources) => reviewRecord(claude, gpt, { ...reviewed, findings: [
    { status, text_he: "One", sources }, { status: "agrees", text_he: "Two", sources: [common] },
  ] }, now);
  assert.equal(score("unresolved", [earnings, filing]).verdict, "wait");
  assert.equal(score("agrees", [common, common + "?utm_source=app"]).verdict, "wait");
  assert.throws(() => score("agrees", ["https://unsupported.example/claim"]), /outside/);
  assert.equal(sourceKey("javascript:alert(1)"), null);
});
