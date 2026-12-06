import { db } from "@/lib/db";
import { researchVerdicts } from "@/lib/research";
import { fetchMarketChart } from "@/lib/market-opportunity-data.mjs";
import { journalOutcome, signalContext } from "@/lib/journal.mjs";

// The nightly update of the signal journal (lib/journal.mjs), after the stock catcher's scan (/api/cron/journal):
// new BUYs of the last year get their state at the signal (with the combined research verdict of that night), and
// every open one is followed on the daily candles. One signal per symbol and day (a nightly BUY over a live one).
const KINDS = ["buy", "live", "idea"];

async function pool(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export async function updateJournal(now = new Date()) {
  const since = new Date(now.getTime() - 370 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const [signals, known, verdicts] = await Promise.all([
    db.catcherSignal.findMany({ where: { kind: { in: KINDS }, date: { gte: since } }, orderBy: { date: "asc" } }),
    db.signalOutcome.findMany({ select: { symbol: true, date: true, status: true } }),
    researchVerdicts().catch(() => ({})),
  ]);
  const done = new Map(known.map((k) => [`${k.symbol}:${k.date}`, k.status]));
  const pick = new Map();
  for (const s of signals) {
    let d;
    try {
      d = JSON.parse(s.data);
    } catch {
      continue;
    }
    const plan = d.plan;
    if (!(plan?.entry > plan?.stop && plan.stop > 0)) continue;
    const key = `${s.symbol}:${s.date}`;
    if (done.get(key) === "closed") continue;
    if (pick.has(key) && pick.get(key).kind === "buy") continue;
    pick.set(key, { symbol: s.symbol, date: s.date, kind: s.kind, theme: s.theme ?? "", entry: plan.entry, stop: plan.stop, isNew: !done.has(key) });
  }
  const todo = [...pick.values()];
  if (!todo.length) return { updated: 0, created: 0 };
  const spy = (await fetchMarketChart("SPY", now, "2y").catch(() => null))?.bars ?? [];
  const symbols = [...new Set(todo.map((t) => t.symbol))];
  const charts = new Map(await pool(symbols, 6, async (s) => [s, (await fetchMarketChart(s, now, "2y").catch(() => null))?.bars ?? null]));
  let created = 0;
  let updated = 0;
  for (const t of todo) {
    const bars = charts.get(t.symbol);
    if (!bars?.length) continue;
    const at = bars.findIndex((b) => b.t > t.date);
    const after = at < 0 ? [] : bars.slice(at);
    const o = journalOutcome({ entry: t.entry, stop: t.stop, bars: after.map((b) => ({ open: b.open, high: b.high, low: b.low, close: b.close })) });
    if (!o) continue;
    const data = { status: o.status, r15: o.r15, rRaise: o.rRaise, nowR: o.nowR, maxR: o.maxR };
    if (t.isNew) {
      const upTo = bars.filter((b) => b.t <= t.date);
      const context = { ...signalContext(upTo, spy.filter((b) => b.t <= t.date)), verdict: verdicts[t.symbol] ?? null };
      await db.signalOutcome.upsert({
        where: { symbol_date: { symbol: t.symbol, date: t.date } },
        create: { symbol: t.symbol, date: t.date, kind: t.kind, theme: t.theme, entry: t.entry, stop: t.stop, context: JSON.stringify(context), ...data },
        update: data,
      });
      created += 1;
    } else {
      await db.signalOutcome.update({ where: { symbol_date: { symbol: t.symbol, date: t.date } }, data });
      updated += 1;
    }
  }
  return { created, updated, symbols: symbols.length };
}
