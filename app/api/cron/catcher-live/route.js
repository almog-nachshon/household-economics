import { runCatcherLive } from "@/lib/catcher-live";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// The live stock catcher, called by the server's cron every 5 minutes; it does nothing outside the US session.
export async function POST(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("forbidden", { status: 403 });
  try {
    return Response.json(await runCatcherLive());
  } catch (e) {
    console.error("catcher live:", e.message);
    return Response.json({ error: e.message }, { status: 502 });
  }
}
