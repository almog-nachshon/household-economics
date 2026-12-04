import { NYSE_HOLIDAYS } from "./research-daily.mjs";
import { fetchStatements, yahooSymbol } from "./market-opportunity-data.mjs";
import { signalState } from "./catcher.mjs";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const YAHOO = "https://query1.finance.yahoo.com";
const NEW_YORK = "America/New_York";
const earlyCloses = new Set(["2026-11-27", "2026-12-24", "2027-11-26", "2028-07-03", "2028-11-24"]);
const holidays2028 = new Set(["2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19", "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25"]);
const clockFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: NEW_YORK, year: "numeric", month: "2-digit", day: "2-digit",
  weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const dayFormat = (zone) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
const nyDay = dayFormat(NEW_YORK);
const isoDay = (d) => d.toISOString().slice(0, 10);

function usualCalendar(date) {
  const year = Number(date.slice(0, 4));
  const stamp = (m, d) => new Date(Date.UTC(year, m - 1, d));
  const move = (d, n) => new Date(+d + n * 24 * HOUR);
  const nth = (m, weekday, n) => {
    const first = stamp(m, 1);
    return move(first, (weekday - first.getUTCDay() + 7) % 7 + (n - 1) * 7);
  };
  const observed = (m, d, newYear = false) => {
    const day = stamp(m, d);
    return move(day, day.getUTCDay() === 0 ? 1 : day.getUTCDay() === 6 && !newYear ? -1 : 0);
  };
  // Gregorian computus for the exchange's Good Friday closure.
  const golden = year % 19;
  const century = Math.floor(year / 100);
  const leapCentury = Math.floor(century / 4);
  const correction = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
  const epact = (19 * golden + century - leapCentury - correction + 15) % 30;
  const remainder = year % 100;
  const weekdayOffset = (32 + 2 * (century % 4) + 2 * Math.floor(remainder / 4) - epact - remainder % 4) % 7;
  const exception = Math.floor((golden + 11 * epact + 22 * weekdayOffset) / 451);
  const easter = epact + weekdayOffset - 7 * exception + 114;
  const thanksgiving = nth(11, 4, 4);
  const closed = [observed(1, 1, true), nth(1, 1, 3), nth(2, 1, 3),
    move(stamp(Math.floor(easter / 31), easter % 31 + 1), -2), move(nth(6, 1, 1), -7), observed(6, 19),
    observed(7, 4), nth(9, 1, 1), thanksgiving, observed(12, 25)].some((d) => isoDay(d) === date);
  const short = [stamp(7, 3), move(thanksgiving, 1), stamp(12, 24)].some((d) => isoDay(d) === date);
  return { closed, short };
}

export function researchSlot(now = new Date()) {
  const p = Object.fromEntries(clockFormat.formatToParts(now).map(({ type, value }) => [type, value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const minute = Number(p.hour) * 60 + Number(p.minute);
  const known = p.year === "2026" || p.year === "2027" || p.year === "2028";
  const projected = known ? {} : usualCalendar(date);
  const short = known ? earlyCloses.has(date) : projected.short;
  const closed = p.weekday === "Sat" || p.weekday === "Sun" || NYSE_HOLIDAYS.has(date) || holidays2028.has(date) || projected.closed;
  const end = short ? 17 * 60 : 20 * 60;
  if (closed || minute < 450 || minute > end || (minute === end && Number(p.minute) !== 0)) return null;
  const close = short ? 780 : 960;
  return {
    id: new Date(Math.floor(now.getTime() / (10 * MINUTE)) * 10 * MINUTE).toISOString(),
    date, phase: minute < 570 ? "pre" : minute < close ? "regular" : "post",
    dailyKey: `${date}:${minute >= close + 20 ? "close" : minute >= 710 ? "london" : "open"}`,
  };
}

const positive = (x) => Number.isFinite(x) && x > 0;
const percent = (x, base) => positive(x) && positive(base) ? (x / base - 1) * 100 : null;
const tickerOf = (symbol) => symbol.endsWith(".L") ? symbol : yahooSymbol(symbol);
const chartPath = (ticker, query) => `/v8/finance/chart/${encodeURIComponent(ticker)}?${query}`;

async function yahoo(path) {
  const response = await fetch(YAHOO + path, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Yahoo HTTP ${response.status}`);
  return response.json();
}

export function quoteFromChart(chart, ticker, slot, now) {
  const { meta, timestamp, indicators } = chart ?? {};
  if (meta?.symbol !== ticker || !meta.currency || !positive(meta.regularMarketTime)) return null;
  const quote = indicators?.quote?.[0];
  const max = now.getTime() / 1000;
  const us = meta.exchangeTimezoneName === NEW_YORK && ["ETF", "EQUITY"].includes(meta.instrumentType);
  const session = meta.currentTradingPeriod?.regular;
  const start = session?.start;
  const end = session?.end;
  const today = (epoch) => Number.isFinite(epoch) && nyDay.format(new Date(epoch * 1000)) === slot.date;
  const regularClose = meta.regularMarketPrice;
  const regularTime = meta.regularMarketTime;
  const extended = us && today(start) && today(end) && slot.phase !== "regular";
  const extendedBar = extended && (timestamp ?? []).map((t, i) => ({ t, price: quote?.close?.[i], volume: quote?.volume?.[i] }))
    .findLast((b) => b.t <= max && today(b.t) && positive(b.price) && (slot.phase === "pre" ? b.t < start : b.t >= end));
  const useExtended = extendedBar && (slot.phase === "pre" || extendedBar.t > regularTime);
  const price = useExtended ? extendedBar.price : regularClose;
  const stamp = useExtended ? extendedBar.t : regularTime;
  if (!positive(price) || stamp > max + 30) return null;
  const dailyBase = slot.phase === "post" && useExtended && today(regularTime) ? regularClose : meta.chartPreviousClose;
  return {
    price, at: new Date(stamp * 1000).toISOString(), currency: meta.currency, type: meta.instrumentType,
    phase: useExtended ? slot.phase : "regular", ageMinutes: Math.max(0, Math.floor((max - stamp) / 60)),
    afterHoursChange: slot.phase === "post" && useExtended && today(regularTime) ? percent(price, dailyBase) : null,
  };
}

function dailyFromChart(chart, ticker, slot, now) {
  const { meta, timestamp, indicators } = chart ?? {};
  const prices = indicators?.quote?.[0];
  if (meta?.symbol !== ticker || !Array.isArray(timestamp) || !prices) return null;
  const fmt = dayFormat(meta.exchangeTimezoneName);
  const date = fmt.format(now);
  const lastEnd = meta.currentTradingPeriod?.regular?.end;
  const allowToday = positive(lastEnd) && fmt.format(new Date(lastEnd * 1000)) === date && now.getTime() >= lastEnd * 1000 + 15 * MINUTE;
  const bars = timestamp.flatMap((epoch, i) => {
    const t = fmt.format(new Date(epoch * 1000));
    const [open, high, low, close] = ["open", "high", "low", "close"].map((field) => prices[field]?.[i]);
    return (t < date || (t === date && allowToday)) && [open, high, low, close].every(positive)
      ? [{ t, open, high, low, close, volume: prices.volume?.[i] }] : [];
  });
  if (!bars.length) return null;
  const closes = bars.map((bar) => bar.close);
  const sma = (n) => closes.length < n ? null : closes.slice(-n).reduce((sum, p) => sum + p, 0) / n;
  const rsi = () => {
    if (closes.length <= 14) return null;
    let gain = 0, loss = 0;
    for (let i = 1; i < closes.length; i++) {
      const move = closes[i] - closes[i - 1];
      gain = (i <= 14 ? gain : gain * 13 / 14) + Math.max(0, move);
      loss = (i <= 14 ? loss : loss * 13 / 14) + Math.max(0, -move);
    }
    return loss ? 100 - 100 / (1 + gain / loss) : gain ? 100 : 50;
  };
  return {
    key: slot.dailyKey, at: bars.at(-1).t, close: closes.at(-1), previous: closes.at(-2) ?? null,
    sma50: sma(50), sma200: sma(200), rsi: rsi(), indicator: signalState(bars),
  };
}

function parseNews(data, ticker, now) {
  if (!Array.isArray(data.news)) throw new Error("Missing Yahoo news array");
  const seen = new Set();
  return data.news.flatMap((item) => {
    const t = item.providerPublishTime * 1000;
    if (!item.relatedTickers?.includes(ticker) || !item.title?.trim() || !/^https:\/\//i.test(item.link ?? "")
      || !Number.isFinite(t) || t > +now || t < +now - 48 * HOUR) return [];
    const url = item.link.split(/[?#]/)[0];
    if (seen.has(url)) return [];
    seen.add(url);
    return [{ title: item.title, publisher: item.publisher, url, at: new Date(t).toISOString() }];
  }).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
}

function latestFundamentals(series, at, newsAt) {
  const dates = Object.keys(series.revenue ?? {}).sort();
  const period = dates.at(-1);
  if (!period) return { checkedAt: at, newsAt };
  const target = Date.parse(period) - 365 * 24 * HOUR;
  const lastYear = dates.find((date) => Math.abs(Date.parse(date) - target) < 19 * 24 * HOUR);
  return {
    checkedAt: at, newsAt, period, revenue: series.revenue[period],
    revenueGrowth: percent(series.revenue[period], series.revenue[lastYear]),
    eps: series.eps?.[period] ?? null, freeCashFlow: series.freeCashFlow?.[period] ?? null,
  };
}

async function currentValuation(ticker, at) {
  const url = `https://stockanalysis.com/stocks/${encodeURIComponent(ticker.toLowerCase())}/statistics/`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Stock Analysis HTTP ${response.status}`);
  const html = (await response.text()).replace(/<!--[\s\S]*?-->/g, "");
  const fields = new Map([...html.matchAll(/<td\b[^>]*>\s*<span[^>]*>([^<]+)<\/span>\s*<\/td>\s*<td\b[^>]*>([^<]+)<\/td>/g)]
    .map(([, name, value]) => [name.trim(), value.trim()]));
  const num = (name) => {
    const raw = fields.get(name);
    return raw && /^-?[\d,]+(?:\.\d+)?$/.test(raw) ? Number(raw.replaceAll(",", "")) : null;
  };
  const forwardPE = num("Forward PE");
  const evSales = num("EV / Sales");
  if (forwardPE == null && evSales == null && !fields.has("Forward PE")) throw new Error("Valuation fields unavailable");
  return { checkedAt: at, url, forwardPE, evSales };
}

export async function refreshInstrument(instrument, previous, slot, now) {
  const ticker = tickerOf(instrument.symbol);
  const at = now.toISOString();
  const dailyRequest = previous?.daily?.key === slot.dailyKey ? null : yahoo(chartPath(ticker, "range=2y&interval=1d"));
  const results = await Promise.allSettled([
    yahoo(chartPath(ticker, "range=5d&interval=5m&includePrePost=true")),
    yahoo(`/v1/finance/search?q=${encodeURIComponent(ticker)}&quotesCount=0&newsCount=8`).then((r) => parseNews(r, ticker, now)),
    dailyRequest,
  ]);
  const [quoteResult, newsResult, dailyResult] = results;
  const errors = [];
  const quote = quoteResult.status === "fulfilled" ? quoteFromChart(quoteResult.value.chart?.result?.[0], ticker, slot, now) : null;
  const news = newsResult.status === "fulfilled" ? newsResult.value : previous?.news ?? [];
  if (!quote) errors.push("quote");
  if (newsResult.status === "rejected") errors.push("news");
  let daily = previous?.daily ?? null;
  if (dailyRequest) {
    const loaded = dailyResult.status === "fulfilled" ? dailyFromChart(dailyResult.value.chart?.result?.[0], ticker, slot, now) : null;
    if (loaded) daily = loaded;
    else errors.push("daily");
  }
  let fundamentals = previous?.fundamentals ?? null;
  let valuation = previous?.valuation ?? null;
  const earningsNews = news.find((n) => /\b(reports?|announces?|posts?)\b.{0,35}\b(earnings|quarter|financial results)\b/i.test(n.title))?.at;
  const equity = (quote?.type ?? previous?.quote?.type) === "EQUITY";
  const valuationJob = equity && (!valuation || +now - Date.parse(valuation.checkedAt) >= (valuation.unavailable ? HOUR : 4 * HOUR))
    ? currentValuation(ticker, at).then((value) => ({ value }), () => null) : null;
  if (equity && (!fundamentals || +now - Date.parse(fundamentals.checkedAt) >= 6 * HOUR || (earningsNews && earningsNews > (fundamentals.newsAt ?? fundamentals.checkedAt)))) {
    try {
      const series = await fetchStatements(ticker, slot.date, now);
      const loaded = latestFundamentals(series, at, earningsNews);
      if (loaded.period || !fundamentals?.period) fundamentals = loaded;
      else errors.push("fundamentals");
    } catch {
      errors.push("fundamentals");
      fundamentals ??= { checkedAt: at, newsAt: earningsNews, unavailable: true };
    }
  }
  if (valuationJob) {
    const result = await valuationJob;
    if (result) valuation = result.value;
    else {
      errors.push("valuation");
      valuation ??= { checkedAt: at, unavailable: true };
    }
  }
  const base = daily?.at === slot.date ? daily?.previous : daily?.close;
  return {
    ...instrument, quote, daily, news, fundamentals, valuation, errors, newsCheckedAt: newsResult.status === "fulfilled" ? at : previous?.newsCheckedAt ?? null,
    change: percent(quote?.price, base), fromSma200: percent(quote?.price, daily?.sma200),
    source: `https://finance.yahoo.com/quote/${encodeURIComponent(ticker)}/`,
  };
}
