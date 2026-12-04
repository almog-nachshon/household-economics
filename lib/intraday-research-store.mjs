import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const directory = () => process.env.INTRADAY_RESEARCH_DIR ?? join(process.cwd(), "data", "intraday-research");
const validId = (id) => /^\d{4}-\d{2}-\d{2}T\d{2}:[0-5]0:00\.000Z$/.test(id);
const filename = (id) => id.replaceAll(":", "_") + ".json";

async function read(path) {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; return null; }
}

export function readIntradayResearch(id) {
  if (id == null) return read(join(directory(), "latest.json"));
  if (!validId(id)) return null;
  return read(join(directory(), id.slice(0, 10), filename(id)));
}

export async function recentIntradayResearch() {
  try {
    const root = directory();
    const days = (await readdir(root)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse().slice(0, 2);
    const files = await Promise.all(days.map(async (d) => readdir(join(root, d))));
    return files.flat().map((f) => f.replace(/\.json$/, "").replaceAll("_", ":")).filter(validId).sort().reverse().slice(0, 24);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}

async function atomicWrite(path, data) {
  const draft = `${path}.${randomUUID()}.tmp`;
  await writeFile(draft, data, { flag: "wx", mode: 0o600 });
  try { await rename(draft, path); }
  catch (error) { await unlink(draft).catch(() => {}); throw error; }
}

export async function saveIntradayResearch(report) {
  const root = directory();
  const daily = join(root, report.id.slice(0, 10));
  await mkdir(daily, { recursive: true });
  const value = JSON.stringify(report);
  await atomicWrite(join(daily, filename(report.id)), value);
  await atomicWrite(join(root, "latest.json"), value);
}

const number = (value) => Number.isFinite(value) ? value.toLocaleString("en-US", { maximumFractionDigits: 3 }) : "—";
const timestamp = (iso) => iso ? new Intl.DateTimeFormat("he-IL", {
  timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short",
}).format(new Date(iso)) : "—";
const escape = (s) => String(s ?? "").replace(/[\\[\]()*_`|]/g, "\\$&").replace(/[\r\n]+/g, " ");
const safeUrl = (s) => s.replaceAll("(", "%28").replaceAll(")", "%29").replaceAll(" ", "%20");

export function intradayMarkdown(report) {
  return [
    "# מעקב מחקר השקעות",
    "", `עדכון ${timestamp(report.asOf)} שעון ישראל · ${report.quoted} מתוך ${report.rows.length} ניירות עם מחיר מהספק.`,
    "", "מחירי Yahoo Finance עשויים להתפרסם באיחור. ממוצעים ו־RSI מחושבים מסגירות יומיות. כותרות נשמרות עם קישור וזמן פרסום.",
    ...report.rows.flatMap((row) => [
      "", `## ${escape(row.symbol)}${row.held ? " · מוחזק" : ""}`,
      "", `מחיר ${number(row.quote?.price)} ${row.quote?.currency ?? ""} · שער מ־${timestamp(row.quote?.at)} · שינוי ${number(row.change)}%`,
      "", `סגירה ${row.daily?.at ?? "—"} · SMA50 ${number(row.daily?.sma50)} · SMA200 ${number(row.daily?.sma200)} · RSI ${number(row.daily?.rsi)}`,
      ...(row.fundamentals?.period ? [
        "", `רבעון ${row.fundamentals.period} · הכנסות ${number(row.fundamentals.revenue)} דולר · שינוי שנתי ${number(row.fundamentals.revenueGrowth)}% · EPS ${number(row.fundamentals.eps)} · תזרים חופשי ${number(row.fundamentals.freeCashFlow)} דולר`,
      ] : []),
      ...(row.valuation?.url ? ["", `מכפיל חזוי ${number(row.valuation.forwardPE)} · שווי פעילות למכירות ${number(row.valuation.evSales)} · [Stock Analysis](${safeUrl(row.valuation.url)}) · ${timestamp(row.valuation.checkedAt)}`] : []),
      ...(row.research ? ["", `מחקר יסוד מ־${row.research.asOf.slice(0, 10)} · ${escape(row.research.summary)}`] : []),
      ...(row.synthesis ? ["", `מסקנה מוצלבת מ־${timestamp(row.synthesis.reviewedAt)} · ${escape(row.synthesis.summary)}`,
        ...row.synthesis.findings.map((f) => `- ${escape(f.text_he)} ${f.sources.filter((u) => /^https?:\/\//i.test(u)).map((u, i) => `[מקור ${i + 1}](${safeUrl(u)})`).join(" ")}`)] : []),
      ...(row.newsCheckedAt ? ["", `תצפית כותרות ${timestamp(row.newsCheckedAt)}`] : []),
      ...row.news.map((item) => `- ${timestamp(item.at)} · ${escape(item.publisher)} · [${escape(item.title)}](${safeUrl(item.url)})`),
      "", `[מחיר, היסטוריה ודוחות ב־Yahoo Finance](${safeUrl(row.source)})`,
    ]),
    "",
  ].join("\n");
}
