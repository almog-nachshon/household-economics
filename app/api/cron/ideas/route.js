import { ideaContext, saveIdeas } from "@/lib/ideas-run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The daily opportunity hunt (lib/ideas.mjs, lib/ideas-run.js), for the cloud Claude Code task only, behind
// RESEARCH_PUSH_SECRET. GET: whether now is the hour before the open, what to leave out, and what the stock catcher
// saw (tickers, names and returns only, no amounts). POST: the researched ideas, checked and saved.
const allowed = (req) => {
  const secret = process.env.RESEARCH_PUSH_SECRET;
  return Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
};

export async function GET(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  return Response.json(await ideaContext({ force: new URL(req.url).searchParams.get("force") === "1" }));
}

export async function POST(req) {
  if (!allowed(req)) return new Response("forbidden", { status: 403 });
  try {
    return Response.json(await saveIdeas(await req.json()));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
