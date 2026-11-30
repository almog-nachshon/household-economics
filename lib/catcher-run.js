import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { ilsRates } from "@/lib/market";
import { CANDIDATES } from "@/lib/portfolio";
import { fetchMarketChart } from "@/lib/market-opportunity-data.mjs";
import { BENCHMARK, THEMES } from "@/lib/catcher-themes.mjs";
import { dollarVolume, plan, ret, signalState, size, themeStrength } from "@/lib/catcher.mjs";
import { escapeHtml, sendTelegram, sendTelegramPhoto } from "@/lib/telegram";
import { chartPng } from "@/lib/chart-image.mjs";
import { buyCaption, sellCaption, summaryText } from "@/lib/catcher-message.mjs";

// The daily stock catcher, run by the server's cron after the US close (/api/cron/catcher). It reads two years of
// daily candles for every theme stock and ETF, the site's candidates and the IBKR holdings, applies the indicator's
// rule (lib/catcher.mjs), ranks the themes, saves what it found, and raises a site alert plus one Telegram message
// for each new BUY (any scanned stock) and SELL (holdings only). London funds are skipped (the rule is for US stocks).
const MIN_DOLLAR_VOLUME = 5e6; // a theme stock needs $5M a day on average to be worth a signal
const RISK_PCT = 1; // the suggested size risks 1% of the account down to the SL
const SITE = process.env.SITE_URL || "https://finance.2.31.65.97.sslip.io";
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));

async function account() {
  const b = await brokerState();
  if (!b) return { held: new Set(), account: null, cash: null };
  // The IBKR report may carry only the base currency's rate; missing ones come from the live market (as in holdings).
  const currencies = [...b.positions.map((p) => p.currency), ...b.cash.map((c) => c.currency), "USD"];
  const live = currencies.some((c) => !b.rates?.[c]) ? await ilsRates(currencies).catch(() => ({})) : {};
  const r = (c) => b.rates?.[c] ?? live[c] ?? (c === "ILS" ? 1 : null);
  const usd = r("USD");
  const ils = b.positions.reduce((t, p) => t + (r(p.currency) ? p.value * r(p.currency) : 0), 0) + b.cash.reduce((t, c) => t + (r(c.currency) ? c.amount * r(c.currency) : 0), 0);
  return {
    held: new Set(b.positions.map((p) => p.symbol)),
    account: usd ? ils / usd : null,
    cash: b.cash.find((c) => c.currency === "USD")?.amount ?? 0,
  };
}

async function charts(symbols, now) {
  const out = new Map();
  const queue = [...symbols];
  const worker = async () => {
    while (queue.length) {
      const s = queue.shift();
      try {
        const c = await fetchMarketChart(s, now, "2y");
        if (c?.bars?.length) out.set(s, c.bars);
      } catch {
        // a symbol that fails is skipped this time
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

export async function runCatcher(now = new Date()) {
  const { held, account: acct, cash } = await account();
  const themeOf = new Map();
  for (const t of THEMES) for (const s of t.stocks) if (!themeOf.has(s)) themeOf.set(s, t);
  const candidates = Object.values(CANDIDATES).filter((c) => c.buyable && !/[=.]/.test(c.symbol)).map((c) => c.symbol);
  const symbols = new Set([BENCHMARK, ...THEMES.flatMap((t) => [t.etf, ...t.stocks]), ...candidates, ...[...held].filter((s) => !/\.L$/.test(s))]);
  const bars = await charts(symbols, now);
  const spy = bars.get(BENCHMARK);
  if (!spy) throw new Error("no SPY candles from Yahoo");
  const date = spy.at(-1).t;
  const state = new Map();
  for (const [s, b] of bars) {
    if (b.at(-1).t !== date) continue; // stale or halted: not today's candle
    const st = signalState(b);
    if (st) state.set(s, { ...st, ret63: ret(b, 63), dollarVolume: dollarVolume(b), nextLo: Math.min(...b.slice(-20).map((x) => x.low)) });
  }

  const spyRet = ret(spy, 63);
  const themes = THEMES.map((t) => {
    const members = t.stocks.map((s) => state.get(s)).filter(Boolean);
    return { key: t.key, name: t.name, etf: t.etf, etfRet: state.get(t.etf)?.ret63 ?? null, count: members.length, ...themeStrength(members, spyRet) };
  }).sort((a, b) => (b.relative ?? -999) - (a.relative ?? -999));
  const rank = new Map(themes.map((t, i) => [t.key, i]));

  const found = [];
  for (const [s, st] of state) {
    if (THEMES.some((t) => t.etf === s) && !themeOf.has(s) && !candidates.includes(s)) continue; // ETFs only measure themes
    const theme = themeOf.get(s);
    const liquid = held.has(s) || candidates.includes(s) || st.dollarVolume >= MIN_DOLLAR_VOLUME;
    const base = { close: st.close, ema200: st.ema200, atr: st.atr, ret63: st.ret63, name: CANDIDATES[s]?.name ?? s, held: held.has(s), candidate: candidates.includes(s) };
    if (st.signal === "buy" && liquid) {
      const p = plan(st.entry, st.stop);
      found.push({ symbol: s, kind: "buy", theme: theme?.key ?? "", data: { ...base, plan: p, size: p && acct ? size({ entry: p.entry, stop: p.stop, account: acct, cash, riskPct: RISK_PCT }) : null } });
    } else if ((st.signal === "sell" || st.signal === "strongSell") && held.has(s)) {
      found.push({ symbol: s, kind: st.signal, theme: theme?.key ?? "", data: base });
    } else if (st.near && liquid) {
      found.push({ symbol: s, kind: "near", theme: theme?.key ?? "", data: { ...base, trigger: st.trigger, distance: (100 * (st.trigger - st.close)) / st.close } });
    }
  }
  for (const f of found) {
    await db.catcherSignal.upsert({
      where: { date_symbol_kind: { date, symbol: f.symbol, kind: f.kind } },
      update: { theme: f.theme, data: JSON.stringify(f.data) },
      create: { date, symbol: f.symbol, kind: f.kind, theme: f.theme, data: JSON.stringify(f.data) },
    });
  }
  // Tomorrow's live watch list (lib/catcher-live.js): no position yet, liquid, and within 3 ATR of the breakout. A live
  // BUY is the price crossing the trigger while above the EMA 200, the same as the indicator on an open candle.
  const watch = [];
  for (const [s, st] of state) {
    if (THEMES.some((t) => t.etf === s) && !themeOf.has(s) && !candidates.includes(s)) continue;
    const liquid = held.has(s) || candidates.includes(s) || st.dollarVolume >= MIN_DOLLAR_VOLUME;
    if (st.dir === 1 || !liquid || !(st.trigger - st.close <= 3 * st.atr)) continue;
    watch.push({ symbol: s, theme: themeOf.get(s)?.key ?? "", trigger: st.trigger, stop: st.nextLo, ema200: st.ema200, atr: st.atr, close: st.close, ret63: st.ret63, name: CANDIDATES[s]?.name ?? s, held: held.has(s), candidate: candidates.includes(s) });
  }
  await db.catcherRun.create({ data: { date, themes: JSON.stringify(themes), scanned: state.size, watch: JSON.stringify(watch) } });

  // Alerts: each new BUY / SELL of this candle once, on the site and in Telegram.
  const fresh = await db.catcherSignal.findMany({ where: { date, kind: { in: ["buy", "sell", "strongSell"] }, notifiedAt: null } });
  const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? "";
  const research = Object.fromEntries((await db.research.findMany({ select: { symbol: true, verdict: true } })).map((r) => [r.symbol, r.verdict]));
  const captions = [];
  for (const f of fresh.sort((a, b) => (rank.get(a.theme) ?? 99) - (rank.get(b.theme) ?? 99))) {
    const d = JSON.parse(f.data);
    captions.push(f.kind === "buy"
      ? buyCaption({ symbol: f.symbol, theme: themeName(f.theme), held: d.held, candidate: d.candidate, plan: d.plan, size: d.size, research: research[f.symbol], ret63: d.ret63 }, escapeHtml)
      : sellCaption({ symbol: f.symbol, kind: f.kind, close: d.close }, escapeHtml));
    const text = f.kind === "buy" ? `▲ קנייה ${f.symbol} ${n(d.close)} · SL ${n(d.plan?.stop)} · TP1 ${n(d.plan?.tp1)}` : `▼ ${f.kind === "strongSell" ? "מכירה חזקה" : "מכירה"} ${f.symbol} ${n(d.close)}`;
    const key = `catch:${f.kind}:${f.symbol}:${date}`;
    if (!(await db.alert.findFirst({ where: { key } }))) {
      await db.alert.create({ data: { key, kind: f.kind === "buy" ? "enter" : "exit", symbol: f.symbol, message: `לוכד המניות: ${text}`, href: "/invest/catcher" } });
    }
  }
  // One chart image per signal (up to PHOTOS, rising themes first; `fresh` is sorted above), then a short summary.
  let sent = false;
  if (captions.length) {
    const PHOTOS = 6;
    for (const [k, f] of fresh.entries()) {
      const b = k < PHOTOS ? bars.get(f.symbol) : null;
      let ok = false;
      try {
        if (b) ok = await sendTelegramPhoto(chartPng(b, { symbol: f.symbol, title: themeName(f.theme) }), captions[k]);
      } catch (e) {
        console.error("catcher chart:", f.symbol, e.message);
      }
      if (!ok) await sendTelegram(captions[k]);
    }
    const near = found.filter((f) => f.kind === "near").map((f) => f.symbol);
    sent = await sendTelegram(summaryText({ date, buys: fresh.filter((f) => f.kind === "buy").map((f) => f.symbol), sells: fresh.filter((f) => f.kind !== "buy").map((f) => f.symbol), near, link: `${SITE}/invest/catcher` }, escapeHtml));
    if (sent) await db.catcherSignal.updateMany({ where: { id: { in: fresh.map((f) => f.id) } }, data: { notifiedAt: new Date() } });
  }
  return { date, scanned: state.size, watch: watch.length, buys: found.filter((f) => f.kind === "buy").length, sells: found.filter((f) => f.kind !== "buy" && f.kind !== "near").length, near: found.filter((f) => f.kind === "near").length, telegram: captions.length ? sent : null };
}
