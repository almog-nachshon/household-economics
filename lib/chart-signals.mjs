const VALID_PRICE = (price) => Number.isFinite(price) && price > 0;
const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

// Ignore a same-day candle until the exchange session end has been verified and passed.
export function completedDailyCandles(bars, meta, now = Date.now()) {
  let date;
  try {
    const format = new Intl.DateTimeFormat("en-CA", { timeZone: meta?.exchangeTimezoneName ?? "UTC",
      year: "numeric", month: "2-digit", day: "2-digit" });
    date = (time) => format.format(time);
    date(now);
  } catch {
    return [];
  }
  const today = date(now);
  const regular = meta?.currentTradingPeriod?.regular;
  const sessionClosed = Number.isFinite(regular?.start) && Number.isFinite(regular?.end) && regular.end > regular.start
    && date(regular.start * 1000) === today && now >= (regular.end + 15 * 60) * 1000;
  return bars.filter(({ time }) => time * 1000 <= now && (date(time * 1000) < today || sessionClosed));
}

export function chartSignals(candles) {
  const bars = candles.filter((bar) => Number.isFinite(bar.time) && [bar.open, bar.high, bar.low, bar.close].every(VALID_PRICE)
    && bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close));
  const signals = [];
  let long = false;
  let shortWatch = false;
  let high = null;
  let exitLevel = null;
  let entry = null;
  let breakout = null;
  let target = null;
  let lastEvent = null;
  let setup = null;
  for (let i = 199; i < bars.length; i++) {
    const bar = bars[i];
    const history = bars.slice(i - 199, i + 1);
    const prior = bars.slice(i - 20, i);
    const upper = Math.max(...prior.map((b) => b.high));
    const lower = Math.min(...prior.map((b) => b.low));
    const ma50 = average(history.slice(-50).map((b) => b.close));
    const ma200 = average(history.map((b) => b.close));
    const volume = prior.every(({ volume }) => Number.isFinite(volume) && volume >= 0) ? average(prior.map((b) => b.volume)) : 0;
    const volumeRatio = volume > 0 && Number.isFinite(bar.volume) ? bar.volume / volume : null;
    const atr = average(bars.slice(i - 13, i + 1).map((b, j) => {
      const prev = bars[i - 14 + j].close;
      return Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev));
    }));
    const up = bar.close > ma50 && ma50 > ma200;
    const down = bar.close < ma50 && ma50 < ma200;
    const volumeConfirmed = volumeRatio >= 1.25;
    const candidate = up && bar.close > upper && volumeConfirmed;
    const breakdown = down && bar.close < lower && volumeConfirmed;
    const rising = i > 199 && (bars[i - 1].close <= upper || !setup?.up || !setup?.volumeConfirmed);
    const falling = i > 199 && (bars[i - 1].close >= lower || !setup?.down || !setup?.volumeConfirmed);
    let event = null;
    let rule = null;
    if (long && (bar.close < breakout || bar.close < ma50 || bar.close < exitLevel)) {
      event = "exit";
      rule = bar.close < breakout ? "failedBreakout" : bar.close < exitLevel ? "trailing" : "average";
      long = false;
      high = null;
      exitLevel = null;
      entry = breakout = target = null;
    } else if (!long && candidate && rising) {
      event = "long";
      rule = "breakout";
      long = true;
      shortWatch = false;
      high = bar.close;
      exitLevel = Math.max(0, high - 3 * atr);
      entry = bar.close;
      breakout = upper;
      const risk = entry - Math.max(exitLevel, breakout, ma50);
      target = risk > 0 ? entry + 2 * risk : null;
    } else if (!long && !shortWatch && breakdown && falling) {
      event = "short";
      rule = "breakdown";
      shortWatch = true;
    }
    if (shortWatch && !down) shortWatch = false;
    if (long) {
      high = Math.max(high, bar.close);
      exitLevel = Math.max(exitLevel, high - 3 * atr);
    }
    if (event) {
      lastEvent = { time: bar.time, type: event, rule, close: bar.close };
      signals.push(lastEvent);
    }
    const changes = bars.slice(i - 14, i).map((b, j) => bars[i - 13 + j].close - b.close);
    const gain = average(changes.map((change) => Math.max(0, change)));
    const loss = average(changes.map((change) => Math.max(0, -change)));
    const rsi = gain + loss > 0 ? 100 * gain / (gain + loss) : null;
    setup = { time: bar.time, close: bar.close, long, shortWatch, up, down, volumeConfirmed,
      exitLevel: long ? Math.max(exitLevel, breakout, ma50) : null, upper, lower, entry, target, atr, rsi,
      volumeRatio, lastEvent };
  }
  return { setup, signals };
}
