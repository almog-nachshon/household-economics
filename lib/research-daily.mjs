// The pre-market research run: a scheduled cloud Claude Code task asks which securities to research (holdings first,
// then the candidates with the oldest or no research), researches them, and sends the result back in the same shape as
// scripts/save-research.js. US pre-market opens at 04:00 New York time, so the run is wanted at 03:00 New York on NYSE
// trading days. The task fires at both 07:00 and 08:00 UTC and `window` says which one is the hour before (EDT/EST).

export const WEIGHTS = { analysts: 0.35, revisions: 0.2, technicals: 0.25, valuation: 0.1, sentiment: 0.1 };
export const DAILY_LIMIT = 12;

// Full-day NYSE closures (pre-market is closed too). Early-close days keep their pre-market. Source: nyse.com hours calendar.
export const NYSE_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07",
  "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06",
  "2027-11-25", "2027-12-24",
]);

export function newYorkClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday: parts.weekday };
}

export function researchWindow(now = new Date()) {
  const ny = newYorkClock(now);
  if (["Sat", "Sun"].includes(ny.weekday)) return { run: false, date: ny.date, reason: "weekend" };
  if (NYSE_HOLIDAYS.has(ny.date)) return { run: false, date: ny.date, reason: "NYSE holiday" };
  if (ny.hour !== 3) return { run: false, date: ny.date, reason: `New York hour is ${ny.hour}, the run is at 3` };
  return { run: true, date: ny.date, reason: "one hour before pre-market" };
}

// Holdings always; then the stocks the stock catcher just caught (lib/catcher-run.js, lib/catcher-live.js) that have
// no research since the signal; then candidates with no research, then the oldest, up to `limit` in all.
export function pickTargets({ held, caught = [], candidates, research, limit = DAILY_LIMIT }) {
  const by = new Map(research.map((r) => [r.symbol, r]));
  const row = (c, extra) => ({ symbol: c.symbol, name: c.name, bucket: c.bucket, held: false, caught: false, verdict: by.get(c.symbol)?.verdict ?? null, asOf: by.get(c.symbol)?.asOf ?? null, ...extra });
  const out = held.map((c) => row(c, { held: true }));
  const taken = new Set(out.map((r) => r.symbol));
  for (const c of caught) {
    const asOf = by.get(c.symbol)?.asOf;
    if (taken.has(c.symbol) || (asOf && new Date(asOf) >= new Date(c.at))) continue;
    out.push(row(c, { caught: true }));
    taken.add(c.symbol);
  }
  const rest = candidates.filter((c) => !taken.has(c.symbol)).map((c) => row(c))
    .sort((a, b) => (a.asOf ? new Date(a.asOf).getTime() : 0) - (b.asOf ? new Date(b.asOf).getTime() : 0));
  return [...out, ...rest].slice(0, Math.max(limit, held.length));
}

// The research through the trading day, from two hours before the open to two hours after the close, every half hour:
// two cloud tasks fire at :30 of New York hours 7-17 and at :00 of hours 8-18 (CRON_TZ=America/New_York), and the
// server says yes only in hours 7-18 of trading days.
export const ROLLING_LIMIT = 6;
export function rollingWindow(now = new Date()) {
  const ny = newYorkClock(now);
  if (["Sat", "Sun"].includes(ny.weekday)) return { run: false, date: ny.date, reason: "weekend" };
  if (NYSE_HOLIDAYS.has(ny.date)) return { run: false, date: ny.date, reason: "NYSE holiday" };
  if (ny.hour < 7 || ny.hour > 18) return { run: false, date: ny.date, reason: `New York hour is ${ny.hour}, the research runs 7-18` };
  return { run: true, date: ny.date, reason: "hourly research in the trading day" };
}

// What the hourly run researches, `limit` at most, in this order: where ChatGPT's newer research disagrees with
// Claude's (one says buy and the other not, or one sell and the other not), holdings with research older than a day,
// the stock catcher's fresh BUYs with no research since the signal, research thinner than 8 sources, then the oldest
// or missing research. research: [{symbol, verdict, asOf, sources}] (sources = how many); gpt: [{symbol, verdict, asOf}].
// skip: symbols another run is researching right now (claimed), so two overlapping runs never take the same one.
export function pickRolling({ held, caught = [], candidates, research, gpt = [], now = new Date(), limit = ROLLING_LIMIT, skip = new Set() }) {
  const by = new Map(research.map((r) => [r.symbol, r]));
  const gptBy = new Map(gpt.map((g) => [g.symbol, g]));
  const age = (s) => (by.get(s)?.asOf ? now - new Date(by.get(s).asOf) : Infinity);
  const differs = (s) => {
    const c = by.get(s);
    const g = gptBy.get(s);
    if (!c || !g || new Date(g.asOf) <= new Date(c.asOf)) return false;
    return (c.verdict === "buy") !== (g.verdict === "buy") || (c.verdict === "sell") !== (g.verdict === "sell");
  };
  const row = (c, why) => ({ symbol: c.symbol, name: c.name, bucket: c.bucket, why, verdict: by.get(c.symbol)?.verdict ?? null, asOf: by.get(c.symbol)?.asOf ?? null, gpt: gptBy.get(c.symbol) ?? null });
  const all = new Map([...held, ...caught, ...candidates].map((c) => [c.symbol, c]));
  const heldSet = new Set(held.map((c) => c.symbol));
  const out = [];
  const add = (list, why) => {
    for (const c of list) if (out.length < limit && !skip.has(c.symbol) && !out.some((o) => o.symbol === c.symbol)) out.push(row(c, why));
  };
  add([...all.values()].filter((c) => differs(c.symbol)), "gpt-differs");
  add(held.filter((c) => age(c.symbol) > 24 * 3600 * 1000), "held");
  add(caught.filter((c) => !by.get(c.symbol)?.asOf || new Date(by.get(c.symbol).asOf) < new Date(c.at)), "caught");
  const rest = candidates.filter((c) => !heldSet.has(c.symbol));
  add(rest.filter((c) => by.has(c.symbol) && (by.get(c.symbol).sources ?? 8) < 8), "thin");
  add([...rest].sort((a, b) => age(b.symbol) - age(a.symbol)), "oldest");
  return out;
}

const verdictFor = (score) => (score >= 0.6 ? "buy" : score <= -0.4 ? "sell" : "wait");

// Checks one result against the fixed rule; returns the problem or null. A sell can also come from the trend rule
// (more than 15% under the 200-day average with downgrades), so a sell under a higher score is allowed when it says so.
export function checkResult(r) {
  if (!r?.symbol || !["buy", "wait", "sell"].includes(r.verdict)) return "symbol or verdict missing";
  for (const k of Object.keys(WEIGHTS)) {
    const s = r.components?.[k]?.score;
    if (typeof s !== "number" || s < -2 || s > 2) return `component ${k} must be a number from -2 to 2`;
  }
  const score = Math.round(Object.entries(WEIGHTS).reduce((t, [k, w]) => t + w * r.components[k].score, 0) * 100) / 100;
  if (typeof r.score !== "number" || Math.abs(score - r.score) > 0.011) return `score ${r.score} does not match its parts (${score})`;
  const rule = verdictFor(score);
  if (r.verdict !== rule && !(r.verdict === "sell" && /200/.test(r.timingNote_he ?? ""))) return `verdict ${r.verdict} but the score gives ${rule}`;
  if ((r.sources ?? []).filter((s) => /^https?:\/\//.test(s?.url ?? "")).length < 8) return "fewer than 8 sources with links";
  return null;
}

export async function saveDaily(db, { asOf, results }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? "") || !Array.isArray(results)) throw new Error("asOf (YYYY-MM-DD) and results[] are required");
  const verified = new Set((await db.ibkrContract.findMany({ where: { conid: { not: null } } })).map((c) => c.symbol));
  const before = Object.fromEntries((await db.research.findMany()).map((r) => [r.symbol, r.verdict]));
  const saved = [];
  const skipped = [];
  for (const r of results) {
    const problem = verified.size && !verified.has(r?.symbol) ? "not verified at IBKR" : checkResult(r);
    if (problem) {
      skipped.push({ symbol: r?.symbol ?? "?", problem });
      continue;
    }
    const data = {
      verdict: r.verdict,
      score: r.score,
      confidence: Math.min(5, Math.max(1, Math.round(Number(r.confidence) || 3))),
      summary: r.summary_he ?? "",
      reasons: JSON.stringify(r.reasons_he ?? []),
      components: JSON.stringify(r.components),
      consensus: JSON.stringify(r.consensus ?? {}),
      timing: r.timingNote_he ?? "",
      earnings: /^\d{4}-\d{2}-\d{2}$/.test(r.nextEarnings ?? "") ? new Date(`${r.nextEarnings}T00:00:00Z`) : null,
      price: typeof r.price === "number" ? r.price : null,
      sources: JSON.stringify(r.sources),
      checked: r.checked ?? "",
      prevVerdict: before[r.symbol] ?? "",
      asOf: asOf === newYorkClock().date ? new Date() : new Date(`${asOf}T12:00:00Z`),
    };
    await db.research.upsert({ where: { symbol: r.symbol }, update: data, create: { symbol: r.symbol, ...data } });
    saved.push({ symbol: r.symbol, verdict: r.verdict, was: before[r.symbol] ?? null });
  }
  return { saved, skipped };
}
