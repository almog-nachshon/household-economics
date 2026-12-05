import { db } from "@/lib/db";
import { brokerState, verifyStock } from "@/lib/ibkr";
import { THEMES } from "@/lib/catcher-themes.mjs";
import { CANDIDATES } from "@/lib/portfolio";
import { duplicateOf } from "@/lib/overlap";
import { researchVerdicts } from "@/lib/research";
import { compareResearch } from "@/lib/research-synthesis.mjs";
import { entryGate, freshRun } from "@/lib/catcher-picks";
import { newYorkClock } from "@/lib/research-daily.mjs";
import { escapeHtml, sendTelegram } from "@/lib/telegram";

const SITE = process.env.SITE_URL || "https://finance.2.31.65.97.sslip.io";
import { pickRolling, pickTargets, researchWindow, rollingWindow, saveDaily } from "@/lib/research-daily.mjs";

export const dynamic = "force-dynamic";

// The scheduled pre-market research (lib/research-daily.mjs), for the cloud Claude Code task only, behind
// RESEARCH_PUSH_SECRET. GET: whether now is the hour before pre-market and which symbols to research (holdings, then
// the stock catcher's fresh BUYs, then candidates; tickers and names only, no amounts). ?slot=rolling: the hourly
// research of the trading day (07-17 New York), a few symbols with ChatGPT's latest research on each for the
// cross-check (lib/research-daily.mjs pickRolling). POST: the research JSON, checked against the fixed rule and saved
// to Research.
const allowed = (req) => {
  const secret = process.env.RESEARCH_PUSH_SECRET;
  return Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
};

export async function GET(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  const q = new URL(req.url).searchParams;
  const force = q.get("force") === "1";
  const rolling = q.get("slot") === "rolling";
  const window = rolling ? rollingWindow() : researchWindow();
  if (!window.run && !force) return Response.json({ ...window, symbols: [] });
  const [broker, contracts, rows, gptRows] = await Promise.all([
    brokerState(),
    db.ibkrContract.findMany({ where: { conid: { not: null } } }),
    db.research.findMany({ select: { symbol: true, verdict: true, asOf: true, sources: true } }),
    db.researchGpt.findMany({ select: { symbol: true, verdict: true, score: true, asOf: true, summary: true, reasons: true } }),
  ]);
  const count = (s) => {
    try {
      return JSON.parse(s).length;
    } catch {
      return 0;
    }
  };
  const research = rows.map((r) => ({ symbol: r.symbol, verdict: r.verdict, asOf: r.asOf, sources: count(r.sources) }));
  const verified = new Set(contracts.map((c) => c.symbol));
  const ok = (c) => !verified.size || verified.has(c.symbol);
  const held = (broker?.positions ?? []).map((p) => ({ symbol: p.symbol, name: CANDIDATES[p.symbol]?.name ?? p.name, bucket: CANDIDATES[p.symbol]?.bucket ?? null }));
  const candidates = Object.values(CANDIDATES).filter((c) => c.buyable && ok(c));
  // Stocks the stock catcher marked BUY (nightly or live) in the last 4 days, newest first, each verified at IBKR.
  // The newest day first and, within a day, the catcher's own order of importance (rank; live breakouts have none).
  const rankOf = (s) => JSON.parse(s.data).rank ?? 0;
  const signals = (await db.catcherSignal.findMany({ where: { kind: { in: ["buy", "live"] }, createdAt: { gte: new Date(Date.now() - 4 * 24 * 3600 * 1000) } } }))
    .sort((a, b) => b.date.localeCompare(a.date) || rankOf(a) - rankOf(b));
  const themeName = (k) => THEMES.find((t) => t.key === k)?.name ?? null;
  const caught = [];
  for (const s of signals) {
    if (caught.some((c) => c.symbol === s.symbol) || /[=.]/.test(s.symbol)) continue;
    if (!verified.has(s.symbol) && !(await verifyStock(s.symbol).catch(() => false))) continue;
    caught.push({ symbol: s.symbol, name: CANDIDATES[s.symbol]?.name ?? JSON.parse(s.data).name ?? s.symbol, bucket: CANDIDATES[s.symbol]?.bucket ?? themeName(s.theme), at: s.createdAt });
  }
  if (rolling) {
    // ChatGPT's latest research of each picked symbol goes with it: the task researches on its own first, then compares.
    const gpt = gptRows.map((g) => ({ ...g, reasons: (() => { try { return JSON.parse(g.reasons); } catch { return []; } })() }));
    // Funds that duplicate the core (lib/overlap.js) are never bought, so they take no place in the hourly research.
    const buyable = candidates.filter((c) => !duplicateOf(c.symbol));
    // Two runs an hour can overlap: what one took is claimed for 50 minutes (or until it is saved) and the other skips it.
    const claims = (globalThis.researchClaims ??= new Map());
    for (const [s, until] of claims) if (until < Date.now()) claims.delete(s);
    // A stock with a Claude + ChatGPT synthesis of the last 24 hours (scripts/run-paired-research.mjs) is skipped: new
    // research here would change the pair and void that synthesis (the user's choice, 2026-12-05).
    const [full, fullGpt, syntheses] = await Promise.all([db.research.findMany(), db.researchGpt.findMany(), db.researchSynthesis.findMany()]);
    const gptOf = new Map(fullGpt.map((g) => [g.symbol, g]));
    const synOf = new Map(syntheses.map((x) => [x.symbol, x]));
    const fresh = full.filter((c) => {
      const st = compareResearch(c, gptOf.get(c.symbol), synOf.get(c.symbol));
      return st.final && Date.now() - new Date(st.final.reviewedAt) < 24 * 3600 * 1000;
    }).map((c) => c.symbol);
    const symbols = pickRolling({ held, caught, candidates: buyable, research, gpt, skip: new Set([...claims.keys(), ...fresh]) });
    for (const s of symbols) claims.set(s.symbol, Date.now() + 50 * 60 * 1000);
    return Response.json({ ...window, run: true, symbols });
  }
  return Response.json({ ...window, run: true, symbols: pickTargets({ held, caught, candidates, research }) });
}

export async function POST(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  try {
    const before = await researchVerdicts();
    const result = await saveDaily(db, await req.json());
    for (const s of result.saved) globalThis.researchClaims?.delete(s.symbol);
    return Response.json({ ...result, telegram: await announce(before, result.saved) });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}

// What the new research changed, sent at once (the user's rule: only a sell of a holding or a new entry): a holding
// whose combined verdict (Claude and ChatGPT, lib/research.js) turned to sell, and a stock that turned to buy while
// the indicator gives an entry (a BUY of the last scan still fresh, or a live breakout today). Once per symbol a day,
// on the site too.
async function announce(before, saved) {
  if (!saved.length) return [];
  const [after, broker, gate, run] = await Promise.all([researchVerdicts(), brokerState().catch(() => null), entryGate().catch(() => () => "no gate"), db.catcherRun.findFirst({ orderBy: { at: "desc" } })]);
  const day = newYorkClock().date;
  const signals = await db.catcherSignal.findMany({ where: { OR: [...(freshRun(run) ? [{ date: run.date, kind: "buy" }] : []), { date: day, kind: "live" }] }, select: { symbol: true } });
  const entry = new Set(signals.map((x) => x.symbol));
  const held = new Set((broker?.positions ?? []).map((p) => p.symbol));
  const rows = Object.fromEntries((await db.research.findMany({ where: { symbol: { in: saved.map((x) => x.symbol) } }, select: { symbol: true, summary: true } })).map((x) => [x.symbol, x.summary]));
  const sent = [];
  for (const { symbol } of saved) {
    const was = before[symbol];
    const now = after[symbol];
    const sell = held.has(symbol) && now === "sell" && was !== "sell";
    const buy = !held.has(symbol) && now === "buy" && was !== "buy" && entry.has(symbol) && !gate(symbol);
    if (!sell && !buy) continue;
    const key = `research-${sell ? "sell" : "enter"}:${symbol}:${day}`;
    if (await db.alert.findFirst({ where: { key } })) continue;
    const summary = String(rows[symbol] ?? "").slice(0, 300);
    await db.alert.create({ data: { key, kind: sell ? "exit" : "enter", symbol, message: sell ? `המחקר (Claude + ChatGPT) אומר למכור את ${symbol}: ${summary}` : `כניסה: ${symbol}, מחקר 🟢 ונקודת כניסה של האינדיקטור`, href: sell ? "/invest#folio" : "/invest/catcher" } });
    const ok = await sendTelegram(sell
      ? `<b>🔴 למכור · ${escapeHtml(symbol)}</b>
המחקר המשוקלל (Claude + ChatGPT) עבר ל״למכור״
${escapeHtml(summary)}
${SITE}/invest`
      : `<b>🟢 כניסה חדשה · ${escapeHtml(symbol)}</b>
המחקר המשוקלל (Claude + ChatGPT) עבר ל״לקנות״, והאינדיקטור בנקודת כניסה
${escapeHtml(summary)}
${SITE}/invest/catcher`);
    sent.push({ symbol, kind: sell ? "sell" : "enter", ok });
  }
  return sent;
}
