import { newYorkClock, NYSE_HOLIDAYS } from "./research-daily.mjs";

// The hourly news check on the holdings: a scheduled cloud Claude Code task, every hour of the US session (09:35 to
// 15:35 New York), looks for something new and material since the last check. Only a holding with such news gets a full
// research again. Pure functions; the route is app/api/cron/hourly.

export function hourlyWindow(now = new Date()) {
  const ny = newYorkClock(now);
  if (["Sat", "Sun"].includes(ny.weekday)) return { run: false, date: ny.date, reason: "weekend" };
  if (NYSE_HOLIDAYS.has(ny.date)) return { run: false, date: ny.date, reason: "NYSE holiday" };
  if (ny.hour < 9 || ny.hour > 15) return { run: false, date: ny.date, reason: `New York hour is ${ny.hour}, the check runs from 9 to 15` };
  return { run: true, date: ny.date, reason: "US session" };
}

export const MARKET = "MARKET"; // news about the whole market, not one holding

// The same story under the same link is one news item, whatever its tracking parameters.
export const newsKey = (n) => `news:${n.symbol}:${String(n.url).replace(/[?#].*$/, "").toLowerCase()}`;

// The news worth keeping, each once: about a holding or the market, with a headline and a link. At most 10 a check.
export function cleanNews(news, held) {
  const seen = new Set();
  return (Array.isArray(news) ? news : []).filter((n) => {
    if (!n?.headline_he || !/^https?:\/\//.test(n.url ?? "") || !(n.symbol === MARKET || held.has(n.symbol))) return false;
    const key = newsKey(n);
    return !seen.has(key) && seen.add(key);
  }).slice(0, 10);
}

// The holdings whose research just turned to "sell": the only thing of the hourly check that reaches Telegram.
export const turnedSell = (saved, held) => saved.filter((s) => held.has(s.symbol) && s.verdict === "sell" && s.was !== "sell");
