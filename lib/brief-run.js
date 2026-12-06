import { db } from "@/lib/db";
import { portfolio } from "@/lib/holdings";
import { verifyStock } from "@/lib/ibkr";
import { quote } from "@/lib/market";
import { BUCKETS, bucketPct, DEFAULT_METALS_PCT, loadMarket } from "@/lib/portfolio";
import { signalsFor } from "@/lib/signals";
import { loadResearch, statusOf } from "@/lib/research";
import { gated, statusesFor } from "@/lib/statuses";
import { catcherExits, entryGate, exitGate, freshRun } from "@/lib/catcher-picks";
import { accountUsd } from "@/lib/catcher-live";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { entryBlock, orderPlan, plan, signalState, tpROf } from "@/lib/catcher.mjs";
import { fetchMarketChart } from "@/lib/market-opportunity-data.mjs";
import { newYorkClock } from "@/lib/research-daily.mjs";
import { briefPng } from "@/lib/brief-image.mjs";
import { briefText, briefToday, briefWindow, chunks, fillEntries, holdingCall, plainText, rankEntries, themeCall, themeOrder } from "@/lib/brief.mjs";
import { escapeHtml, sendTelegram, sendTelegramPhoto } from "@/lib/telegram";
import { matchPurchase, trailStop } from "@/lib/trailing.mjs";

// The status before the US open: each holding as sell / keep / add, and the three best entries. Worked out from what the
// site already knows (last night's scan of the stock catcher, the research, the IBKR holdings) plus the pre-market
// price. The server's cron sends it to Telegram twice a trading day (/api/cron/brief): at 09:30 in Israel and twenty minutes
// after the US open. The cloud task of the ideas emails it, and the stock catcher page shows it live.
const UNRESEARCHED = 6; // how many BUYs without research are checked, by the scan's order of importance
const CALL_ORDER = { raise: 0, take: 1, sell: 2, keep: 3, buy: 4 };

// The latest trade, pre-market and after-hours included, when it is from today (New York); otherwise null. `any`: also
// the last trade of the day before (09:30 in Israel is 02:30 in New York, so last night's after-hours).
async function extendedPrice(symbol, date, any = false) {
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol.replaceAll(".", "-"))}?range=1d&interval=5m&includePrePost=true`, {
      headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000), cache: "no-store",
    });
    if (!res.ok) return null;
    const r = (await res.json()).chart?.result?.[0];
    const closes = r?.indicators?.quote?.[0]?.close ?? [];
    for (let i = closes.length - 1; i >= 0; i--) {
      if (closes[i] > 0) return any || newYorkClock(new Date(r.timestamp[i] * 1000)).date === date ? closes[i] : null;
    }
  } catch {
    // no pre-market price: the last close is shown
  }
  return null;
}

async function stateFromBars(symbol, now) {
  const bars = (await fetchMarketChart(symbol, now, "2y").catch(() => null))?.bars;
  return bars?.length ? signalState(bars) : null;
}
const change = (price, close) => (price != null && close ? (100 * price) / close - 100 : null);

export async function buildBrief(now = new Date(), { afterHours = false } = {}) {
  const date = newYorkClock(now).date;
  const latest = (symbol) => extendedPrice(symbol, date, afterHours);
  const [run, folio, market, research, exits, baseGate, baseExit] = await Promise.all([
    db.catcherRun.findFirst({ orderBy: { at: "desc" } }), portfolio(), loadMarket(), loadResearch(), catcherExits(), entryGate(), exitGate(),
  ]);
  const fresh = freshRun(run);
  const states = JSON.parse(run?.states ?? "{}");
  // A stock bought since the scan has no state there: worked out from its candles.
  await Promise.all(folio.rows.filter((h) => gated(h.symbol) && !states[h.symbol]).map(async (h) => {
    const st = await stateFromBars(h.symbol, now);
    if (st) states[h.symbol] = { ...st, fallback: true };
  }));
  // The trade plan (entry and stop of the uptrend's BUY) of the catcher's stocks outside the themes, when the scan was
  // saved before it kept them.
  await Promise.all(folio.rows.filter((h) => !h.bucket && gated(h.symbol) && states[h.symbol] && states[h.symbol].entry === undefined).map(async (h) => {
    const st = await stateFromBars(h.symbol, now);
    if (st) states[h.symbol] = { ...states[h.symbol], entry: st.entry, stop: st.stop };
  }));
  const gate = (s) => (states[s]?.fallback ? entryBlock(states[s]) : baseGate(s));
  const exit = (s) => (states[s]?.fallback ? baseExit(s, states[s]) : baseExit(s));

  // 1. The holdings. Those outside the site's candidates get a quote of their own, so the timing rules (RSI, results
  // within a week, a fall since the research) apply to them too.
  const outside = folio.rows.map((h) => h.symbol).filter((s) => !market.bySymbol[s]);
  const bySymbol = { ...market.bySymbol, ...Object.fromEntries((await Promise.all(outside.map(quote))).map((q) => [q.symbol, q])) };
  // The themes below their target share of the account (the investments page's split, lib/portfolio.js), largest gap
  // first; their candidates get the same status as the investments page.
  const total = folio.value || 1;
  const metalsPct = (await db.aiPlan.findFirst({ orderBy: { month: "desc" }, select: { metalsPct: true } }))?.metalsPct ?? DEFAULT_METALS_PCT;
  const usdIls = folio.usdIls || market.usdIls || null;
  const below = BUCKETS.map((b) => {
    const pct = (100 * folio.rows.filter((h) => h.bucket === b.key).reduce((t, h) => t + h.value, 0)) / total;
    const target = bucketPct(b, metalsPct);
    return { key: b.key, name: b.name, pct, target, gapUsd: usdIls ? (((target - pct) / 100) * total) / usdIls : null, symbols: b.candidates.map(([s]) => s) };
  }).filter((t) => t.target - t.pct >= 1).sort((a, b) => b.target - b.pct - (a.target - a.pct));
  const themeSymbols = below.flatMap((t) => t.symbols).filter((s) => bySymbol[s] && !bySymbol[s].error && bySymbol[s].buyable !== false);
  const signals = await signalsFor(bySymbol, [...folio.rows.map((h) => h.symbol), ...themeSymbols]);
  const { statuses, heldSet } = statusesFor({ bySymbol, rows: folio.rows, total, research, signals, gate, exit });
  const themes = below.map((t) => ({
    ...t,
    picks: t.symbols.filter((s) => themeSymbols.includes(s)).map((s) => ({
      symbol: s, name: bySymbol[s]?.name ?? s, price: bySymbol[s]?.price ?? null, exitBelow: states[s]?.exitBelow ?? null,
      ...themeCall({ status: statuses[s], verdict: research[s]?.verdict ?? null, score: research[s]?.score ?? null, st: gated(s) ? states[s] ?? null : null }),
    })).sort(themeOrder),
  }));
  // The trailing stop of the stocks bought from a signal (lib/trailing.mjs): IBKR purchases matched to a BUY of the
  // stock catcher, the live check or the ideas search.
  const stocks = folio.rows.filter((h) => gated(h.symbol)).map((h) => h.symbol);
  const [trades, bought] = await Promise.all([
    db.brokerTrade.findMany({ where: { symbol: { in: stocks } } }),
    db.catcherSignal.findMany({ where: { symbol: { in: stocks }, kind: { in: ["buy", "live", "idea"] } } }),
  ]);
  const trailOf = async (h, st, pre) => {
    const signals = bought.filter((s) => s.symbol === h.symbol).map((s) => ({ date: s.date, kind: s.kind, plan: JSON.parse(s.data).plan }));
    const m = matchPurchase(trades.filter((t) => t.symbol === h.symbol), signals);
    if (!m) return null; // only purchases made from a signal (user, 2026-12-05)
    const bars = (await fetchMarketChart(h.symbol, now, "1y").catch(() => null))?.bars ?? [];
    const t = trailStop({ tpR: tpROf(m.signalDate), entry: m.entry, stop: m.stop, closes: bars.filter((b) => b.t >= m.since).map((b) => b.close), price: pre });
    return t && { ...t, source: "buy", signalDate: m.signalDate ?? null };
  };
  const holdings = await Promise.all(folio.rows.map(async (h) => {
    const isStock = gated(h.symbol);
    const st = isStock ? states[h.symbol] ?? null : null;
    const pre = isStock ? await latest(h.symbol) : null;
    const close = st?.close ?? bySymbol[h.symbol]?.price ?? null;
    const sells = (exits.sells[h.symbol] ?? []).map((s) => ({ live: s.kind === "liveSell", strong: s.kind === "strongSell" || Boolean(s.d.strong), close: s.d.close, exitBelow: s.d.exitBelow }));
    // A SELL on the last candle of a stock the scan did not cover.
    if (st?.fallback && ["sell", "strongSell"].includes(st.signal)) sells.push({ live: false, strong: st.signal === "strongSell", close: st.close });
    return {
      symbol: h.symbol, units: h.units, profitPct: (h.pct ?? 0) * 100, close, pre, preChange: change(pre, close), earnDays: signals[h.symbol]?.days ?? null,
      ...holdingCall({ st, status: statuses[h.symbol], sells, pre, gated: isStock, stale: !fresh, trade: !h.bucket, trail: isStock ? await trailOf(h, st, pre) : null }),
    };
  }));
  holdings.sort((a, b) => CALL_ORDER[a.call] - CALL_ORDER[b.call] || Number(b.warn) - Number(a.warn) || a.symbol.localeCompare(b.symbol));

  // 2. The entries: BUYs of the last scan, today's ideas and live breakouts, and researched 🟢 stocks of the watch list
  // less than one ATR under their breakout (above the EMA 200). Not held.
  const rows = (await db.catcherSignal.findMany({
    where: { OR: [...(fresh ? [{ date: run.date, kind: "buy" }] : []), { date, kind: { in: ["idea", "live"] } }] },
  })).map((s) => ({ ...s, d: JSON.parse(s.data) }));
  const themeName = (key) => THEMES.find((t) => t.key === key)?.name;
  const pool = new Map();
  for (const s of rows) {
    if (!s.d.plan || s.d.weak || heldSet.has(s.symbol) || pool.get(s.symbol)?.rank != null) continue; // only strong BUYs
    const theme = themeName(s.theme) ?? (s.kind === "idea" ? s.d.theme : s.d.sector) ?? "";
    pool.set(s.symbol, { symbol: s.symbol, name: s.d.name ?? s.symbol, theme, ready: true, rank: s.d.rank ?? null, plan: s.d.plan, close: s.d.close });
  }
  for (const w of fresh ? JSON.parse(run.watch ?? "[]") : []) {
    if (w.exit || pool.has(w.symbol) || heldSet.has(w.symbol) || research[w.symbol]?.verdict !== "buy") continue;
    if (!(w.close > w.ema200) || w.trigger - w.close > w.atr) continue;
    pool.set(w.symbol, { symbol: w.symbol, name: w.name ?? w.symbol, theme: themeName(w.theme) ?? w.sector ?? "", ready: false, trigger: w.trigger, plan: plan(w.trigger, w.stop), close: w.close });
  }
  const researched = [...pool.values()].filter((c) => research[c.symbol]?.verdict === "buy");
  const unknown = [...pool.values()].filter((c) => !research[c.symbol]).sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999)).slice(0, UNRESEARCHED);
  // Researched 🟡 signals too, for "the best of what there is" when fewer than three pass every rule.
  const waiting = [...pool.values()].filter((c) => research[c.symbol]?.verdict === "wait" && research[c.symbol].score >= 0.3).sort((a, b) => research[b.symbol].score - research[a.symbol].score).slice(0, 4);
  const short = [...researched, ...unknown, ...waiting];
  const quotes = Object.fromEntries((await Promise.all(short.map((c) => quote(c.symbol)))).map((q) => [q.symbol, q]));
  const [sig, acct] = await Promise.all([signalsFor(quotes, short.map((c) => c.symbol)), accountUsd().catch(() => ({ account: null, cash: null }))]);
  const checked = await Promise.all(short.map(async (c) => {
    const r = research[c.symbol] ?? null;
    const g = sig[c.symbol];
    const price = (await latest(c.symbol)) ?? quotes[c.symbol]?.price ?? c.close;
    // Without research only the timing rules of the signal apply: results within a week, a broken trend.
    const blocked = r ? statusOf(r, g, price).timing?.join(" · ") ?? null : ["wait", "exit"].includes(g?.level) ? g.reasons.join(" · ") : null;
    const verified = r || (await verifyStock(c.symbol).catch(() => false));
    // The size by the 1% rule alone; the cash is compared in the text. A waiting stock is planned at its breakout, or at
    // the price when that is already over it.
    const order = acct.account && c.plan && verified ? orderPlan({ price: c.ready ? price : Math.max(price, c.trigger), plan: c.plan, account: acct.account, cash: Infinity }) : null;
    return { ...c, price, verdict: r?.verdict ?? null, score: r?.score ?? null, blocked, order, cash: acct.cash ?? 0 };
  }));
  // The best entries; fewer than three = filled with the best of what there is (tier 4, with why): signals the rules
  // held back, then theme candidates above the EMA 200 planned at their breakout (SL at the 20-day low).
  const why = (c) => c.blocked ?? (c.verdict === "wait" ? `מחקר 🟡 ${c.score.toFixed(2)}` : c.verdict ? null : "אין מחקר");
  const heldBack = checked.filter((c) => c.ready && c.order && (c.blocked || c.verdict === "wait")).map((c) => ({ ...c, note: why(c) }));
  const near = themes.flatMap((t) => t.picks.filter((p) => ["near", "watch"].includes(p.cls) && p.trigger && p.exitBelow && !heldSet.has(p.symbol)).map((p) => {
    const pl = plan(p.trigger, p.exitBelow);
    const order = acct.account && pl ? orderPlan({ price: Math.max(p.price ?? 0, p.trigger), plan: pl, account: acct.account, cash: Infinity }) : null;
    return { symbol: p.symbol, name: p.name, theme: t.name, ready: false, trigger: p.trigger, price: p.price, verdict: p.verdict, score: p.score, order, cash: acct.cash ?? 0,
      note: `תחום חסר (${t.name}), עוד לא פרצה${p.verdict === "buy" ? "" : `, ${p.verdict ? `מחקר ${p.verdict === "wait" ? "🟡" : "🔴"}` : "אין מחקר"}`}${p.timing ? `, ${p.timing}` : ""}` };
  }));
  const entries = fillEntries(rankEntries(checked), [...heldBack, ...near]);
  const blocked = checked.filter((c) => c.blocked && c.ready && c.verdict === "buy" && !entries.some((e) => e.symbol === c.symbol)).slice(0, 3);

  // 3. The market itself, by the same rule.
  const index = await Promise.all([["SPY", "S&P 500"], ["QQQ", "נאסד״ק 100"]].map(async ([symbol, name]) => {
    const [st, pre] = await Promise.all([stateFromBars(symbol, now), latest(symbol)]);
    return st && { name, dir: st.dir, above: st.close > st.ema200, pre: change(pre, st.close) };
  }));
  return { date, scanDate: run?.date ?? null, stale: !fresh, market: index.filter(Boolean), holdings, themes, entries, blocked };
}

// The status as an image of tables (lib/brief-image.mjs) with "what to do today" as its caption; false when it could
// not be drawn or sent, and the caller falls back to text.
const CAPTION = { morning: "☀️ סטטוס הבוקר", open: "⏱️ סטטוס אחרי הפתיחה", night: "🌙 המצב למחר" };
export async function sendStatusImage(b, slot) {
  let png;
  try {
    png = briefPng(b, { slot });
  } catch (e) {
    console.error("brief image:", e.message);
    return false;
  }
  const head = `<b>${CAPTION[slot] ?? CAPTION.morning} · ${b.date.split("-").reverse().slice(0, 2).join("/")}</b>`;
  const caption = [head, ...briefToday(b, escapeHtml)].filter((x) => typeof x === "string").join("\n");
  return sendTelegramPhoto(png, caption.length <= 1024 ? caption : head);
}

// The slot's status (morning / open) in Telegram: one image of tables with a short caption, or, when the image fails,
// one text message, shortened or cut when it passes Telegram's limit. `force` sends outside the window (a manual
// check); `dry` returns the text without sending.
export async function sendBrief({ slot = "open", force = false, dry = false } = {}) {
  const window = briefWindow(new Date(), slot);
  if (!window.run && !force && !dry) return window;
  const b = await buildBrief(new Date(), { afterHours: slot === "morning" });
  let text = briefText(b, escapeHtml, { slot });
  if (text.length > 4000) text = briefText(b, escapeHtml, { slot, compact: true });
  if (dry) return { ...window, text };
  const telegram = [];
  if (await sendStatusImage(b, slot)) telegram.push("image");
  else for (const part of chunks(text)) telegram.push(await sendTelegram(part));
  return { ...window, run: true, telegram, holdings: b.holdings.length, entries: b.entries.map((e) => e.symbol) };
}

// The same status as a plain-text email for the cloud task: no units and no amounts.
export async function briefEmail() {
  const b = await buildBrief();
  const count = (c) => b.holdings.filter((h) => h.call === c).length;
  return {
    subject: `בית 2030 — סטטוס לפני הפתיחה ${b.date.split("-").reverse().slice(0, 2).join("/")}: ${count("sell")} למכור, ${count("keep")} להשאיר, ${count("buy")} לקנות עוד`,
    body: plainText(briefText(b, escapeHtml, { slot: "email", amounts: false })),
  };
}
