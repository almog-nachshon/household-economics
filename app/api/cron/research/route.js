import { db } from "@/lib/db";
import { brokerState } from "@/lib/ibkr";
import { CANDIDATES } from "@/lib/portfolio";
import { pickTargets, researchWindow, saveDaily } from "@/lib/research-daily.mjs";

export const dynamic = "force-dynamic";

// The scheduled pre-market research (lib/research-daily.mjs), for the cloud Claude Code task only, behind
// RESEARCH_PUSH_SECRET. GET: whether now is the hour before pre-market and which symbols to research (tickers and
// names only, no amounts). POST: the research JSON, checked against the fixed rule and saved to Research.
const allowed = (req) => {
  const secret = process.env.RESEARCH_PUSH_SECRET;
  return Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
};

export async function GET(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  const force = new URL(req.url).searchParams.get("force") === "1";
  const window = researchWindow();
  if (!window.run && !force) return Response.json({ ...window, symbols: [] });
  const [broker, contracts, research] = await Promise.all([
    brokerState(),
    db.ibkrContract.findMany({ where: { conid: { not: null } } }),
    db.research.findMany({ select: { symbol: true, verdict: true, asOf: true } }),
  ]);
  const verified = new Set(contracts.map((c) => c.symbol));
  const ok = (c) => !verified.size || verified.has(c.symbol);
  const held = (broker?.positions ?? []).map((p) => ({ symbol: p.symbol, name: CANDIDATES[p.symbol]?.name ?? p.name, bucket: CANDIDATES[p.symbol]?.bucket ?? null }));
  const candidates = Object.values(CANDIDATES).filter((c) => c.buyable && ok(c));
  return Response.json({ ...window, run: true, symbols: pickTargets({ held, candidates, research }) });
}

export async function POST(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  try {
    return Response.json(await saveDaily(db, await req.json()));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
