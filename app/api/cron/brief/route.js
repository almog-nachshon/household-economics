import { briefEmail, sendBrief } from "@/lib/brief-run";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// The status before the US open (lib/brief-run.js). POST: the server's cron (CRON_SECRET), sends it to Telegram in the
// 09:xx New York hour of a trading day (?force=1 = now). GET: the cloud task (RESEARCH_PUSH_SECRET), returns it as an
// email {subject, body} without units or amounts.
const allowed = (req, secret) => Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;

async function answer(make) {
  try {
    return Response.json(await make());
  } catch (e) {
    console.error("brief:", e.message);
    return Response.json({ error: e.message }, { status: 502 });
  }
}

export async function POST(req) {
  if (!allowed(req, process.env.CRON_SECRET)) return new Response("forbidden", { status: 403 });
  return answer(() => sendBrief({ force: new URL(req.url).searchParams.get("force") === "1" }));
}

export async function GET(req) {
  if (!allowed(req, process.env.RESEARCH_PUSH_SECRET)) return new Response("forbidden", { status: 403 });
  return answer(briefEmail);
}
