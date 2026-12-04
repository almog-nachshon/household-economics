import { db } from "@/lib/db";
import { CANDIDATES } from "@/lib/investment-candidates.mjs";
import { researchSlot } from "@/lib/intraday-research.mjs";
import { readIntradayResearch } from "@/lib/intraday-research-store.mjs";
import { compareResearch, saveResearchPairs } from "@/lib/research-synthesis.mjs";

export const dynamic = "force-dynamic";
const isAllowed = (req) => Boolean(process.env.RESEARCH_PUSH_SECRET)
  && req.headers.get("authorization") === `Bearer ${process.env.RESEARCH_PUSH_SECRET}`;

export async function GET(req) {
  if (!isAllowed(req)) return new Response("forbidden", { status: 403 });
  const now = new Date();
  const slot = researchSlot(now);
  if (!slot) return Response.json({ symbols: [] });
  const [broker, legacy, claude, gpt, syntheses, market] = await Promise.all([
    db.brokerState.findFirst({ select: { asOf: true, positions: true } }),
    db.investPick.findMany({ select: { symbol: true }, distinct: ["symbol"] }),
    db.research.findMany(), db.researchGpt.findMany(), db.researchSynthesis.findMany(), readIntradayResearch(),
  ]);
  const by = (rows) => new Map(rows.map((r) => [r.symbol, r]));
  const cs = by(claude), gs = by(gpt), ss = by(syntheses), feed = by(market?.rows ?? []);
  const held = broker?.asOf ? JSON.parse(broker.positions) : legacy;
  const owned = by(held);
  const symbols = [...new Set([...owned.keys(), ...Object.keys(CANDIDATES)])].map((symbol) => {
    const c = cs.get(symbol), g = gs.get(symbol), s = ss.get(symbol);
    const status = compareResearch(c, g, s, now);
    const m = feed.get(symbol);
    const latestReview = status.final?.reviewedAt ?? null;
    const material = m?.news.find((n) => +new Date(n.at) > +latestReview
      && /\b(quarter|earnings|guidance|acquisition|merger|files for bankruptcy|tender offer|stock split|regulatory approval)\b/i.test(n.title));
    const age = +now - +(latestReview ?? 0);
    const eligible = age > 24 * 3_600_000 || (material && age > 2 * 3_600_000);
    return { symbol, name: owned.get(symbol)?.name ?? CANDIDATES[symbol]?.name ?? symbol, held: owned.has(symbol),
      previous: latestReview, eligible, material: material?.title ?? null, quoteAt: m?.quote?.at ?? null };
  }).filter((r) => r.eligible)
    .sort((a, b) => Number(b.held) - Number(a.held) || Number(Boolean(b.material)) - Number(Boolean(a.material)) || +a.previous - +b.previous)
    .slice(0, 2);
  return Response.json({ date: slot.date, symbols });
}

export async function POST(req) {
  if (!isAllowed(req)) return new Response("forbidden", { status: 403 });
  try {
    const body = await req.text();
    if (Buffer.byteLength(body) > 512_000) return new Response("report too large", { status: 413 });
    const result = await saveResearchPairs(db, JSON.parse(body));
    return Response.json(result, { status: result.saved.length ? 200 : 422 });
  } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
}
