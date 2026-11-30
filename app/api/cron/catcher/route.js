import { runCatcher } from "@/lib/catcher-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The daily stock catcher, called by the server's cron after the US close (CRON_SECRET, like /api/cron/ibkr).
export async function POST(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("forbidden", { status: 403 });
  try {
    return Response.json(await runCatcher(new Date(), { notify: new URL(req.url).searchParams.get("quiet") !== "1" }));
  } catch (e) {
    console.error("catcher:", e.message);
    return Response.json({ error: e.message }, { status: 502 });
  }
}
