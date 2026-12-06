// The stock catcher's rule, the same one as the TradingView indicator (research/household-signals.pine), which the
// coin-flip test picked (docs/indicator-test.md): on daily candles, a BUY is a close above the highest high of the
// previous 20 candles that turns the direction up while the close is above the EMA (TREND, 100); a SELL is a close below the
// lowest low of the previous 20 candles; "near" is no position yet, above the EMA 200 and less than one ATR under the
// breakout price. Pure functions: bars are [{t, open, high, low, close, volume}] oldest first.
export const WINDOW = 20;
// From 2026-12-06 (the user left the choice to the learning study, research/learn/deep.py, 2000-2026 by decade): EMA
// 100 and the first TP at 3R beat EMA 200 / 1.5R in every decade, per trade and per day held (docs/learn-report.md).
// The fields keep the name ema200 for the stored data; they hold the EMA of TREND.
export const TREND = 100;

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

// The quality of a BUY, from the learning study (research/learn/learn.py, docs/learn-report.md, the same as the
// indicator's ✓/⚠): weak = more than 4.6% weaker than SPY over 3 months, or an ATR under 1.6% of the price
// (+0.10R against +0.26R in 2019-2026). From 2026-12-06, by the user's decision, only strong BUYs reach Telegram, the
// status messages and the site's lists; the weak ones stay in the journal. Returns the reason, or null when strong.
export const WEAK_REL = -0.046;
export const WEAK_ATR = 0.016;
export function weakBuy({ ret63, spyRet, atr, close }) {
  const why = [];
  if (Number.isFinite(ret63) && Number.isFinite(spyRet) && ret63 - spyRet <= WEAK_REL) why.push(`חלשה מ-SPY ב-3 חודשים (${Math.round((ret63 - spyRet) * 100)}%)`);
  if (atr > 0 && close > 0 && atr / close <= WEAK_ATR) why.push(`שקטה מדי (ATR ${((100 * atr) / close).toFixed(1)}%)`);
  return why.length ? why.join(", ") : null;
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

// The indicator drawn over a whole history, for the Telegram image (lib/chart-image.mjs) and the site's chart
// (/api/chart): per bar the EMA 200, the direction and the trail; the BUY / SELL flips; and the plan of each BUY, with
// `end` at the SELL that closed it (null while open). A later BUY inside the same rise does not exist by the rule.
export function indicatorSeries(bars) {
  const trend = ema(bars.map((b) => b.close), TREND);
  const dir = new Array(bars.length).fill(0);
  const trail = new Array(bars.length).fill(null);
  const flips = [];
  const plans = [];
  let d = 0;
  for (let i = WINDOW; i < bars.length; i++) {
    const prior = bars.slice(i - WINDOW, i);
    const hi = Math.max(...prior.map((b) => b.high));
    const lo = Math.min(...prior.map((b) => b.low));
    const was = d;
    const c = bars[i].close;
    d = c > hi ? 1 : c < lo ? -1 : d;
    dir[i] = d;
    trail[i] = d === 1 ? lo : d === -1 ? hi : null;
    if (d === 1 && was !== 1 && c > trend[i]) {
      flips.push({ i, kind: "buy", price: c });
      if (c > lo) plans.push({ i, entry: c, stop: lo, r: c - lo, tp: c + TP_R * (c - lo), end: null });
    } else if (d === -1 && was !== -1) {
      flips.push({ i, kind: c < trend[i] ? "strongSell" : "sell", price: c });
      if (plans.length && plans.at(-1).end == null) plans.at(-1).end = i;
    }
  }
  return { trend, dir, trail, flips, plans };
}

// The latest swing highs and lows (a bar that is the extreme of `n` bars on each side), the indicator's dashed levels.
export function swingLevels(bars, n = 10, count = 3) {
  const high = [];
  const low = [];
  for (let i = n; i < bars.length - n; i++) {
    const around = bars.slice(i - n, i + n + 1);
    if (bars[i].high === Math.max(...around.map((b) => b.high))) high.push({ i, price: bars[i].high });
    if (bars[i].low === Math.min(...around.map((b) => b.low))) low.push({ i, price: bars[i].low });
  }
  return { high: high.slice(-count), low: low.slice(-count) };
}

// The one take profit: 1.5R. IBKR through TradingView takes one bracket (one TP, one SL) per order, and in the backtest
// (docs/indicator-test.md, "TP אחד") 1.5R had an edge over a no-signal entry at least as large as any other single TP
// and the 1/2/3R split, with the higher hit rate and a hold of about 6-7 weeks; a higher TP earns more R mostly by
// holding longer, which buying on any day earns as well.
export const TP_R = 3;
// A trade opened before the change keeps its 1.5R plan, so a stop already raised never goes back down.
export const RULE_CHANGE = "2026-12-07";
export const tpROf = (date) => (date && String(date).slice(0, 10) < RULE_CHANGE ? 1.5 : TP_R);
export const tpOf = (p) => (p ? p.tp ?? p.entry + TP_R * (p.entry - p.stop) : null);

// The trade plan of a BUY: SL at the 20-candle low of the signal candle, TP at TP_R, 3R (tp1-3 at 1R, 2R and 3R are kept
// in the saved data only).
export function plan(entry, stop) {
  if (!(entry > stop)) return null;
  const r = entry - stop;
  return { entry, stop, tp: entry + TP_R * r, tp1: entry + r, tp2: entry + 2 * r, tp3: entry + 3 * r, riskPct: (100 * r) / entry };
}

// Whole shares so that a stop costs riskPct of the account, no more than the cash and no more than maxPct of the
// account in one stock (the 20% rule of lib/overlap.js).
export function size({ entry, stop, account, cash, riskPct = 1, maxPct = 20 }) {
  if (!(entry > stop) || !(account > 0)) return null;
  const byRisk = (account * riskPct) / 100 / (entry - stop);
  const shares = Math.floor(Math.min(byRisk, Math.max(0, cash ?? Infinity) / entry, (account * maxPct) / 100 / entry));
  return shares > 0 ? { shares, amount: shares * entry, risk: shares * (entry - stop) } : { shares: 0, amount: 0, risk: 0 };
}

// How to place a BUY at today's price: one bracket order (a Limit a little above the price, all the shares, one take
// profit at TP_R and the stop at the SL), the size by the 1% rule from the Limit to the SL. null when the price is
// already at the TP or at the SL: the plan no longer holds.
export function orderPlan({ price, plan: p, account, cash, riskPct = 1, slip = 0.003 }) {
  const tp = tpOf(p);
  if (!p || !(price > p.stop) || !(price < tp)) return null;
  const limit = Math.ceil(price * (1 + slip) * 100) / 100;
  const z = size({ entry: limit, stop: p.stop, account, cash, riskPct });
  if (!z?.shares) return { limit, stop: p.stop, tp, shares: 0, amount: 0, risk: 0 };
  return { limit, stop: p.stop, tp, shares: z.shares, amount: z.amount, risk: z.risk, riskOfAccount: (100 * z.risk) / account, gain: z.shares * (tp - limit) };
}

// Whether the indicator says to enter a stock now: only on a BUY of the last scan while it is still the signal day or
// the next (`fresh`), or a live breakout today. null = enter; otherwise why to wait, in Hebrew. No state = no say.
export function entryBlock(st, { fresh = true, liveToday = false } = {}) {
  if (!st || liveToday || (fresh && st.signal === "buy")) return null;
  const f = (x) => Number(x).toFixed(2);
  if (st.close <= st.ema200) return `לפי האינדיקטור: להמתין. מתחת לקו הצהוב (ממוצע 100, ${f(st.ema200)})`;
  if (st.dir === 1) {
    const d = st.entryDate ? ` מ-${st.entryDate.split("-").reverse().slice(0, 2).join("/")}` : "";
    return `לפי האינדיקטור: להמתין. כבר באמצע עלייה${d}, כניסה עכשיו בלי יתרון`;
  }
  return `לפי האינדיקטור: להמתין לפריצה מעל ${f(st.trigger)}`;
}

// Whether the indicator says to be out of a held stock: its direction is down (the SELL was already given) and no live
// breakout today. null = no; otherwise why, in Hebrew. The user decided on 2026-12-03 that this outranks the research.
export function exitReason(st, { liveToday = false, liveSell = false } = {}) {
  if (liveToday) return null;
  if (liveSell) return "האינדיקטור: ירדה היום בלייב מתחת לקו היציאה";
  if (st?.dir !== -1) return null;
  return `האינדיקטור: במגמת ירידה, איתות המכירה כבר היה. קנייה מחדש רק בסגירה מעל ${Math.max(st.trigger, st.ema200).toFixed(2)}`;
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
