import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { ilsRates } from "@/lib/market";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { orderPlan, plan, size, TREND } from "@/lib/catcher.mjs";
import { newYorkClock, NYSE_HOLIDAYS } from "@/lib/research-daily.mjs";
import { escapeHtml, sendTelegram, sendTelegramPhoto } from "@/lib/telegram";
import { barsWithToday, chartPng } from "@/lib/chart-image.mjs";
import { buyCaption, sellCaption } from "@/lib/catcher-message.mjs";

// The live stock catcher, every 5 minutes of the US session (/api/cron/catcher-live). It checks the live price of
// each stock on last night's watch list (lib/catcher-run.js) and, when one crosses its breakout price while above the
// EMA 200, raises one alert per stock per day on the site and in Telegram, with the trade plan. This is the indicator's
// BUY on the open daily candle: it can still vanish before the close, and only the close was tested.
const YAHOO = "https://query1.finance.yahoo.com";
const SITE = process.env.SITE_URL || "https://finance.2.31.65.97.sslip.io";
const RISK_PCT = 1;
const PHOTOS = 4; // chart images in one 5-minute check; more hits go together in one text message
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));

export function sessionOpen(now = new Date()) {
  const ny = newYorkClock(now);
  const minutes = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", minute: "2-digit" }).format(now));
  const t = ny.hour * 60 + minutes;
  return !["Sat", "Sun"].includes(ny.weekday) && !NYSE_HOLIDAYS.has(ny.date) && t >= 9 * 60 + 30 && t < 16 * 60 ? ny.date : null;
}

// The live price and the previous close, or null when the quote is older than 30 minutes (halted, or no session).
async function liveQuote(symbol) {
  const res = await fetch(`${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol.replaceAll(".", "-"))}?range=1d&interval=5m`, {
    headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const meta = (await res.json()).chart?.result?.[0]?.meta;
  const fresh = meta?.regularMarketTime && Date.now() / 1000 - meta.regularMarketTime < 30 * 60;
  return fresh && meta.regularMarketPrice > 0 ? { price: meta.regularMarketPrice, prev: meta.chartPreviousClose ?? meta.previousClose ?? null } : null;
}
const livePrice = async (symbol) => (await liveQuote(symbol))?.price ?? null;
const DROP = -5; // % in one session: a sharp-drop warning for a holding before its exit line

// The latest trade price, live in the session and the last close outside it (the stock catcher page's order plans).
export async function lastPrice(symbol) {
  const res = await fetch(`${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol.replaceAll(".", "-"))}?range=1d&interval=5m`, {
    headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000), cache: "no-store",
  }).catch(() => null);
  if (!res?.ok) return null;
  const meta = (await res.json().catch(() => null))?.chart?.result?.[0]?.meta;
  return meta?.regularMarketPrice > 0 ? meta.regularMarketPrice : null;
}

export async function accountUsd() {
  const b = await brokerState();
  if (!b) return { account: null, cash: null };
  const currencies = [...b.positions.map((p) => p.currency), ...b.cash.map((c) => c.currency), "USD"];
  const live = await ilsRates(currencies).catch(() => ({}));
  const r = (c) => b.rates?.[c] ?? live[c] ?? (c === "ILS" ? 1 : null);
  const ils = b.positions.reduce((t, p) => t + (r(p.currency) ? p.value * r(p.currency) : 0), 0) + b.cash.reduce((t, c) => t + (r(c.currency) ? c.amount * r(c.currency) : 0), 0);
  return { account: r("USD") ? ils / r("USD") : null, cash: b.cash.find((c) => c.currency === "USD")?.amount ?? 0 };
}

export async function runCatcherLive(now = new Date()) {
  const date = sessionOpen(now);
  if (!date) return { open: false };
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  const watch = run ? JSON.parse(run.watch) : [];
  const today = await db.catcherSignal.findMany({ where: { date, kind: { in: ["live", "liveSell", "liveDrop"] } }, select: { symbol: true, kind: true } });
  const seenOf = (kind) => new Set(today.filter((s) => s.kind === kind).map((s) => s.symbol));
  const [seen, seenSell, seenDrop] = [seenOf("live"), seenOf("liveSell"), seenOf("liveDrop")];
  // Buys: last night's watch list. Holdings (from the IBKR refresh of the last hour, so a stock sold today drops out):
  // a SELL when the price breaks below the exit line (the 20-day low) of a holding not already in a downtrend, and
  // a sharp-drop warning at DROP% in the session while still above it.
  const broker = await brokerState().catch(() => null);
  const positions = new Map((broker?.positions ?? []).map((p) => [p.symbol, p]));
  const todo = watch.filter((w) => !w.exit && !seen.has(w.symbol));
  const holdings = watch.filter((w) => w.exit && positions.has(w.symbol) && !seenSell.has(w.symbol));
  const a = 2 / (TREND + 1);
  const hits = [];
  const sells = [];
  const drops = [];
  const queue = [...holdings, ...todo];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const w = queue.shift();
      const q = await liveQuote(w.symbol).catch(() => null);
      if (!q) continue;
      const { price, prev } = q;
      const emaNow = a * price + (1 - a) * w.ema200; // the EMA 200 with today's live price, as on the open candle
      if (w.exit) {
        const day = prev ? (100 * price) / prev - 100 : null;
        if (w.dir !== -1 && price < w.exitBelow) sells.push({ ...w, price, emaNow, day });
        else if (day != null && day <= DROP && !seenDrop.has(w.symbol)) drops.push({ ...w, price, emaNow, day });
      } else if (price > w.trigger && price > emaNow) hits.push({ ...w, price, emaNow });
    }
  }));
  const time = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" }).format(now);
  const sold = await liveSells(sells, positions, date, now, time);
  const warned = await liveDrops(drops, positions, date, now, time);
  if (!hits.length) return { open: true, date, checked: todo.length, holdings: holdings.length, live: 0, sells: sold, drops: warned };

  const { account, cash } = await accountUsd();
  const research = Object.fromEntries((await db.research.findMany({ where: { symbol: { in: hits.map((h) => h.symbol) } }, select: { symbol: true, verdict: true } })).map((r) => [r.symbol, r.verdict]));
  const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? "";
  const whereOf = (h) => themeName(h.theme) || (h.sector ? `שוק רחב · ${h.sector}` : "שוק רחב");
  const blocks = [];
  const caught = [];
  for (const h of hits) {
    const p = plan(h.price, h.stop);
    const z = p && account ? size({ entry: p.entry, stop: p.stop, account, cash, riskPct: RISK_PCT }) : null;
    const data = { ...h, close: h.price, plan: p, size: z, at: now.toISOString() };
    try {
      await db.catcherSignal.create({ data: { date, symbol: h.symbol, kind: "live", theme: h.theme, data: JSON.stringify(data) } });
    } catch {
      continue; // already raised today
    }
    const where = [whereOf(h), h.held ? "מוחזקת" : h.candidate ? "מועמדת באתר" : ""].filter(Boolean).join(" · ");
    const line = `▲ קנייה בלייב ${h.symbol} ${n(h.price)}${where ? ` (${where})` : ""}`;
    await db.alert.create({ data: { key: `catch:live:${h.symbol}:${date}`, kind: "enter", symbol: h.symbol, message: `לוכד המניות: ${line} · פריצה מעל ${n(h.trigger)} · SL ${n(p?.stop)}`, href: "/invest/catcher" } });
    blocks.push(buyCaption({ symbol: h.symbol, name: h.name, theme: whereOf(h), held: h.held, candidate: h.candidate, plan: p, order: account ? orderPlan({ price: h.price, plan: p, account, cash }) : null, research: research[h.symbol], ret63: h.ret63, live: { time, trigger: h.trigger } }, escapeHtml));
    caught.push(h);
  }
  // Each hit as a chart image (today's live candle included) with its plan in the caption; text if the image fails.
  // Holdings, candidates and theme stocks first; past PHOTOS in one check, the rest go together in one text message.
  const mine = (h) => (h.theme || h.held || h.candidate ? 0 : 1);
  const order = blocks.map((_, k) => k).sort((a, b) => mine(caught[a]) - mine(caught[b]));
  for (const k of order.slice(0, PHOTOS)) {
    const h = caught[k];
    const caption = `${blocks[k]}\n${SITE}/invest/catcher`;
    let ok = false;
    try {
      const bars = await barsWithToday(h.symbol);
      if (bars?.length) ok = await sendTelegramPhoto(chartPng(bars, { symbol: h.symbol, title: `${whereOf(h)} · בלייב` }), caption);
    } catch (e) {
      console.error("catcher live chart:", h.symbol, e.message);
    }
    if (!ok) await sendTelegram(caption);
  }
  const more = order.slice(PHOTOS).map((k) => caught[k]);
  if (more.length) {
    await sendTelegram([`<b>🔴 עוד ${more.length} פריצות בלייב</b>`, ...more.map((h) => `${escapeHtml(h.symbol)} ${n(h.price)} · ${escapeHtml(whereOf(h))}`), `${SITE}/invest/catcher`].join("\n"));
  }
  return { open: true, date, checked: todo.length, holdings: holdings.length, live: blocks.length, sells: sold, drops: warned };
}

// A holding down DROP% or more in the session but still above its exit line: a warning, not a SELL (the indicator
// sells only below the line), once per stock per day, with how far the line is.
async function liveDrops(drops, positions, date, now, time) {
  let sent = 0;
  for (const h of drops) {
    const pos = positions.get(h.symbol);
    const value = pos.units * h.price;
    const profit = pos.cost ? value - pos.cost : null;
    try {
      await db.catcherSignal.create({ data: { date, symbol: h.symbol, kind: "liveDrop", theme: h.theme ?? "", data: JSON.stringify({ ...h, close: h.price, units: pos.units, cost: pos.cost, at: now.toISOString() }) } });
    } catch {
      continue;
    }
    const gap = h.dir === -1 ? null : (100 * (h.price - h.exitBelow)) / h.price;
    await db.alert.create({ data: { key: `catch:liveDrop:${h.symbol}:${date}`, kind: "stop", symbol: h.symbol, message: `⚠️ ירידה חדה ב-${h.symbol}: ${h.day.toFixed(1)}% היום (${n(h.price)}). ${gap == null ? "כבר במגמת ירידה לפי האינדיקטור." : `קו היציאה ${n(h.exitBelow)}, עוד ${gap.toFixed(1)}%.`}`, href: "/invest#cash" } });
    const text = [
      `<b>⚠️ ירידה חדה · ${escapeHtml(h.symbol)}</b>  🕐 ${escapeHtml(time)}`,
      `היום: ${h.day.toFixed(1)}% · מחיר ${n(h.price)}`,
      gap == null ? "לפי האינדיקטור המניה כבר במגמת ירידה (היה איתות מכירה קודם)" : `קו היציאה: ${n(h.exitBelow)} (עוד ${gap.toFixed(1)}% מתחת למחיר)`,
      `מוחזקות אצלך: ${pos.units} מניות ≈ ‎$${n(value, 0)}`,
      profit != null ? `רווח / הפסד: ‎${profit >= 0 ? "+" : "-"}$${n(Math.abs(profit), 0)}` : "",
      gap == null ? "" : `עוד לא איתות מכירה. אם תרד מתחת ל-${n(h.exitBelow)} תגיע התראת מכירה מיד.`,
      `${SITE}/invest`,
    ].filter(Boolean).join("\n");
    if (await sendTelegram(text)) sent++;
  }
  return sent;
}

// A holding that broke below its exit line during the session: one alert per stock per day, on the site and in
// Telegram, with how many shares are held and where they stand against the cost. Like the indicator's SELL on an
// open candle, it can still recover by the close; the nightly scan confirms it.
async function liveSells(sells, positions, date, now, time) {
  let sent = 0;
  for (const h of sells) {
    const pos = positions.get(h.symbol);
    const strong = h.price < h.emaNow;
    const value = pos.units * h.price;
    const profit = pos.cost ? value - pos.cost : null;
    try {
      await db.catcherSignal.create({ data: { date, symbol: h.symbol, kind: "liveSell", theme: h.theme ?? "", data: JSON.stringify({ ...h, close: h.price, strong, units: pos.units, cost: pos.cost, at: now.toISOString() }) } });
    } catch {
      continue; // already raised today
    }
    await db.alert.create({ data: { key: `catch:liveSell:${h.symbol}:${date}`, kind: "exit", symbol: h.symbol, message: `לוכד המניות: ▼ ${strong ? "מכירה חזקה" : "מכירה"} בלייב ${h.symbol} ${n(h.price)} · ירדה מתחת לקו היציאה ${n(h.exitBelow)} · מוחזקות ${pos.units} מניות`, href: "/invest#cash" } });
    const caption = `${sellCaption({ symbol: h.symbol, kind: strong ? "strongSell" : "sell", close: h.price, units: pos.units, value, profit, exitBelow: h.exitBelow, live: { time } }, escapeHtml)}\n${SITE}/invest`;
    let ok = false;
    try {
      const bars = await barsWithToday(h.symbol);
      if (bars?.length) ok = await sendTelegramPhoto(chartPng(bars, { symbol: h.symbol, title: "מכירה בלייב" }), caption);
    } catch (e) {
      console.error("catcher live sell chart:", h.symbol, e.message);
    }
    if (!ok) ok = await sendTelegram(caption);
    if (ok) sent++;
  }
  return sent;
}
