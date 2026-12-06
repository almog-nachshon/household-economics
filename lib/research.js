import { db } from "@/lib/db";
import { greenLight } from "@/lib/portfolio";
import { combine } from "@/lib/research-mix";
import { compareResearch } from "@/lib/research-synthesis.mjs";
export { combine, verdictOf } from "@/lib/research-mix";

// The deep research per stock, fund or metal (model Research), done in Claude Code: 8+ sources each, five parts
// scored -2..+2 and fused by fixed weights into one verdict, then re-checked by an independent second pass
// (scripts/save-research.js). The page shows one status per symbol and buys only on "buy" (statusOf).
export const STATUS = {
  buy: ["🟢", "לקנות"],
  wait: ["🟡", "עדיף לחכות"],
  sell: ["🔴", "למכור"],
};
// The fusion rule: [part, Hebrew name, weight %]. score = Σ weight × part; buy at 0.6 and up, sell at -0.4 and down.
export const WEIGHTS = [
  ["analysts", "אנליסטים", 35],
  ["revisions", "שינויי המלצות ודוחות", 20],
  ["technicals", "ניתוח טכני", 25],
  ["valuation", "תמחור", 10],
  ["sentiment", "סנטימנט", 10],
];
// The status as one plain instruction, for what is held and for what is not: the first thing a row or the details
// panel says. tone: buy | wait | sell, for the color.
export function actionOf(st, held) {
  if (!st) return { text: held ? "להחזיק" : "אין מחקר", tone: "wait" };
  if (st.dup) return { text: held ? "למכור: כפילות עם הליבה" : "לא לקנות: כפילות", tone: "sell" };
  if (st.key === "buy") return { text: held ? "אפשר להוסיף" : "לקנות", tone: "buy" };
  if (st.key === "sell") return { text: held ? (st.exit ? "למכור לפי האינדיקטור" : "למכור") : "לא לקנות", tone: "sell" };
  if (st.timing?.length) return { text: held ? "להחזיק, לבדוק לפני הוספה" : "להמתין לבדיקה מחדש", tone: "wait" };
  return { text: held ? "להחזיק, לא להוסיף" : "לא עכשיו", tone: "wait" };
}

const DAY = 24 * 3600 * 1000;
// Research older than this, or a fall this big since it was done, is redone before buying.
const STALE_DAYS = 30;
const DROP = -0.1;

const parse = (s, fallback) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

// The research for the page, by symbol, without the long parts (the details panel asks /api/research for those).
// Claude and ChatGPT together (lib/research-mix.js combine); a symbol only ChatGPT researched counts by ChatGPT alone.
export async function loadResearch() {
  const [rows, gpts, syntheses] = await db.$transaction([db.research.findMany(), db.researchGpt.findMany(), db.researchSynthesis.findMany()]);
  const gptBy = Object.fromEntries(gpts.map((g) => [g.symbol, g]));
  const synthesisBy = Object.fromEntries(syntheses.map((s) => [s.symbol, s]));
  const out = Object.fromEntries(rows.map((r) => {
    const g = gptBy[r.symbol];
    const crosscheck = compareResearch(r, g, synthesisBy[r.symbol]);
    const mixed = combine(r, g);
    return [r.symbol, {
      symbol: r.symbol, ...mixed, verdict: crosscheck.final?.verdict ?? (crosscheck.state === "disagreement" ? "wait" : mixed.verdict),
      crosscheck: crosscheck.state, confidence: r.confidence, summary: crosscheck.final?.summary ?? r.summary, timing: r.timing,
      consensus: parse(r.consensus, {}), earnings: r.earnings, price: r.price, checked: r.checked, prevVerdict: r.prevVerdict,
      asOf: r.asOf, sourceCount: crosscheck.claudeSources + crosscheck.gptSources - crosscheck.shared,
    }];
  }));
  for (const g of gpts) {
    if (out[g.symbol]) continue;
    out[g.symbol] = {
      symbol: g.symbol, score: g.score, verdict: g.verdict, claude: null, gpt: { score: g.score, verdict: g.verdict, asOf: g.asOf }, gptOnly: true,
      confidence: g.confidence, summary: g.summary, timing: "", consensus: {}, earnings: null, price: null, checked: "", prevVerdict: "",
      asOf: g.asOf, sourceCount: parse(g.sources, []).length,
    };
  }
  return out;
}

// The one verdict per symbol that every signal acts on (the stock catcher, its live alerts, the status messages):
// Claude and ChatGPT combined, as on the investments page. { symbol: "buy" | "wait" | "sell" }.
export async function researchVerdicts() {
  return Object.fromEntries(Object.values(await loadResearch()).map((r) => [r.symbol, r.verdict]));
}

// Everything about one symbol's research, for the details panel.
export async function researchDetails(symbol) {
  const where = { symbol };
  const [r, g, s] = await db.$transaction([db.research.findUnique({ where }), db.researchGpt.findUnique({ where }), db.researchSynthesis.findUnique({ where })]);
  if (!r && !g) return null;
  const gpt = g && { ...g, reasons: parse(g.reasons, []), components: parse(g.components, {}), sources: parse(g.sources, []) };
  if (!r) return { ...gpt, consensus: {}, crosscheck: compareResearch(null, g), gptOnly: true };
  return {
    ...r, mixed: combine(r, g), crosscheck: compareResearch(r, g, s), gpt,
    reasons: parse(r.reasons, []), components: parse(r.components, {}), consensus: parse(r.consensus, {}), sources: parse(r.sources, []),
  };
}

const ilDate = (d) => d.toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });

// The one status shown and acted on: the research verdict, with today's timing on top. A "buy" turns to "wait"
// while a quarterly report is due within a week, it fell 10%+ since the research,
// or the research is over a month old (RSI 70+ is no reason to wait since 2026-12-06: those BUYs did better in the
// learning study, +0.34R against +0.20R in 2019-2026, 12 of 16 years); "wait" and "sell" stay as they are. Without research, the old rule:
// 🟢 + analysts (greenLight) is a buy, 🔴 a sell, anything else a wait.
// r: from loadResearch; g: the signal (lib/signals.js); price: the price now in the research's currency.
export function statusOf(r, g, price) {
  if (!r) {
    if (!g) return null;
    return { key: greenLight(g) ? "buy" : g.level === "exit" ? "sell" : "wait", research: false, why: g.reasons };
  }
  const base = { key: r.verdict, research: true, confidence: r.confidence, asOf: r.asOf };
  if (r.verdict !== "buy") return base;
  const days = g?.days ?? (r.earnings ? Math.ceil((r.earnings - Date.now()) / DAY) : null);
  const timing = [];
  if (days != null && days >= 0 && days <= 7) timing.push(`דוח רבעוני ${days === 0 ? "היום" : days === 1 ? "מחר" : `בעוד ${days} ימים`}: תנודה חדה אפשרית, עדיף לקנות אחריו`);
  if (price && r.price && price / r.price - 1 <= DROP) timing.push(`ירדה ${Math.round((1 - price / r.price) * 100)}% מאז המחקר: צריך מחקר חדש לפני קנייה`);
  if (Date.now() - r.asOf > STALE_DAYS * DAY) timing.push(`המחקר מ-${ilDate(r.asOf)}, יותר מ-${STALE_DAYS} יום: צריך מחקר חדש לפני קנייה`);
  return timing.length ? { ...base, key: "wait", timing } : base;
}
