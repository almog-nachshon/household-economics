import { briefEmail, sendBrief } from "@/lib/brief-run";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// The day's status (lib/brief-run.js). POST: the server's cron (CRON_SECRET), sends it to Telegram, ?slot=morning at 09:30
// in Israel or ?slot=open twenty minutes after the US open, on trading days (?force=1 = now, ?dry=1 = the text only). GET: the cloud task (RESEARCH_PUSH_SECRET), returns it as an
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
  const q = new URL(req.url).searchParams;
  const slot = q.get("slot") === "morning" ? "morning" : "open";
  return answer(() => sendBrief({ slot, force: q.get("force") === "1", dry: q.get("dry") === "1" }));
}

export async function GET(req) {
  if (!allowed(req, process.env.RESEARCH_PUSH_SECRET)) return new Response("forbidden", { status: 403 });
  return answer(briefEmail);
}
