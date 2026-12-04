import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { ilsRates } from "@/lib/market";
import { CANDIDATES } from "@/lib/portfolio";
import { fetchMarketChart } from "@/lib/market-opportunity-data.mjs";
import { BENCHMARK, THEMES } from "@/lib/catcher-themes.mjs";
import { marketUniverse } from "@/lib/catcher-universe";
import { dollarVolume, orderPlan, plan, ret, signalState, size, themeStrength, tpOf } from "@/lib/catcher.mjs";
import { escapeHtml, sendTelegram, sendTelegramPhoto } from "@/lib/telegram";
import { chartPng } from "@/lib/chart-image.mjs";
import { buyCaption, sellCaption, summaryText } from "@/lib/catcher-message.mjs";
import { recentSignals } from "@/lib/catcher-live";
import { repeats, worthTelegram } from "@/lib/alert-policy.mjs";

// The daily stock catcher, run by the server's cron after the US close (/api/cron/catcher). It reads two years of
// daily candles for the whole US market worth $2B or more (lib/catcher-universe.js), the theme stocks and ETFs, the
// site's candidates and the IBKR holdings, applies the indicator's rule (lib/catcher.mjs), ranks the themes and the
// signals, saves what it found, and sends the strongest new BUYs (and every SELL of a holding) to Telegram as chart
// images, with the rest in one summary. London funds are skipped (the rule is for US stocks).
const MIN_DOLLAR_VOLUME = 5e6; // a theme stock needs $5M a day on average to be worth a signal
const MARKET_DOLLAR_VOLUME = 2e7; // a stock from the wider market needs $20M a day
const RISK_PCT = 1; // the suggested size risks 1% of the account down to the SL
const PHOTOS = 3; // BUY chart images a night; the rest are listed in the summary
const WATCH_MAX = 250; // the live watch list, closest to their breakout first (lib/catcher-live.js)
const SITE = process.env.SITE_URL || "https://finance.2.31.65.97.sslip.io";
const n = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));

async function account() {
  const b = await brokerState();
  if (!b) return { held: new Set(), positions: new Map(), account: null, cash: null };
  // The IBKR report may carry only the base currency's rate; missing ones come from the live market (as in holdings).
  const currencies = [...b.positions.map((p) => p.currency), ...b.cash.map((c) => c.currency), "USD"];
  const live = currencies.some((c) => !b.rates?.[c]) ? await ilsRates(currencies).catch(() => ({})) : {};
  const r = (c) => b.rates?.[c] ?? live[c] ?? (c === "ILS" ? 1 : null);
  const usd = r("USD");
  const ils = b.positions.reduce((t, p) => t + (r(p.currency) ? p.value * r(p.currency) : 0), 0) + b.cash.reduce((t, c) => t + (r(c.currency) ? c.amount * r(c.currency) : 0), 0);
  return {
    held: new Set(b.positions.map((p) => p.symbol)),
    positions: new Map(b.positions.map((p) => [p.symbol, p])),
    account: usd ? ils / usd : null,
    cash: b.cash.find((c) => c.currency === "USD")?.amount ?? 0,
  };
}

// The state of every symbol whose last candle is `date`, worked out as each chart arrives so that two thousand charts
// are never held in memory together.
async function scan(symbols, date, now) {
  const out = new Map();
  const queue = [...symbols];
  const worker = async () => {
    while (queue.length) {
      const s = queue.shift();
      try {
        const b = (await fetchMarketChart(s, now, "2y"))?.bars;
        if (!b?.length || b.at(-1).t !== date) continue; // stale or halted: not today's candle
        const st = signalState(b);
        if (st) out.set(s, { ...st, ret63: ret(b, 63), dollarVolume: dollarVolume(b), nextLo: Math.min(...b.slice(-20).map((x) => x.low)) });
      } catch {
        // a symbol that fails is skipped this time
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
}

// `notify: false` scans and saves without site alerts or Telegram (a manual check).
export async function runCatcher(now = new Date(), { notify = true } = {}) {
  const { held, positions, account: acct, cash } = await account();
  const themeOf = new Map();
  for (const t of THEMES) for (const s of t.stocks) if (!themeOf.has(s)) themeOf.set(s, t);
  const candidates = Object.values(CANDIDATES).filter((c) => c.buyable && !/[=.]/.test(c.symbol)).map((c) => c.symbol);
  let market = new Map();
  let problem = "";
  try {
    market = await marketUniverse();
  } catch (e) {
    problem = `whole market skipped: ${e.message}`;
    console.error("catcher universe:", e.message);
  }
  const spyBars = (await fetchMarketChart(BENCHMARK, now, "2y").catch(() => null))?.bars;
  if (!spyBars?.length) throw new Error("no SPY candles from Yahoo");
  const date = spyBars.at(-1).t;
  const spyRet = ret(spyBars, 63);
  const symbols = new Set([...THEMES.flatMap((t) => [t.etf, ...t.stocks]), ...candidates, ...[...held].filter((s) => !/\.L$/.test(s)), ...market.keys()]);
  symbols.delete(BENCHMARK);
  const state = await scan(symbols, date, now);

  const themes = THEMES.map((t) => {
    const members = t.stocks.map((s) => state.get(s)).filter(Boolean);
    return { key: t.key, name: t.name, etf: t.etf, etfRet: state.get(t.etf)?.ret63 ?? null, count: members.length, ...themeStrength(members, spyRet) };
  }).sort((a, b) => (b.relative ?? -999) - (a.relative ?? -999));
  const rank = new Map(themes.map((t, i) => [t.key, i]));
  const rising = new Set(themes.filter((t) => t.rising).map((t) => t.key));

  const etfOnly = (s) => THEMES.some((t) => t.etf === s) && !themeOf.has(s) && !candidates.includes(s); // ETFs only measure themes
  const tracked = (s) => held.has(s) || candidates.includes(s) || themeOf.has(s);
  const liquid = (s, st) => held.has(s) || candidates.includes(s) || st.dollarVolume >= (themeOf.has(s) ? MIN_DOLLAR_VOLUME : MARKET_DOLLAR_VOLUME);
  // Order of importance: held or a site candidate, then a stock of a rising theme, then any other theme stock, then
  // the wider market; within each, the strongest 3 months first.
  const group = (s) => (held.has(s) || candidates.includes(s) ? 0 : rising.has(themeOf.get(s)?.key) ? 1 : themeOf.has(s) ? 2 : 3);
  const byImportance = (a, b) => group(a.symbol) - group(b.symbol) || (b.data.ret63 ?? -999) - (a.data.ret63 ?? -999);

  const found = [];
  for (const [s, st] of state) {
    if (etfOnly(s)) continue;
    const theme = themeOf.get(s);
    const base = {
      close: st.close, ema200: st.ema200, atr: st.atr, ret63: st.ret63, name: CANDIDATES[s]?.name ?? market.get(s)?.name ?? s,
      sector: theme ? "" : market.get(s)?.sector ?? "", held: held.has(s), candidate: candidates.includes(s),
    };
    if (st.signal === "buy" && liquid(s, st)) {
      const p = plan(st.entry, st.stop);
      found.push({ symbol: s, kind: "buy", theme: theme?.key ?? "", data: { ...base, plan: p, size: p && acct ? size({ entry: p.entry, stop: p.stop, account: acct, cash, riskPct: RISK_PCT }) : null } });
    } else if ((st.signal === "sell" || st.signal === "strongSell") && held.has(s)) {
      found.push({ symbol: s, kind: st.signal, theme: theme?.key ?? "", data: base });
    } else if (st.near && liquid(s, st)) {
      found.push({ symbol: s, kind: "near", theme: theme?.key ?? "", data: { ...base, trigger: st.trigger, distance: (100 * (st.trigger - st.close)) / st.close } });
    }
  }
  found.sort(byImportance);
  found.filter((f) => f.kind === "buy").forEach((f, i) => { f.data.rank = i + 1; });
  for (const f of found) {
    await db.catcherSignal.upsert({
      where: { date_symbol_kind: { date, symbol: f.symbol, kind: f.kind } },
      update: { theme: f.theme, data: JSON.stringify(f.data) },
      create: { date, symbol: f.symbol, kind: f.kind, theme: f.theme, data: JSON.stringify(f.data) },
    });
  }
  // Tomorrow's live watch list (lib/catcher-live.js): no position yet, liquid, and near the breakout: theme stocks,
  // candidates and holdings within 3 ATR; the wider market within 1.5 ATR and only when stronger than SPY over 3
  // months. Closest first, up to WATCH_MAX. A live BUY is the price crossing the trigger while above the EMA 200.
  const watch = [];
  for (const [s, st] of state) {
    if (etfOnly(s) || st.dir === 1 || !liquid(s, st)) continue;
    const atrs = (st.trigger - st.close) / st.atr;
    if (!(atrs <= (tracked(s) ? 3 : 1.5)) || (!tracked(s) && !(st.ret63 > spyRet))) continue;
    watch.push({
      symbol: s, theme: themeOf.get(s)?.key ?? "", sector: themeOf.has(s) ? "" : market.get(s)?.sector ?? "", trigger: st.trigger, stop: st.nextLo,
      ema200: st.ema200, atr: st.atr, close: st.close, ret63: st.ret63, atrs, name: CANDIDATES[s]?.name ?? market.get(s)?.name ?? s, held: held.has(s), candidate: candidates.includes(s),
    });
  }
  watch.sort((a, b) => (tracked(a.symbol) ? 0 : 1) - (tracked(b.symbol) ? 0 : 1) || a.atrs - b.atrs);
  watch.splice(WATCH_MAX);
  // Holdings: the indicator's exit line (the 20-day low the next close is measured against), for the live check of a
  // break below it (lib/catcher-live.js) and the exit lines on the investments page.
  for (const [s, st] of state) {
    if (!held.has(s)) continue;
    watch.push({ symbol: s, exit: true, exitBelow: st.nextLo, dir: st.dir, ema200: st.ema200, atr: st.atr, close: st.close, theme: themeOf.get(s)?.key ?? "", name: CANDIDATES[s]?.name ?? market.get(s)?.name ?? s, held: true });
  }
  // The indicator's state of every candidate and holding, so the investments page buys a stock only at an entry point
  // (lib/catcher-picks.js entryGate).
  const states = {};
  for (const s of [...candidates, ...held]) {
    const st = state.get(s);
    if (st) states[s] = { dir: st.dir, signal: st.signal, trigger: st.trigger, exitBelow: st.nextLo, close: st.close, ema200: st.ema200, entryDate: st.entryDate, entry: st.entry, stop: st.stop };
  }
  await db.catcherRun.create({ data: { date, themes: JSON.stringify(themes), scanned: state.size, problem, watch: JSON.stringify(watch), states: JSON.stringify(states) } });

  // Alerts: the new SELLs of holdings and the strongest new BUYs as chart images, on the site and in Telegram; the
  // other BUYs in one summary message and one site alert.
  const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? "";
  const where = (f, d) => themeName(f.theme) || (d.sector ? `שוק רחב · ${d.sector}` : "שוק רחב");
  const fresh = (await db.catcherSignal.findMany({ where: { date, kind: { in: ["buy", "sell", "strongSell"] }, notifiedAt: null } }))
    .map((f) => ({ ...f, data: JSON.parse(f.data) }))
    .sort((a, b) => (a.kind === "buy" ? 1 : 0) - (b.kind === "buy" ? 1 : 0) || byImportance(a, b));
  if (!fresh.length || !notify) return result();
  const research = Object.fromEntries((await db.research.findMany({ select: { symbol: true, verdict: true } })).map((r) => [r.symbol, r.verdict]));
  const heldNow = (sym, price) => {
    const p = positions.get(sym);
    return p ? { units: p.units, value: p.units * price, profit: p.cost ? p.units * price - p.cost : null } : {};
  };
  // Images only for what Telegram has not had yet (a live alert of the last days counts) and, among the BUYs, for what
  // matters: every SELL of a holding, and up to PHOTOS BUYs. The summary names them all.
  const old = repeats(await recentSignals(now), { notified: true });
  const isNew = (f) => !(f.kind === "buy" ? old.buys : old.sells).has(f.symbol);
  const pickedBuys = fresh.filter((f) => f.kind === "buy" && isNew(f) && worthTelegram({ ...f.data, theme: f.theme }, research[f.symbol])).slice(0, PHOTOS);
  const top = fresh.filter((f) => (f.kind === "buy" ? pickedBuys.includes(f) : isNew(f)));
  const rest = fresh.filter((f) => f.kind === "buy" && !top.includes(f));
  for (const f of top) {
    const d = f.data;
    const caption = f.kind === "buy"
      ? buyCaption({ symbol: f.symbol, name: d.name, theme: where(f, d), held: d.held, candidate: d.candidate, plan: d.plan, order: acct ? orderPlan({ price: d.close, plan: d.plan, account: acct, cash }) : null, research: research[f.symbol], ret63: d.ret63 }, escapeHtml)
      : sellCaption({ symbol: f.symbol, kind: f.kind, close: d.close, ...heldNow(f.symbol, d.close) }, escapeHtml);
    const text = f.kind === "buy" ? `▲ קנייה ${f.symbol} ${n(d.close)} · SL ${n(d.plan?.stop)} · TP ${n(tpOf(d.plan))}` : `▼ ${f.kind === "strongSell" ? "מכירה חזקה" : "מכירה"} ${f.symbol} ${n(d.close)}`;
    const key = `catch:${f.kind}:${f.symbol}:${date}`;
    if (!(await db.alert.findFirst({ where: { key } }))) {
      await db.alert.create({ data: { key, kind: f.kind === "buy" ? "enter" : "exit", symbol: f.symbol, message: `לוכד המניות: ${text}`, href: "/invest/catcher" } });
    }
    let ok = false;
    try {
      const b = (await fetchMarketChart(f.symbol, now, "2y"))?.bars;
      if (b?.length) ok = await sendTelegramPhoto(chartPng(b, { symbol: f.symbol, title: where(f, d) }), caption);
    } catch (e) {
      console.error("catcher chart:", f.symbol, e.message);
    }
    if (!ok) await sendTelegram(caption);
  }
  if (rest.length && !(await db.alert.findFirst({ where: { key: `catch:more:${date}` } }))) {
    await db.alert.create({ data: { key: `catch:more:${date}`, kind: "enter", symbol: rest[0].symbol, message: `לוכד המניות: עוד ${rest.length} קניות (${rest.slice(0, 8).map((f) => f.symbol).join(", ")}${rest.length > 8 ? "…" : ""})`, href: "/invest/catcher" } });
  }
  const near = found.filter((f) => f.kind === "near").map((f) => f.symbol);
  // The themes to complete, the three best entries and the status of the holdings, the same as the status messages
  // of the day (lib/brief-run.js): an image of tables after the summary, or as text in the summary when it fails.
  let status = [];
  let board = null;
  try {
    const [{ buildBrief }, { nightTexts }] = await Promise.all([import("@/lib/brief-run"), import("@/lib/brief.mjs")]);
    board = await buildBrief(now);
    status = nightTexts(board, escapeHtml);
  } catch (e) {
    console.error("catcher summary status:", e.message);
  }
  let imaged = false;
  if (board) {
    const { briefPng } = await import("@/lib/brief-image.mjs");
    try {
      briefPng(board, { slot: "night" });
      imaged = true;
    } catch (e) {
      console.error("catcher summary image:", e.message);
    }
  }
  const sent = await sendTelegram(summaryText({ status: imaged ? [] : status, date, scanned: state.size, buys: fresh.filter((f) => f.kind === "buy").map((f) => f.symbol), sells: fresh.filter((f) => f.kind !== "buy").map((f) => f.symbol), near, link: `${SITE}/invest/catcher` }, escapeHtml));
  if (imaged) {
    const { sendStatusImage } = await import("@/lib/brief-run");
    if (!(await sendStatusImage(board, "night"))) await sendTelegram(status.join("\n\n"));
  }
  if (sent) await db.catcherSignal.updateMany({ where: { id: { in: fresh.map((f) => f.id) } }, data: { notifiedAt: new Date() } });
  return result(sent);

  function result(telegram = null) {
    return { date, scanned: state.size, market: market.size, watch: watch.length, buys: found.filter((f) => f.kind === "buy").length, sells: found.filter((f) => f.kind !== "buy" && f.kind !== "near").length, near: found.filter((f) => f.kind === "near").length, telegram, problem: problem || undefined };
  }
}
