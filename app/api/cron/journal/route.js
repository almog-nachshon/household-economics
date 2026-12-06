import { updateJournal } from "@/lib/journal-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The nightly update of the signal journal (lib/journal-run.js), from the server's cron (CRON_SECRET).
export async function POST(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("forbidden", { status: 403 });
  try {
    return Response.json(await updateJournal());
  } catch (e) {
    console.error("journal:", e.message);
    return Response.json({ error: e.message }, { status: 502 });
  }
}
