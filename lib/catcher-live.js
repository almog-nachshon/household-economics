import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { ilsRates } from "@/lib/market";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { orderPlan, plan, size, TREND } from "@/lib/catcher.mjs";
import { newYorkClock, NYSE_HOLIDAYS } from "@/lib/research-daily.mjs";
import { escapeHtml, sendTelegram, sendTelegramPhoto } from "@/lib/telegram";
import { barsWithToday, chartPng } from "@/lib/chart-image.mjs";
import { buyCaption } from "@/lib/catcher-message.mjs";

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

async function livePrice(symbol) {
  const res = await fetch(`${YAHOO}/v8/finance/chart/${encodeURIComponent(symbol.replaceAll(".", "-"))}?range=1d&interval=5m`, {
    headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const meta = (await res.json()).chart?.result?.[0]?.meta;
  const fresh = meta?.regularMarketTime && Date.now() / 1000 - meta.regularMarketTime < 30 * 60;
  return fresh && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : null;
}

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
  const seen = new Set((await db.catcherSignal.findMany({ where: { date, kind: "live" }, select: { symbol: true } })).map((s) => s.symbol));
  const todo = watch.filter((w) => !seen.has(w.symbol));
  const a = 2 / (TREND + 1);
  const hits = [];
  const queue = [...todo];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const w = queue.shift();
      const price = await livePrice(w.symbol).catch(() => null);
      if (price == null) continue;
      const emaNow = a * price + (1 - a) * w.ema200; // the EMA 200 with today's live price, as on the open candle
      if (price > w.trigger && price > emaNow) hits.push({ ...w, price, emaNow });
    }
  }));
  if (!hits.length) return { open: true, date, checked: todo.length, live: 0 };

  const { account, cash } = await accountUsd();
  const research = Object.fromEntries((await db.research.findMany({ where: { symbol: { in: hits.map((h) => h.symbol) } }, select: { symbol: true, verdict: true } })).map((r) => [r.symbol, r.verdict]));
  const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? "";
  const time = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" }).format(now);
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
  return { open: true, date, checked: todo.length, live: blocks.length };
}
