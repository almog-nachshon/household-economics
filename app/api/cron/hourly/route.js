import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { CANDIDATES } from "@/lib/portfolio";
import { saveDaily } from "@/lib/research-daily.mjs";
import { cleanNews, hourlyWindow, MARKET, newsKey, turnedSell } from "@/lib/hourly.mjs";
import { escapeHtml, sendTelegram } from "@/lib/telegram";

export const dynamic = "force-dynamic";

// The hourly news check on the holdings (lib/hourly.mjs), for the cloud Claude Code task only, behind
// RESEARCH_PUSH_SECRET. GET: whether the US session is on, the holdings with their research (names only, no units or
// amounts) and the news already saved. POST: new news, as site alerts, and the full research of a holding that needed
// one, checked and saved like the morning's. Telegram hears only of a holding whose research turned to "sell".
const SITE = process.env.SITE_URL || "https://finance.2.31.65.97.sslip.io";
const allowed = (req) => {
  const secret = process.env.RESEARCH_PUSH_SECRET;
  return Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
};

export async function GET(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  const window = hourlyWindow();
  if (!window.run && new URL(req.url).searchParams.get("force") !== "1") return Response.json({ ...window, symbols: [] });
  const positions = (await brokerState())?.positions ?? [];
  const [research, known] = await Promise.all([
    db.research.findMany({ where: { symbol: { in: positions.map((p) => p.symbol) } } }),
    db.alert.findMany({ where: { kind: "news", createdAt: { gte: new Date(Date.now() - 3 * 24 * 3600 * 1000) } }, orderBy: { createdAt: "desc" } }),
  ]);
  const by = Object.fromEntries(research.map((r) => [r.symbol, r]));
  return Response.json({
    ...window, run: true, now: new Date().toISOString(),
    symbols: positions.map(({ symbol, name }) => {
      const r = by[symbol];
      return { symbol, name: CANDIDATES[symbol]?.name ?? name, verdict: r?.verdict ?? null, score: r?.score ?? null, asOf: r?.asOf ?? null, priceAtResearch: r?.price ?? null, summary: r?.summary ?? "", components: r ? JSON.parse(r.components) : null };
    }),
    known: known.map((a) => ({ symbol: a.symbol || MARKET, message: a.message, url: a.href })),
  });
}

export async function POST(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  try {
    const { asOf, news, results } = await req.json();
    const held = new Set(((await brokerState())?.positions ?? []).map((p) => p.symbol));
    let added = 0;
    for (const n of cleanNews(news, held)) {
      const key = newsKey(n);
      if (await db.alert.findFirst({ where: { key } })) continue;
      const mark = n.impact === "positive" ? "▲ " : n.impact === "negative" ? "▼ " : "";
      await db.alert.create({ data: { key, kind: "news", symbol: n.symbol === MARKET ? "" : n.symbol, message: `${mark}${n.symbol === MARKET ? "השוק" : n.symbol}: ${String(n.headline_he).slice(0, 300)}`, href: n.url } });
      added++;
    }
    const mine = (Array.isArray(results) ? results : []).filter((r) => held.has(r?.symbol));
    const { saved, skipped } = mine.length ? await saveDaily(db, { asOf, results: mine }) : { saved: [], skipped: [] };
    const sells = turnedSell(saved, held);
    for (const s of sells) {
      const summary = mine.find((r) => r.symbol === s.symbol)?.summary_he ?? "";
      await db.alert.create({ data: { key: `research-sell:${s.symbol}:${asOf}`, kind: "exit", symbol: s.symbol, message: `המחקר אומר למכור את ${s.symbol}: ${summary}`, href: "/invest#folio" } });
      await sendTelegram(`<b>🔴 המחקר עבר ל״למכור״ · ${escapeHtml(s.symbol)}</b>\n${escapeHtml(summary)}\n${SITE}/invest`);
    }
    return Response.json({ news: added, saved, skipped, telegram: sells.length });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
