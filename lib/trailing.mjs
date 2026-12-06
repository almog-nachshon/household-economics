// The trailing stop of a holding bought after a signal (user's request, 2026-12-05): instead of selling everything at
// the plan's TP, once the price passes the TP the stop goes up and the TP moves on, step by step. Holdings only: a
// position the user actually bought (IBKR trades) within a few days after a BUY of the stock catcher, the live check
// or the ideas search. Pure functions; the data comes from lib/brief-run.js.
import { TP_R } from "./catcher.mjs";

// Each step is 1R: when the price closes at TP_n (3R, 4R, 5R ... above the entry) the stop goes to TP_n - 1R and
// the next TP is TP_n + 1R. The first step locks +2R (TP_R 3 - 1R); the stop never goes down.
export const STEP_R = 1;
export const MATCH_DAYS = 7; // a purchase counts as "after the signal" up to this many days after its date

const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// The current lot of a symbol (its BUYs since it was last sold out; a partial sale keeps the lot) and the signal it was
// bought on: the latest signal with a plan dated up to MATCH_DAYS before the lot's first BUY. trades: [{date, side,
// units, price}]; signals: [{date, kind, plan: {entry, stop}}]. null when nothing matches. entry = the average price
// actually paid, stop = the signal's SL.
export function matchPurchase(trades, signals) {
  const sorted = [...trades].sort((a, b) => day(a.date).localeCompare(day(b.date)));
  let start = 0;
  let held = 0;
  sorted.forEach((t, i) => {
    held += t.side === "BUY" ? Math.abs(t.units) : -Math.abs(t.units);
    if (held <= 1e-9) { start = i + 1; held = 0; } // sold out: the next BUY starts a new lot
  });
  const buys = sorted.slice(start).filter((t) => t.side === "BUY" && t.units > 0 && t.price > 0);
  if (!buys.length) return null;
  const since = day(buys[0].date);
  const sig = signals
    .filter((s) => s.plan?.stop > 0 && day(s.date) <= since && daysBetween(day(s.date), since) <= MATCH_DAYS)
    .sort((a, b) => day(b.date).localeCompare(day(a.date)))[0];
  if (!sig) return null;
  const units = buys.reduce((t, b) => t + b.units, 0);
  const entry = buys.reduce((t, b) => t + b.units * b.price, 0) / units;
  if (!(entry > sig.plan.stop)) return null;
  return { since, entry, stop: sig.plan.stop, signalDate: day(sig.date), kind: sig.kind, units };
}

// Where the stop and the TP stand: closes = the daily closes since the purchase (oldest first), price = the price now
// (pre-market or live, may be null). stage 0 = the original plan (SL at the signal's stop, TP at 3R); stage k = the
// price reached TP_{k-1}. raised = the last price moved it up a stage (what to do today); hit = under the stop now.
export function trailStop({ entry, stop, closes = [], price = null, tpR = TP_R }) {
  if (!(entry > stop)) return null;
  const r = entry - stop;
  const tpAt = (k) => entry + (tpR + k * STEP_R) * r;
  const stageOf = (peak) => (peak >= tpAt(0) ? Math.floor((peak - tpAt(0)) / (STEP_R * r) + 1e-9) + 1 : 0);
  const all = [...closes, ...(price != null ? [price] : [])].filter((x) => x > 0);
  const peak = Math.max(entry, ...all);
  const stage = stageOf(peak);
  const before = all.length ? stageOf(Math.max(entry, ...all.slice(0, -1))) : 0;
  const sl = stage ? tpAt(stage - 1) - STEP_R * r : stop;
  const now = all.at(-1) ?? null;
  return {
    entry, r, stage, sl, tp: tpAt(stage), peak, lockedPct: (100 * (sl - entry)) / entry,
    raised: stage > before, prevSl: before ? tpAt(before - 1) - STEP_R * r : stop, hit: now != null && now < sl,
  };
}
