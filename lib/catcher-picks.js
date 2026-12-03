import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { entryBlock, exitReason, orderPlan } from "@/lib/catcher.mjs";
import { accountUsd, lastPrice } from "@/lib/catcher-live";
import { newYorkClock } from "@/lib/research-daily.mjs";
import { CANDIDATES } from "@/lib/portfolio";

// The stock catcher's trades that can still be entered now, for the cash block of the investments page: today's
// researched ideas whose entry is now, last night's BUYs (by the scan's order of importance) and today's live
// breakouts. Not held, not researched as "sell", the run no older than a day and a half (an entry is only on the
// signal day or the day after), each with its order plan at the live price and the cash left at IBKR.
const HOURS = 3600 * 1000;

// The scan still counts on the signal day and the next trading day: a Friday night scan on Monday too.
export const freshRun = (run) => Boolean(run) && Date.now() - run.at.getTime() < (newYorkClock().weekday === "Mon" ? 84 : 36) * HOURS;

// The portfolio theme (BUCKETS in lib/portfolio.js) of a stock catcher theme, so a caught stock can be weighed against
// the account's split. A site candidate keeps its own bucket. null = outside the portfolio's themes.
export const THEME_BUCKET = {
  robotics: "robotics", "ai-chips": "ai", "ai-infra": "ai", "ai-software": "ai", power: "nuclear", nuclear: "nuclear",
  space: "space", quantum: "risk", photonics: "photonics", defense: "defense", drones: "defense", crypto: "risk", batteries: "risk",
  cyber: null, health: null,
};
export const bucketOf = (symbol, themeKey) =>
  CANDIDATES[symbol]?.bucket ?? THEME_BUCKET[themeKey] ?? THEME_BUCKET[THEMES.find((t) => t.stocks.includes(symbol))?.key] ?? null;

// The indicator as a gate on buying (the investments page): for each stock, null = it may be bought now (a fresh BUY
// of the last scan or a live breakout today), or why to wait. Funds, London listings and metals are not gated, and a
// stock the scan has no state for is not either.
export async function entryGate() {
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  if (!run) return () => null;
  const ny = newYorkClock();
  const fresh = freshRun(run);
  const states = JSON.parse(run.states ?? "{}");
  const live = new Set((await db.catcherSignal.findMany({ where: { date: ny.date, kind: "live" }, select: { symbol: true } })).map((s) => s.symbol));
  return (symbol) => entryBlock(states[symbol], { fresh, liveToday: live.has(symbol) });
}

// The indicator as a SELL of what is held (lib/statuses.js): for each stock, why to be out of it, or null. The last scan
// counts for a week: a direction stands until it turns, over weekends and holidays too.
export async function exitGate() {
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  const states = run && Date.now() - run.at.getTime() < 7 * 24 * HOURS ? JSON.parse(run.states ?? "{}") : {};
  const rows = await db.catcherSignal.findMany({ where: { date: newYorkClock().date, kind: { in: ["live", "liveSell"] } }, select: { symbol: true, kind: true } });
  const today = (symbol, kind) => rows.some((r) => r.symbol === symbol && r.kind === kind);
  return (symbol, st = states[symbol]) => exitReason(st, { liveToday: today(symbol, "live"), liveSell: today(symbol, "liveSell") });
}

// A theme name for stocks outside the portfolio's themes (a new theme on the page): the stock catcher theme that
// lists it, else the theme its research idea gave it, else its market sector.
export async function newThemes(symbols) {
  if (!symbols.length) return {};
  const signals = await db.catcherSignal.findMany({ where: { symbol: { in: symbols } }, orderBy: { createdAt: "desc" } });
  return Object.fromEntries(symbols.map((s) => {
    const listed = THEMES.find((t) => t.stocks.includes(s))?.name;
    const rows = signals.filter((x) => x.symbol === s).map((x) => ({ ...x, d: JSON.parse(x.data) }));
    const idea = rows.find((x) => x.kind === "idea" && x.d.theme)?.d.theme;
    const theme = THEMES.find((t) => t.key === rows.find((x) => x.theme)?.theme)?.name;
    const sector = rows.find((x) => x.d.sector)?.d.sector;
    return [s, listed ?? theme ?? idea ?? sector ?? null];
  }));
}

// The holdings against the indicator: each one's exit line from the last scan (the 20-day low the next close is
// measured against) and today's SELL signals: the nightly SELL of the last scan (if it is still the signal day or the
// next), a live break below the line, and a live sharp-drop warning (lib/catcher-live.js).
export async function catcherExits() {
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  if (!run) return { lines: {}, sells: {}, drops: {} };
  const ny = newYorkClock();
  const fresh = freshRun(run);
  const lines = Object.fromEntries(JSON.parse(run.watch ?? "[]").filter((w) => w.exit).map((w) => [w.symbol, w]));
  const rows = (await db.catcherSignal.findMany({
    where: { OR: [...(fresh ? [{ date: run.date, kind: { in: ["sell", "strongSell"] } }] : []), { date: ny.date, kind: { in: ["liveSell", "liveDrop"] } }] },
  })).map((s) => ({ ...s, d: JSON.parse(s.data) }));
  const sells = {};
  const drops = {};
  for (const s of rows) {
    if (s.kind === "liveDrop") drops[s.symbol] = s;
    else (sells[s.symbol] ??= []).push(s);
  }
  return { lines, sells, drops, date: run.date };
}

export async function catcherPicks({ limit = 8 } = {}) {
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  const ny = newYorkClock();
  const today = ny.date;
  const fresh = freshRun(run);
  const rows = [
    ...(await db.catcherSignal.findMany({ where: { kind: "idea", date: today } })),
    ...(fresh ? await db.catcherSignal.findMany({ where: { kind: "buy", date: run.date } }) : []),
    ...(await db.catcherSignal.findMany({ where: { kind: "live", date: today } })),
  ].map((s) => ({ ...s, d: JSON.parse(s.data) }))
    .filter((s) => s.d.plan && (s.kind !== "idea" || s.d.verdict === "buy"));
  if (!rows.length) return [];
  const kindOrder = { idea: 0, buy: 1, live: 2 };
  rows.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || (a.d.rank ?? 999) - (b.d.rank ?? 999));

  const [broker, acct, research] = await Promise.all([
    brokerState().catch(() => null),
    accountUsd().catch(() => ({ account: null, cash: null })),
    db.research.findMany({ select: { symbol: true, verdict: true } }),
  ]);
  if (!acct.account) return [];
  const held = new Set((broker?.positions ?? []).map((p) => p.symbol));
  const verdict = Object.fromEntries(research.map((r) => [r.symbol, r.verdict]));
  const seen = new Set();
  const out = [];
  for (const s of rows) {
    if (out.length >= limit) break;
    if (seen.has(s.symbol) || held.has(s.symbol) || verdict[s.symbol] === "sell") continue;
    seen.add(s.symbol);
    const price = (await lastPrice(s.symbol).catch(() => null)) ?? s.d.price ?? s.d.close;
    const order = orderPlan({ price, plan: s.d.plan, account: acct.account, cash: acct.cash });
    if (!order?.shares) continue;
    const theme = THEMES.find((t) => t.key === s.theme)?.name || s.d.theme || (s.d.sector ? `שוק רחב · ${s.d.sector}` : "");
    out.push({ symbol: s.symbol, name: s.d.name ?? s.symbol, kind: s.kind, theme, bucket: bucketOf(s.symbol, s.theme), verdict: verdict[s.symbol] ?? null, price, order });
  }
  return out;
}
