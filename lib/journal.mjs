// The signal journal (the user's request of 2026-12-06: learn from the results). Every BUY of the stock catcher
// (nightly, live, ideas) is followed day by day after the signal, by the same rules as the study in research/learn/:
// one TP at TP_R (3R from 2026-12-06; r15 keeps its name), and the site's raised SL (lib/trailing.mjs). Results in R (risk units, entry - SL). Pure, for
// lib/journal.test.mjs; lib/journal-run.js feeds it the candles and saves SignalOutcome.
import { TP_R } from "./catcher.mjs";

export const MAX_DAYS = 250;

// bars: daily candles AFTER the signal day, oldest first ({open, high, low, close}). A gap past a level fills at the
// open; the SL and a level in one day = the SL. null = still open.
export function journalOutcome({ entry, stop, bars }) {
  if (!(entry > stop && stop > 0)) return null;
  const r = entry - stop;
  const inR = (x) => (x - entry) / r;
  let r15 = null;
  let day15 = null;
  const tp = entry + TP_R * r;
  let rRaise = null;
  let dayRaise = null;
  let sl = stop;
  let next = tp;
  let maxR = 0;
  bars.slice(0, MAX_DAYS).forEach((b, i) => {
    maxR = Math.max(maxR, inR(b.high));
    if (r15 == null) {
      if (b.open <= stop || b.open >= tp) r15 = inR(b.open);
      else if (b.low <= stop) r15 = -1;
      else if (b.high >= tp) r15 = TP_R;
      if (r15 != null) day15 = i + 1;
    }
    if (rRaise == null) {
      if (b.open <= sl) rRaise = inR(b.open);
      else if (b.low <= sl) rRaise = inR(sl);
      if (rRaise != null) dayRaise = i + 1;
      else {
        while (b.close >= next) {
          sl = Math.max(sl, next - r);
          next += r;
        }
      }
    }
  });
  const last = bars.length ? inR(bars[Math.min(bars.length, MAX_DAYS) - 1].close) : 0;
  const expired = bars.length >= MAX_DAYS;
  return {
    r15: r15 ?? (expired ? last : null), day15,
    rRaise: rRaise ?? (expired ? last : null), dayRaise,
    nowR: last, maxR, raisedSl: sl, nextTp: next, steps: Math.round((next - tp) / r),
    status: rRaise != null || expired ? "closed" : "open",
  };
}

// The state at the signal, the same features as the study: candles up to and including the signal day.
export function signalContext(bars, spyBars) {
  if (bars.length < 210) return {};
  const c = bars.map((b) => b.close);
  const ema = (xs, n) => {
    const k = 2 / (n + 1);
    let e = xs[0];
    for (const x of xs) e = x * k + e * (1 - k);
    return e;
  };
  let up = 0;
  let down = 0;
  for (let i = c.length - 14; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    if (d > 0) up += d;
    else down -= d;
  }
  const last = c.at(-1);
  const high252 = Math.max(...bars.slice(-252).map((b) => b.high));
  const ret63 = last / c[c.length - 64] - 1;
  let spyUp = null;
  let spyRet63 = null;
  if (spyBars?.length > 64) {
    const s = spyBars.map((b) => b.close);
    let dir = 0;
    for (let i = 20; i < spyBars.length; i++) {
      const hi = Math.max(...spyBars.slice(i - 20, i).map((b) => b.high));
      const lo = Math.min(...spyBars.slice(i - 20, i).map((b) => b.low));
      dir = s[i] > hi ? 1 : s[i] < lo ? -1 : dir;
    }
    spyUp = dir === 1;
    spyRet63 = s.at(-1) / s[s.length - 64] - 1;
  }
  return {
    rsi: down ? 100 - 100 / (1 + up / down) : 100,
    dist200: last / ema(c, 200) - 1,
    fromHigh: last / high252 - 1,
    rel63: spyRet63 == null ? null : ret63 - spyRet63,
    spyUp,
  };
}

// The journal's summary: closed trades by group. rows: [{rRaise, r15, status, context}]; key(row) -> group name.
export function journalSummary(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    if (row.status !== "closed" || row.rRaise == null) continue;
    const k = key(row);
    if (k == null) continue;
    const g = groups.get(k) ?? { n: 0, sum: 0, wins: 0, sum15: 0 };
    g.n += 1;
    g.sum += row.rRaise;
    g.sum15 += row.r15 ?? 0;
    g.wins += row.rRaise > 0 ? 1 : 0;
    groups.set(k, g);
  }
  return [...groups].map(([name, g]) => ({ name, n: g.n, meanR: g.sum / g.n, mean15: g.sum15 / g.n, win: g.wins / g.n }));
}
