import { createHash } from "node:crypto";
import { WEIGHTS, checkResult } from "./research-daily.mjs";

const verdicts = ["buy", "wait", "sell"];
const order = Object.keys(WEIGHTS);
const day = 86_400_000;
const dateTime = (d) => new Date(d).toISOString();
const text = (s, max) => typeof s === "string" && s.trim().length > 0 && s.length <= max;
export const json = (raw, otherwise) => {
  try { return JSON.parse(raw) ?? otherwise; }
  catch { return otherwise; }
};

export function sourceKey(s) {
  try {
    const url = new URL(s);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    for (const k of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$)/i.test(k)) url.searchParams.delete(k);
    }
    url.searchParams.sort();
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}${url.search}`;
  } catch { return null; }
}
const sourcesOf = (r) => new Set(json(r?.sources, []).map((s) => sourceKey(s?.url)).filter(Boolean));

export function pairVersion(claude, gpt) {
  if (!claude || !gpt) return null;
  const fields = (r) => [r.symbol, dateTime(r.asOf), r.verdict, r.score, r.confidence, r.summary, r.reasons, r.components, r.sources];
  return createHash("sha256").update(JSON.stringify([fields(claude), fields(gpt)])).digest("hex");
}

export function compareResearch(claude, gpt, synthesis, now = new Date()) {
  const version = pairVersion(claude, gpt);
  const left = sourcesOf(claude), right = sourcesOf(gpt);
  const shared = [...left].filter((s) => right.has(s)).length;
  const stale = !version || +now - Math.min(+new Date(claude.asOf), +new Date(gpt.asOf)) > 30 * day;
  const disagreement = !stale && claude.verdict !== gpt.verdict;
  const reviewed = !stale && synthesis?.version === version;
  return {
    version, shared, claudeSources: left.size, gptSources: right.size,
    state: reviewed ? "reviewed" : !version ? "single" : stale ? "stale" : disagreement ? "disagreement" : "pending",
    final: reviewed ? {
      verdict: synthesis.verdict, summary: synthesis.summary, reviewedAt: synthesis.reviewedAt, findings: json(synthesis.findings, []),
    } : null,
  };
}

function providerRecord(row, asOf, claude) {
  if (!text(row?.summary_he, 1600) || !Number.isInteger(row.confidence) || row.confidence < 1 || row.confidence > 5
    || !Array.isArray(row.reasons_he) || !row.reasons_he.length || row.reasons_he.length > 12
    || row.reasons_he.some((r) => !text(r, 1000)) || !Array.isArray(row.sources) || row.sources.length > 30) {
    throw new Error("Invalid provider report");
  }
  const date = asOf.getTime();
  if (row.sources.some((s) => !text(s?.name, 300) || !sourceKey(s.url) || !text(s.note_he, 1500)
    || !/^\d{4}-\d{2}-\d{2}$/.test(s.date ?? "") || !Number.isFinite(Date.parse(s.date)) || Date.parse(s.date) > date)
    || new Set(row.sources.map((s) => sourceKey(s.url))).size < (claude ? 8 : 6)) {
    throw new Error("Provider report lacks distinct dated source links");
  }
  for (const k of order) {
    const part = row.components?.[k];
    if (!part || !Number.isInteger(part.score) || Math.abs(part.score) > 2 || !text(part.note_he, 1500)) {
      throw new Error(`Invalid research component: ${k}`);
    }
    if (part.score && !row.sources.some((s) => s.kind === k)) throw new Error(`Missing source for ${k}`);
  }
  const score = Math.round(order.reduce((sum, k) => sum + row.components[k].score * WEIGHTS[k], 0) * 100) / 100;
  const verdict = score >= 0.6 ? "buy" : score <= -0.4 ? "sell" : "wait";
  const record = {
    score, verdict, asOf, confidence: row.confidence, summary: row.summary_he,
    reasons: JSON.stringify(row.reasons_he), components: JSON.stringify(row.components), sources: JSON.stringify(row.sources),
  };
  if (!claude) return record;
  const problem = checkResult({ ...row, score, verdict, symbol: row.symbol });
  if (problem) throw new Error(problem);
  return {
    ...record, consensus: JSON.stringify(row.consensus ?? {}), timing: row.timingNote_he ?? "",
    earnings: /^\d{4}-\d{2}-\d{2}$/.test(row.nextEarnings ?? "") && Number.isFinite(Date.parse(row.nextEarnings)) ? new Date(row.nextEarnings) : null,
    price: Number.isFinite(row.price) && row.price > 0 ? row.price : null, checked: row.checked ?? "",
  };
}

export function reviewRecord(claude, gpt, review, now) {
  if (!verdicts.includes(review?.verdict) || !text(review.summary_he, 2000)
    || !Array.isArray(review.findings) || review.findings.length < 2 || review.findings.length > 8) throw new Error("Invalid Claude synthesis");
  const left = sourcesOf(claude), right = sourcesOf(gpt);
  let hasDifferentEvidence = false;
  for (const finding of review.findings) {
    const keys = Array.isArray(finding?.sources) ? [...new Set(finding.sources.map(sourceKey))] : [];
    if (!text(finding?.text_he, 1000) || !["agrees", "differs", "unresolved"].includes(finding.status) || !keys.length
      || keys.some((k) => !left.has(k) && !right.has(k))) throw new Error("A synthesis finding cites evidence outside the two research reports");
    if (keys.some((k) => left.has(k) && !right.has(k)) && keys.some((k) => right.has(k) && !left.has(k))) hasDifferentEvidence = true;
  }
  const opposite = (claude.verdict === "buy" && gpt.verdict === "sell") || (gpt.verdict === "buy" && claude.verdict === "sell");
  const unresolved = review.findings.some((f) => f.status === "unresolved");
  const verifiedVerdict = opposite || unresolved || !hasDifferentEvidence ? "wait" : review.verdict;
  if (verifiedVerdict !== "wait" && ![claude.verdict, gpt.verdict].includes(verifiedVerdict)) throw new Error("Synthesis verdict is unsupported by either report");
  const summary = verifiedVerdict !== review.verdict
    ? `ההכרעה היא להמתין. ממצאי הבדיקה של Claude: ${review.summary_he}`
    : review.summary_he;
  return { version: pairVersion(claude, gpt), verdict: verifiedVerdict, summary, findings: JSON.stringify(review.findings), reviewedAt: now };
}

export async function saveResearchPairs(db, body, now = new Date()) {
  if (!Array.isArray(body?.pairs) || !body.pairs.length || body.pairs.length > 8) throw new Error("Expected 1 to 8 research pairs");
  const saved = [], skipped = [], seen = new Set();
  for (const { symbol, startedAt, claude, gpt, review } of body.pairs) {
    try {
      const observed = new Date(startedAt);
      if (!/^[A-Z0-9][A-Z0-9.=-]{0,18}$/.test(symbol ?? "") || seen.has(symbol)
        || !Number.isFinite(+observed) || +observed > +now + 60_000 || +now - +observed > 2 * 60 * 60_000
        || claude?.symbol !== symbol || gpt?.symbol !== symbol || review?.symbol !== symbol) throw new Error("Invalid symbol or observation time");
      seen.add(symbol);
      const c = { symbol, ...providerRecord(claude, observed, true) };
      const g = { symbol, ...providerRecord(gpt, observed, false) };
      const s = { symbol, ...reviewRecord(c, g, review, now) };
      await db.$transaction(async (tx) => {
        const [oldC, oldG] = await Promise.all([tx.research.findUnique({ where: { symbol } }), tx.researchGpt.findUnique({ where: { symbol } })]);
        if (oldC?.asOf >= observed || oldG?.asOf >= observed) throw new Error("A newer research version already exists");
        const raw = { ...c, prevVerdict: oldC?.verdict ?? "" };
        await tx.research.upsert({ where: { symbol }, create: raw, update: raw });
        await tx.researchGpt.upsert({ where: { symbol }, create: g, update: g });
        await tx.researchSynthesis.upsert({ where: { symbol }, create: s, update: s });
      });
      saved.push({ symbol, verdict: s.verdict });
    } catch (error) { skipped.push({ symbol, reason: error.message }); }
  }
  return { saved, skipped };
}
