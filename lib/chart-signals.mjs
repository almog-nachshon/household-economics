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
