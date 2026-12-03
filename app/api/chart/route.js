import { indicatorSeries, swingLevels, TREND, WINDOW } from "@/lib/catcher.mjs";
import { completedDailyCandles } from "@/lib/chart-signals.mjs";

// Price history for the details panel's chart, from Yahoo's chart endpoint, cached for 5 minutes. The last week
// (30-minute bars), month (hourly), 3 months to 2 years (daily), or 5 years (weekly). Returns {candles: [{time, open, high,
// low, close, volume}], prev, currency}; prev is the close before the range, the base for its change. The daily ranges
// come from 5 years of candles, so the averages start at the chart's left edge, and carry the TradingView indicator
// (lib/catcher.mjs indicatorSeries, the same rule as research/household-signals.pine) with indexes into `candles`.
export const dynamic = "force-dynamic";

const FETCH = { "5d": ["5d", "30m"], "1mo": ["1mo", "60m"], "3mo": ["5y", "1d"], "1y": ["5y", "1d"], "2y": ["5y", "1d"], "5y": ["5y", "1wk"] };
const DAYS = { "3mo": 91, "1y": 365, "2y": 730 };

const average = (bars, n) =>
  bars.map((b, i) => (i + 1 < n ? null : { time: b.time, value: bars.slice(i + 1 - n, i + 1).reduce((t, x) => t + x.close, 0) / n })).filter(Boolean);

// The indicator cut to the candles from `start` on, and where it stands now. `closed`: how many candles have closed; a
// last one still forming can lose its signal, so the previous candle's signal counts too.
function indicator(all, start, closed) {
  if (all.length < TREND + WINDOW) return null;
  const s = indicatorSeries(all);
  const levels = swingLevels(all);
  const cut = (rows) => rows.filter((r) => r.i >= start).map((r) => ({ ...r, i: r.i - start }));
  const last = all.length - 1;
  const live = closed < all.length;
  const flip = s.flips.at(-1) ?? null;
  const plan = s.plans.at(-1)?.end == null ? s.plans.at(-1) ?? null : null;
  const prior = all.slice(last - WINDOW, last);
  return {
    trend: s.trend.slice(start), dir: s.dir.slice(start), trail: s.trail.slice(start), flips: cut(s.flips),
    plans: s.plans.filter((p) => (p.end ?? last) >= start).map((p) => ({ ...p, i: Math.max(0, p.i - start), end: p.end == null ? null : p.end - start })),
    levels: { high: cut(levels.high), low: cut(levels.low) },
    now: {
      action: flip && flip.i >= last - (live ? 1 : 0) ? (flip.kind === "buy" ? "buy" : "sell") : "wait", live, dir: s.dir[last], aboveTrend: all[last].close > s.trend[last],
      trend: s.trend[last], close: all[last].close, high: Math.max(...prior.map((b) => b.high)), low: Math.min(...prior.map((b) => b.low)),
      plan: plan && { entry: plan.entry, stop: plan.stop, tp: plan.tp, time: all[plan.i].time }, flip: flip && { kind: flip.kind, price: flip.price, time: all[flip.i].time },
    },
  };
}

export async function GET(req) {
  const u = new URL(req.url);
  const symbol = u.searchParams.get("symbol") || "";
  const range = FETCH[u.searchParams.get("range")] ? u.searchParams.get("range") : "5d";
  if (!/^[A-Z0-9.=^-]{1,12}$/i.test(symbol)) return Response.json({ error: "bad symbol" }, { status: 400 });
  const [span, interval] = FETCH[range];
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${span}&interval=${interval}`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      next: { revalidate: 300 },
    });
    const r = (await res.json()).chart.result[0];
    const q = r.indicators.quote[0];
    const all = r.timestamp
      .map((time, i) => ({ time, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume?.[i] ?? null }))
      .filter((b) => b.open != null && b.high != null && b.low != null && b.close != null);
    if (!DAYS[range]) return Response.json({ candles: all, prev: range === "5y" ? null : r.meta.chartPreviousClose ?? null, currency: r.meta.currency });
    const from = Date.now() / 1000 - DAYS[range] * 86400;
    const visible = (line) => line.filter((b) => b.time >= from);
    const candles = visible(all);
    const start = all.length - candles.length;
    return Response.json({ candles, prev: all[start - 1]?.close ?? null, currency: r.meta.currency, ma20: visible(average(all, 20)), ma50: visible(average(all, 50)),
      ma200: visible(average(all, 200)), indicator: indicator(all, start, completedDailyCandles(all, r.meta).length) });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
