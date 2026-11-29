import { technicalsOf } from "./technicals.js";

const DAY = 86400000;
const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const finite = Number.isFinite;
const daysBetween = (later, earlier) => (Date.parse(later) - Date.parse(earlier)) / DAY;
const percentChange = (current, prior) => finite(current) && prior > 0 ? 100 * (current / prior - 1) : null;
const pctRatio = (value, base) => finite(value) && base > 0 ? 100 * value / base : null;

function weeklyTrend(bars) {
  const byWeek = new Map();
  const last = Date.parse(bars.at(-1).t);
  for (const row of bars) {
    const date = new Date(row.t);
    const day = date.getUTCDay();
    const friday = date.getTime() + ((5 - day + 7) % 7) * DAY;
    if (day > 0 && day < 6 && friday <= last) byWeek.set(friday, row.close);
  }
  const closes = [...byWeek.values()];
  if (closes.length < 14) return null;
  const close = closes.at(-1);
  const sma = average(closes.slice(-13));
  return close > sma && close > closes.at(-5) ? "up" : close < sma && close < closes.at(-5) ? "down" : "flat";
}

export function priceMetrics(bars, benchmark) {
  if (bars.length < 200) return null;
  const { close, t: date, volume } = bars.at(-1);
  const prior = bars.slice(-21, -1);
  const volumeAverage = prior.every((bar) => finite(bar.volume)) ? average(prior.map((bar) => bar.volume)) : null;
  const dollarVolume = volumeAverage == null ? null : average(prior.map((bar) => bar.volume * bar.close));
  const relativeVolume = volumeAverage > 0 && finite(volume) ? volume / volumeAverage : null;
  const sma = (n) => average(bars.slice(-n).map((row) => row.close));
  const sma20 = sma(20), sma50 = sma(50), sma200 = sma(200);
  const resistance = Math.max(...prior.map((bar) => bar.high));
  const support = Math.min(...prior.map((bar) => bar.low));
  const relativeBase = bars.at(-64);
  const stockReturn = percentChange(bars.at(-1).adj, relativeBase.adj);
  const benchmarkReturn = percentChange(benchmark.get(date), benchmark.get(relativeBase.t));
  const relativeStrength = stockReturn != null && benchmarkReturn != null ? stockReturn - benchmarkReturn : null;
  const adjusted = bars.map((row) => row.adj);
  let volatility = null;
  let drawdown = null;
  if (adjusted.every((value) => value > 0)) {
    let peak = adjusted[0];
    drawdown = 0;
    for (const value of adjusted) {
      peak = Math.max(peak, value);
      drawdown = Math.min(drawdown, percentChange(value, peak));
    }
    const returns = adjusted.slice(1).map((value, index) => Math.log(value / adjusted[index]));
    const mean = average(returns);
    volatility = 100 * Math.sqrt(252 * returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1));
  }
  const indicators = technicalsOf(bars);
  const indicator = (key) => indicators?.ind.rows.find((row) => row.name === key)?.value ?? null;
  return {
    date, close, sma20, sma50, sma200, relativeStrength, relativeVolume, dollarVolume,
    dailyTrend: close > sma20 && sma20 > sma50 ? "up" : close < sma20 && sma20 < sma50 ? "down" : "flat",
    weeklyTrend: weeklyTrend(bars), support, resistance,
    breakout: relativeVolume >= 1.25 && close > resistance,
    breakdown: relativeVolume >= 1.25 && close < support,
    drawdown, volatility, atr: indicators?.atr ?? null, rsi: indicator("RSI (14)"), macdHistogram: indicator("MACD (12,26,9)"),
  };
}

const quarterly = (series, date, period) => {
  const match = Object.keys(series).filter((end) => Math.abs(daysBetween(date, end) - period) <= 20)
    .sort((a, b) => Math.abs(daysBetween(date, a) - period) - Math.abs(daysBetween(date, b) - period))[0];
  return series[match] ?? null;
};

export function fundamentalMetrics(facts, price, marketDate) {
  if (!facts) return null;
  const revenue = facts.revenue ?? {};
  const date = Object.keys(revenue).filter((end) => end <= marketDate).sort().at(-1);
  if (!date || daysBetween(marketDate, date) > 200 || !(revenue[date] > 0)) return null;
  const previousDate = Object.keys(revenue).filter((end) => daysBetween(date, end) >= 70 && daysBetween(date, end) <= 110).sort().at(-1);
  const ttm = (key) => {
    const series = facts[key] ?? {};
    const points = [series[date], quarterly(series, date, 91), quarterly(series, date, 182), quarterly(series, date, 273)];
    return points.every(finite) ? points.reduce((sum, value) => sum + value, 0) : null;
  };
  const previousGrowth = previousDate ? percentChange(revenue[previousDate], quarterly(revenue, previousDate, 365)) : null;
  const eps = facts.eps?.[date] ?? null;
  const annualEps = ttm("eps");
  return {
    date, revenue: revenue[date], annualRevenue: ttm("revenue"), revenueGrowth: percentChange(revenue[date], quarterly(revenue, date, 365)),
    previousGrowth, eps, annualEps, epsGrowth: percentChange(eps, quarterly(facts.eps ?? {}, date, 365)),
    grossProfit: facts.grossProfit?.[date] ?? null,
    operatingIncome: facts.operatingIncome?.[date] ?? null,
    netIncome: facts.netIncome?.[date] ?? null,
    grossMargin: pctRatio(facts.grossProfit?.[date], revenue[date]),
    operatingMargin: pctRatio(facts.operatingIncome?.[date], revenue[date]),
    previousMargin: previousDate ? pctRatio(facts.operatingIncome?.[previousDate], revenue[previousDate]) : null,
    freeCashFlow: facts.freeCashFlow?.[date] ?? null,
    debt: facts.debt?.[date] ?? null,
    cash: facts.cash?.[date] ?? null,
    pe: annualEps > 0 ? price / annualEps : null,
  };
}

const clamp = (value) => Math.max(0, Math.min(100, value));
const total = (checks) => checks.filter(Boolean).length;

export function rankMarketOpportunity(technical, fundamental) {
  const base = { technical, fundamental, strategies: [], shortSetups: [], longScore: null, shortScore: null };
  if (!technical || !(technical.dollarVolume >= 2e6) || technical.close < 2 || technical.weeklyTrend == null
    || !finite(technical.relativeStrength) || !fundamental) return base;
  const f = fundamental, t = technical;
  const growth = f.revenueGrowth, prevGrowth = f.previousGrowth;
  const margin = f.operatingMargin, fcf = f.freeCashFlow, epsGrowth = f.epsGrowth;
  if (!finite(growth) || !finite(margin) || !finite(fcf)) return base;

  const improvingMargin = finite(f.previousMargin) && margin - f.previousMargin >= 3;
  const growthTurn = finite(prevGrowth) && prevGrowth < 0 && growth > 0;
  const longTrend = t.dailyTrend === "up" && t.weeklyTrend === "up" && t.relativeStrength > 0;
  const shortTrend = t.dailyTrend === "down" && t.weeklyTrend === "down" && t.relativeStrength < 0;
  const quality = margin > 0 && fcf > 0;
  const accelerating = finite(prevGrowth) && growth >= 8 && growth - prevGrowth >= 3 && epsGrowth >= 0 && epsGrowth != null;
  const value = f.pe >= 5 && f.pe <= 18 && quality && growth >= 0;
  const emerging = growth >= 20 && f.annualRevenue > 0 && f.annualRevenue <= 5e9;
  const fundamentalWeakness = growth < 0 || fcf < 0 || margin < 0;
  const decliningMargin = finite(f.previousMargin) && margin - f.previousMargin <= -3;

  const strategies = [
    longTrend && quality && (t.breakout || t.relativeStrength >= 5) && "momentum",
    accelerating && quality && "acceleration",
    value && "value",
    emerging && quality && "emerging",
    growthTurn && improvingMargin && fcf > 0 && longTrend && "turnaround",
  ].filter(Boolean);
  const shortSetups = shortTrend && fundamentalWeakness ? [
    t.breakdown && "breakdown",
    (growth < -5 || decliningMargin || fcf < 0) && "deterioration",
    f.pe >= 35 && (decliningMargin || growth < 0) && "overvaluation",
  ].filter(Boolean) : [];

  const longScore = strategies.length ? clamp(50 + 5 * total([
    longTrend, t.close > t.sma200, t.breakout, t.relativeStrength >= 5, growth >= 10, epsGrowth >= 10,
    margin >= 10, fcf > 0, improvingMargin, value,
  ])) : null;
  const shortScore = shortSetups.length ? clamp(50 + 5 * total([
    shortTrend, t.close < t.sma200, t.breakdown, t.relativeStrength <= -5, growth <= -5,
    finite(epsGrowth) && epsGrowth <= -10, margin < 0, fcf < 0, decliningMargin, f.pe >= 35,
  ])) : null;
  return { ...base, strategies, shortSetups, longScore, shortScore };
}
