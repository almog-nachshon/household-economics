import { ibkrEnabled, syncIbkr } from "@/lib/ibkr";
import { logEngine } from "@/lib/engine-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Called by the server's cron every morning (see CLAUDE.md): pulls the IBKR statement and raises the alerts, and logs
// the candidate engine's dated predictions for its forward test. Also every 10 minutes of the trading day with
// ?quick=1&fills=1, so the cash and positions (with today's fills) behind the stock catcher's order sizes stay current.
export async function POST(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("forbidden", { status: 403 });
  // ?quick=1 skips the engine log; ?fills=1 asks IBKR only for today's fills while the statement is under an hour old.
  const params = new URL(req.url).searchParams;
  if (params.get("quick") !== "1") await logEngine().catch((e) => console.error("engine log failed:", e.message));
  if (!ibkrEnabled()) return new Response("IBKR_FLEX_TOKEN / IBKR_FLEX_QUERY_ID are not set", { status: 503 });
  try {
    return Response.json(await syncIbkr({ fills: params.get("fills") === "1" }));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
