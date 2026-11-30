import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { ilsRates } from "@/lib/market";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { plan, size, TREND } from "@/lib/catcher.mjs";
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

async function accountUsd() {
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
  await Promise.all(Array.from({ length: 4 }, async () => {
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
  const blocks = [];
  const symbols = [];
  for (const h of hits) {
    const p = plan(h.price, h.stop);
    const z = p && account ? size({ entry: p.entry, stop: p.stop, account, cash, riskPct: RISK_PCT }) : null;
    const data = { ...h, close: h.price, plan: p, size: z, at: now.toISOString() };
    try {
      await db.catcherSignal.create({ data: { date, symbol: h.symbol, kind: "live", theme: h.theme, data: JSON.stringify(data) } });
    } catch {
      continue; // already raised today
    }
    const where = [themeName(h.theme), h.held ? "מוחזקת" : h.candidate ? "מועמדת באתר" : ""].filter(Boolean).join(" · ");
    const line = `▲ קנייה בלייב ${h.symbol} ${n(h.price)}${where ? ` (${where})` : ""}`;
    await db.alert.create({ data: { key: `catch:live:${h.symbol}:${date}`, kind: "enter", symbol: h.symbol, message: `לוכד המניות: ${line} · פריצה מעל ${n(h.trigger)} · SL ${n(p?.stop)}`, href: "/invest/catcher" } });
    blocks.push(buyCaption({ symbol: h.symbol, theme: themeName(h.theme), held: h.held, candidate: h.candidate, plan: p, size: z, research: research[h.symbol], ret63: h.ret63, live: { time, trigger: h.trigger } }, escapeHtml));
    symbols.push(h.symbol);
  }
  // Each hit as a chart image (today's live candle included) with its plan in the caption; text if the image fails.
  for (const [k, block] of blocks.entries()) {
    const caption = `${block}\n${SITE}/invest/catcher`;
    let ok = false;
    try {
      const bars = await barsWithToday(symbols[k]);
      if (bars?.length) ok = await sendTelegramPhoto(chartPng(bars, { symbol: symbols[k], title: `${themeName(hits.find((h) => h.symbol === symbols[k])?.theme)} · בלייב`.replace(/^ · /, "") }), caption);
    } catch (e) {
      console.error("catcher live chart:", symbols[k], e.message);
    }
    if (!ok) await sendTelegram(caption);
  }
  return { open: true, date, checked: todo.length, live: blocks.length };
}
