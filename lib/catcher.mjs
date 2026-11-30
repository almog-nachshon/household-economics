// The stock catcher's rule, the same one as the TradingView indicator (research/household-signals.pine), which the
// coin-flip test picked (docs/indicator-test.md): on daily candles, a BUY is a close above the highest high of the
// previous 20 candles that turns the direction up while the close is above the EMA 200; a SELL is a close below the
// lowest low of the previous 20 candles; "near" is no position yet, above the EMA 200 and less than one ATR under the
// breakout price. Pure functions: bars are [{t, open, high, low, close, volume}] oldest first.
export const WINDOW = 20;
export const TREND = 200;

export function ema(values, n) {
  const a = 2 / (n + 1);
  let s = values[0];
  return values.map((v, i) => (s = i === 0 ? v : a * v + (1 - a) * s));
}

export function atr(bars, n = 14) {
  let s = null;
  return bars.map((b, i) => {
    const pc = i ? bars[i - 1].close : b.close;
    const tr = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    s = s == null ? tr : s + (tr - s) / n;
    return s;
  });
}

// Direction per candle (+1 after a close above the prior 20-candle high, -1 after one below the prior low).
export function signalState(bars) {
  if (bars.length < TREND + WINDOW) return null;
  const closes = bars.map((b) => b.close);
  const trend = ema(closes, TREND);
  const a = atr(bars);
  let dir = 0;
  let entry = null;
  let stop = null;
  let entryDate = null;
  const flips = [];
  for (let i = WINDOW; i < bars.length; i++) {
    const prior = bars.slice(i - WINDOW, i);
    const hi = Math.max(...prior.map((b) => b.high));
    const lo = Math.min(...prior.map((b) => b.low));
    const was = dir;
    const c = bars[i].close;
    dir = c > hi ? 1 : c < lo ? -1 : dir;
    if (dir === 1 && was !== 1 && c > trend[i]) {
      entry = c; stop = lo; entryDate = bars[i].t;
      flips.push({ i, kind: "buy" });
    } else if (dir === -1 && was !== -1) {
      flips.push({ i, kind: c < trend[i] ? "strongSell" : "sell" });
      entry = stop = entryDate = null;
    }
  }
  const last = bars.length - 1;
  const prior = bars.slice(last + 1 - WINDOW);
  const nextHi = Math.max(...prior.map((b) => b.high));
  const nextLo = Math.min(...prior.map((b) => b.low));
  const today = flips.at(-1)?.i === last ? flips.at(-1).kind : null;
  const c = closes[last];
  const near = dir !== 1 && c > trend[last] && nextHi > c && nextHi - c <= a[last];
  return {
    date: bars[last].t, close: c, ema200: trend[last], atr: a[last], dir,
    signal: today, near, trigger: nextHi, exitBelow: dir === 1 ? nextLo : null,
    entry: dir === 1 ? entry : null, stop: dir === 1 ? stop : null, entryDate: dir === 1 ? entryDate : null,
  };
}

// The trade plan of a BUY: SL at the 20-candle low of the signal candle, TP1-3 at 1R, 2R and 3R.
export function plan(entry, stop) {
  if (!(entry > stop)) return null;
  const r = entry - stop;
  return { entry, stop, tp1: entry + r, tp2: entry + 2 * r, tp3: entry + 3 * r, riskPct: (100 * r) / entry };
}

// Whole shares so that a stop costs riskPct of the account, no more than the cash and no more than maxPct of the
// account in one stock (the 20% rule of lib/overlap.js).
export function size({ entry, stop, account, cash, riskPct = 1, maxPct = 20 }) {
  if (!(entry > stop) || !(account > 0)) return null;
  const byRisk = (account * riskPct) / 100 / (entry - stop);
  const shares = Math.floor(Math.min(byRisk, Math.max(0, cash ?? Infinity) / entry, (account * maxPct) / 100 / entry));
  return shares > 0 ? { shares, amount: shares * entry, risk: shares * (entry - stop) } : { shares: 0, amount: 0, risk: 0 };
}

// How to place a BUY at today's price: a Limit a little above it, the size by the 1% rule from that price to the SL,
// and the shares spread over TP1, TP2 and TP3 (one buy order per target, each with its own take profit and the
// same stop, which is how the TradingView / IBKR order panel takes it). null when the price is already at TP1 or
// at the SL: the plan no longer holds.
export function orderPlan({ price, plan: p, account, cash, riskPct = 1, slip = 0.003 }) {
  if (!p || !(price > p.stop) || !(price < p.tp1)) return null;
  const limit = Math.ceil(price * (1 + slip) * 100) / 100;
  const z = size({ entry: limit, stop: p.stop, account, cash, riskPct });
  if (!z?.shares) return { limit, stop: p.stop, shares: 0, amount: 0, risk: 0, legs: [] };
  const tps = [["TP1", p.tp1], ["TP2", p.tp2], ["TP3", p.tp3]];
  const counts = [0, 0, 0];
  for (let k = 0; k < z.shares; k++) counts[k % 3]++;
  return {
    limit, stop: p.stop, shares: z.shares, amount: z.amount, risk: z.risk, riskOfAccount: (100 * z.risk) / account,
    legs: tps.map(([name, tp], k) => ({ name, tp, shares: counts[k] })).filter((l) => l.shares > 0),
  };
}

// Whether the indicator says to enter a stock now: only on a BUY of the last scan while it is still the signal day or
// the next (`fresh`), or a live breakout today. null = enter; otherwise why to wait, in Hebrew. No state = no say.
export function entryBlock(st, { fresh = true, liveToday = false } = {}) {
  if (!st || liveToday || (fresh && st.signal === "buy")) return null;
  const f = (x) => Number(x).toFixed(2);
  if (st.close <= st.ema200) return `לפי האינדיקטור: להמתין. מתחת לקו הצהוב (ממוצע 200, ${f(st.ema200)})`;
  if (st.dir === 1) {
    const d = st.entryDate ? ` מ-${st.entryDate.split("-").reverse().slice(0, 2).join("/")}` : "";
    return `לפי האינדיקטור: להמתין. כבר באמצע עלייה${d}, כניסה עכשיו בלי יתרון`;
  }
  return `לפי האינדיקטור: להמתין לפריצה מעל ${f(st.trigger)}`;
}

// A theme's strength: its members' median 3-month return against SPY, and how many of them are in an uptrend.
export function themeStrength(members, spyReturn) {
  const rets = members.map((m) => m.ret63).filter(Number.isFinite).sort((x, y) => x - y);
  if (!rets.length) return null;
  const median = rets[Math.floor(rets.length / 2)];
  const up = members.filter((m) => m.dir === 1).length;
  const relative = Number.isFinite(spyReturn) ? median - spyReturn : null;
  return { median, relative, breadth: up / members.length, rising: relative > 0 && up / members.length >= 0.5 };
}

export const ret = (bars, n) => (bars.length > n ? (100 * bars.at(-1).close) / bars.at(-1 - n).close - 100 : null);
export const dollarVolume = (bars, n = 20) => bars.slice(-n).reduce((t, b) => t + (b.volume ?? 0) * b.close, 0) / n;
