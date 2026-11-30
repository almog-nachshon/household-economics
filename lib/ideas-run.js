import { db } from "@/lib/db";
import { brokerState, verifyStock } from "@/lib/ibkr";
import { CANDIDATES } from "@/lib/portfolio";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { fetchMarketChart } from "@/lib/market-opportunity-data.mjs";
import { orderPlan, plan, ret, signalState, size } from "@/lib/catcher.mjs";
import { checkResult, saveDaily } from "@/lib/research-daily.mjs";
import { entryAdvice, IDEAS_MAX, ideaWindow } from "@/lib/ideas.mjs";
import { accountUsd } from "@/lib/catcher-live";
import { escapeHtml, sendTelegram, sendTelegramPhoto } from "@/lib/telegram";
import { chartPng } from "@/lib/chart-image.mjs";
import { ideaCaption } from "@/lib/catcher-message.mjs";

// The daily opportunity hunt (lib/ideas.mjs), server side. `ideaContext` tells the cloud task what to leave out and
// what the stock catcher saw last night; `saveIdeas` checks each idea like the morning research, saves its research,
// adds when to enter by the indicator, keeps it on the stock catcher page (CatcherSignal kind "idea"), puts a
// waiting idea on the live watch list, and sends the BUY ideas to Telegram with their chart.
const SITE = process.env.SITE_URL || "https://finance.2.31.65.97.sslip.io";
const DAY = 24 * 3600 * 1000;

export async function ideaContext({ force = false } = {}) {
  const window = ideaWindow();
  if (!window.run && !force) return window;
  const broker = await brokerState();
  const recent = await db.catcherSignal.findMany({ where: { kind: "idea", createdAt: { gte: new Date(Date.now() - 10 * DAY) } }, select: { symbol: true } });
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  const signals = run ? (await db.catcherSignal.findMany({ where: { date: run.date, kind: { in: ["buy", "near"] } } })).map((s) => ({ ...s, d: JSON.parse(s.data) })) : [];
  const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? "";
  const row = (s) => ({ symbol: s.symbol, name: s.d.name, where: themeName(s.theme) || s.d.sector || "", ret3m: s.d.ret63 == null ? null : Math.round(s.d.ret63 * 10) / 10 });
  const mine = (s) => s.d.held || s.d.candidate;
  return {
    ...window,
    run: true,
    exclude: [...new Set([...(broker?.positions ?? []).map((p) => p.symbol), ...Object.keys(CANDIDATES), ...recent.map((r) => r.symbol)])].sort(),
    catcher: run ? {
      date: run.date,
      risingThemes: JSON.parse(run.themes).filter((t) => t.rising).map((t) => t.name),
      buys: signals.filter((s) => s.kind === "buy" && !mine(s)).sort((a, b) => (a.d.rank ?? 999) - (b.d.rank ?? 999)).slice(0, 15).map(row),
      near: signals.filter((s) => s.kind === "near" && !mine(s)).sort((a, b) => (b.d.ret63 ?? -999) - (a.d.ret63 ?? -999)).slice(0, 20).map(row),
    } : null,
  };
}

export async function saveIdeas({ asOf, ideas }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? "") || !Array.isArray(ideas)) throw new Error("asOf (YYYY-MM-DD) and ideas[] are required");
  const skipped = [];
  const ok = [];
  for (const r of ideas.slice(0, IDEAS_MAX)) {
    const symbol = String(r?.symbol ?? "").toUpperCase();
    if (!/^[A-Z]{1,5}$/.test(symbol)) { skipped.push({ symbol: symbol || "?", problem: "a US stock symbol is required" }); continue; }
    const problem = checkResult({ ...r, symbol }) ?? ((await verifyStock(symbol).catch(() => false)) ? null : "not found at IBKR");
    if (problem) { skipped.push({ symbol, problem }); continue; }
    ok.push({ ...r, symbol });
  }
  const { saved, skipped: notSaved } = await saveDaily(db, { asOf, results: ok });
  skipped.push(...notSaved);

  const { account, cash } = await accountUsd().catch(() => ({ account: null, cash: null }));
  const run = await db.catcherRun.findFirst({ orderBy: { at: "desc" } });
  const watch = run ? JSON.parse(run.watch ?? "[]") : [];
  const out = [];
  for (const r of ok.filter((x) => saved.some((s) => s.symbol === x.symbol))) {
    const bars = (await fetchMarketChart(r.symbol, new Date(), "2y").catch(() => null))?.bars ?? null;
    const st = bars?.length ? signalState(bars) : null;
    const advice = entryAdvice(st);
    const p = advice.kind === "now" ? plan(st.close, st.stop) : null;
    const data = {
      name: r.name ?? r.symbol, theme: r.theme_he ?? "", verdict: r.verdict, score: r.score, confidence: r.confidence, summary: r.summary_he ?? "",
      thesis: r.thesis_he ?? "", horizon: r.horizon_he ?? "", risks: r.risks_he ?? "", close: st?.close ?? r.price ?? null, ret63: bars ? ret(bars, 63) : null,
      advice, trigger: st?.trigger ?? null, ema200: st?.ema200 ?? null, plan: p, size: p && account ? size({ entry: p.entry, stop: p.stop, account, cash, riskPct: 1 }) : null,
    };
    await db.catcherSignal.upsert({
      where: { date_symbol_kind: { date: asOf, symbol: r.symbol, kind: "idea" } },
      update: { theme: "", data: JSON.stringify(data) },
      create: { date: asOf, symbol: r.symbol, kind: "idea", theme: "", data: JSON.stringify(data) },
    });
    if (r.verdict === "buy" && advice.watch && !watch.some((w) => w.symbol === r.symbol)) {
      watch.push({ symbol: r.symbol, theme: "", sector: r.theme_he ?? "", trigger: st.trigger, stop: Math.min(...bars.slice(-20).map((b) => b.low)), ema200: st.ema200, atr: st.atr, close: st.close, ret63: data.ret63, name: data.name, held: false, candidate: false, idea: true });
    }
    out.push({ symbol: r.symbol, data, bars });
  }
  if (run) await db.catcherRun.update({ where: { id: run.id }, data: { watch: JSON.stringify(watch) } });

  // Telegram and the site: each BUY idea with its chart; the rest in one line.
  const buys = out.filter((o) => o.data.verdict === "buy");
  for (const o of buys) {
    const key = `catch:idea:${o.symbol}:${asOf}`;
    if (!(await db.alert.findFirst({ where: { key } }))) {
      await db.alert.create({ data: { key, kind: "enter", symbol: o.symbol, message: `💡 הזדמנות חדשה: ${o.symbol} · ${o.data.advice.text}`, href: "/invest/catcher" } });
    }
    const order = o.data.plan && account ? orderPlan({ price: o.data.close, plan: o.data.plan, account, cash }) : null;
    const caption = `${ideaCaption({ symbol: o.symbol, ...o.data, order }, escapeHtml)}\n${SITE}/invest/catcher`;
    let sent = false;
    try {
      if (o.bars?.length) sent = await sendTelegramPhoto(chartPng(o.bars, { symbol: o.symbol, title: `💡 הזדמנות · ${o.data.theme}` }), caption);
    } catch (e) {
      console.error("idea chart:", o.symbol, e.message);
    }
    if (!sent) await sendTelegram(caption);
  }
  const others = out.filter((o) => o.data.verdict !== "buy");
  if (out.length) {
    await sendTelegram([
      `<b>💡 הזדמנויות היום · ${asOf.split("-").reverse().slice(0, 2).join("/")}</b>`,
      buys.length ? `🟢 לקנות: ${buys.map((o) => escapeHtml(o.symbol)).join(", ")}` : "אין היום הזדמנות שעברה את כלל הקנייה",
      others.length ? `נבדקו ולא עברו: ${others.map((o) => `${escapeHtml(o.symbol)} (${o.data.verdict === "sell" ? "🔴" : "🟡"})`).join(", ")}` : null,
      `${SITE}/invest/catcher`,
    ].filter(Boolean).join("\n"));
  }
  return { saved: out.map((o) => ({ symbol: o.symbol, verdict: o.data.verdict, entry: o.data.advice.kind })), skipped };
}
