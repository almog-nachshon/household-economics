import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { intradayMarkdown, readIntradayResearch, recentIntradayResearch } from "@/lib/intraday-research-store.mjs";

export const dynamic = "force-dynamic";

function markdown(text, name) {
  return new Response(text, { headers: {
    "Content-Type": "text/markdown; charset=utf-8",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

export async function GET(request) {
  const query = new URL(request.url).searchParams;
  if (query.get("download") === "baseline") {
    // The baseline report names the real holdings, so it lives in the data volume and stays out of git (CLAUDE.md).
    const name = "stock-research-2026-12-04.md";
    const dir = process.env.INTRADAY_RESEARCH_DIR ?? join(process.cwd(), "data", "intraday-research");
    const data = await readFile(join(dir, name), "utf8").catch(() => readFile(join(process.cwd(), "research", name), "utf8")).catch(() => null);
    if (data == null) return new Response("Baseline research not found", { status: 404 });
    return markdown(data, name);
  }
  const id = query.get("run");
  const report = await readIntradayResearch(id);
  if (!report && (id || query.has("download"))) return new Response("Research snapshot not found", { status: 404 });
  if (report && query.get("download") === "snapshot") {
    return markdown(intradayMarkdown(report), `investment-research-${report.id.replaceAll(":", "-")}.md`);
  }
  return Response.json({ report, history: await recentIntradayResearch() }, { headers: { "Cache-Control": "private, no-store" } });
}
