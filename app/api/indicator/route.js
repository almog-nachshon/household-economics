import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";

export async function GET() {
  const script = await readFile(join(process.cwd(), "research", "household-signals.pine"), "utf8");
  return new Response(script, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": 'attachment; filename="bayit2030-signals.pine"',
    },
  });
}
