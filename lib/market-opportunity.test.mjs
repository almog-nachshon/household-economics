import test from "node:test";
import assert from "node:assert/strict";
import { parseChart, parseDirectories, parseStatements } from "./market-opportunity-data.mjs";
import { fundamentalMetrics, priceMetrics, rankMarketOpportunity } from "./market-opportunity-score.mjs";

test("builds a universe from actual exchange listings and rejects incomplete directories", () => {
  const footer = "File Creation Time: 1127202615:00";
  const nasdaq = `Symbol|Security Name|ETF|Test Issue
SAMPLE|Sample Common Stock|N|N
ETF|Sample Fund|Y|N
DEMO|Demo - Unit|N|N
TEST|Test Issuer|N|Y
${footer}`;
  const other = `ACT Symbol|Security Name|Exchange|ETF|Test Issue
SAMPLE|Sample ADR|N|N|N
OTHER|Other Common Stock|A|N|N
${footer}`;
  assert.deepEqual(parseDirectories(nasdaq, other).map((row) => row.id), ["XNAS:SAMPLE", "XNYS:SAMPLE", "XASE:OTHER"]);
  assert.throws(() => parseDirectories(nasdaq, other.replace(footer, "")), /incomplete/);
});

test("includes a same-day bar only after a verified session close and preserves missing fields", () => {
  const stamp = (value) => Date.parse(value) / 1000;
  const input = {
    meta: { instrumentType: "EQUITY", currency: "USD", symbol: "SAMPLE", currentTradingPeriod: {
      regular: { start: stamp("2026-11-27T14:30Z"), end: stamp("2026-11-27T18:00Z") },
    } },
    timestamp: [stamp("2026-11-25T14:30Z"), stamp("2026-11-27T14:30Z")],
    indicators: { quote: [{ open: [10, 11], high: [12, 13], low: [9, 10], close: [11, 12], volume: [12000] }] },
  };
  assert.equal(parseChart(input, new Date("2026-11-27T18:10Z")).bars.length, 1);
  const closed = parseChart(input, new Date("2026-11-27T18:20Z")).bars[1];
  assert.equal(closed.t, "2026-11-27");
  assert.equal(closed.adj, null);
  assert.equal(closed.volume, null);
  delete input.meta.currentTradingPeriod;
  assert.equal(parseChart(input, new Date("2026-11-27T19:00Z")).bars.length, 1);
});

test("requires comparable USD quarters for growth and trailing P/E", () => {
  const point = (asOfDate, raw, currencyCode = "USD", periodType = "3M") => ({ asOfDate, periodType, currencyCode, reportedValue: { raw } });
  const parsed = parseStatements([{ meta: { type: ["quarterlyTotalRevenue"] }, quarterlyTotalRevenue: [
    point("2026-09-30", 500), point("2026-06-30", 400, "EUR"), point("2026-03-31", 300, "USD", "12M"), point("2027-01-01", 800),
  ] }], "2026-11-27");
  assert.deepEqual(parsed.revenue, { "2026-09-30": 500 });
  assert.equal(fundamentalMetrics(parsed, 10, "2026-11-27").pe, null);
  assert.equal(fundamentalMetrics(parsed, 10, "2026-11-27").revenueGrowth, null);
  const facts = {
    revenue: { "2026-09-30": 130, "2026-06-30": 110, "2026-03-31": 110, "2025-12-31": 110, "2025-09-30": 100, "2025-06-30": 100 },
    eps: { "2026-09-30": 2, "2026-06-30": 2, "2026-03-31": 2, "2025-12-31": 2, "2025-09-30": 1 },
    grossProfit: { "2026-09-30": 52 }, operatingIncome: { "2026-09-30": 26 },
    netIncome: { "2026-09-30": -3 }, freeCashFlow: { "2026-09-30": 10 },
  };
  const result = fundamentalMetrics(facts, 80, "2026-11-27");
  assert.equal(Math.round(result.revenueGrowth), 30);
  assert.equal(Math.round(result.previousGrowth), 10);
  assert.equal(result.pe, 10);
  assert.equal(result.netIncome, -3);
  assert.equal(result.grossProfit, 52);
  assert.equal(result.annualRevenue, 460);
  assert.equal(result.annualEps, 8);
  assert.equal(result.operatingMargin, 20);
  assert.equal(fundamentalMetrics(facts, 80, "2027-11-01"), null);
});

test("computes trend and risk and aligns relative strength to the same benchmark sessions", () => {
  const bars = Array.from({ length: 330 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 0, 1) + i * 86400000);
    return { t: day.toISOString().slice(0, 10), day: day.getUTCDay(), close: 51 + i, open: 50 + i, high: 52 + i, low: 49 + i, adj: 51 + i, volume: 100000 };
  }).filter(({ day }) => day >= 1 && day <= 5);
  const benchmark = new Map(bars.map((bar, i) => [bar.t, 1000 + i]));
  const t = priceMetrics(bars, benchmark);
  assert.equal(t.weeklyTrend, "up");
  assert.equal(t.dailyTrend, "up");
  assert.ok(t.relativeStrength > 0);
  assert.equal(t.drawdown, 0);
  benchmark.delete(t.date);
  assert.equal(priceMetrics(bars, benchmark).relativeStrength, null);
  assert.equal(priceMetrics(bars.slice(0, 199), benchmark), null);
});

test("both directions require financial evidence and only rank qualifying strategies", () => {
  const technical = { dollarVolume: 4e6, close: 25, relativeStrength: 8, weeklyTrend: "up", dailyTrend: "up", sma200: 20, breakout: true };
  assert.equal(rankMarketOpportunity(technical, null).longScore, null);
  assert.equal(rankMarketOpportunity(technical, { revenueGrowth: 30 }).longScore, null);
  const bullish = rankMarketOpportunity(technical, { revenueGrowth: 30, previousGrowth: 10, operatingMargin: 15,
    freeCashFlow: 1e8, epsGrowth: 10, pe: 12, annualRevenue: 9e8 });
  assert.deepEqual(bullish.strategies, ["momentum", "acceleration", "value", "emerging"]);
  assert.equal(bullish.shortScore, null);
  const falling = { ...technical, relativeStrength: -8, weeklyTrend: "down", dailyTrend: "down", sma200: 30, breakdown: true };
  assert.equal(rankMarketOpportunity(falling, null).shortScore, null);
  const bearish = rankMarketOpportunity(falling, { revenueGrowth: -12, operatingMargin: -4, freeCashFlow: -2e7, pe: 40 });
  assert.deepEqual(bearish.shortSetups, ["breakdown", "deterioration", "overvaluation"]);
  assert.equal(bearish.longScore, null);
});
