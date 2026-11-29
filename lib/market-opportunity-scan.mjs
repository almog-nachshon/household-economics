import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { fetchDirectory, fetchMarketChart, fetchStatements, MarketDataError } from "./market-opportunity-data.mjs";
import { fundamentalMetrics, priceMetrics, rankMarketOpportunity } from "./market-opportunity-score.mjs";

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SCAN_ID = 1;
const BATCH = 24;
const LEASE = 12 * MIN;
export const SCAN_INTERVAL = 4 * MIN;
const later = (date, wait) => new Date(date.getTime() + wait);
const restricted = (error) => error instanceof MarketDataError && [403, 429].includes(error.status);
const message = (error) => error?.message?.slice(0, 220) ?? "Unknown scan error";
const scanned = (value) => value && typeof value === "string" ? JSON.parse(value) : null;
const providers = { fetchDirectory, fetchMarketChart, fetchStatements, pause };

async function refreshDirectory(db, state, now, data) {
  if (state.directoryAt && now - state.directoryAt < DAY) return;
  const incoming = await data.fetchDirectory();
  const existing = await db.marketOpportunity.findMany({ select: { id: true, name: true, active: true } });
  if (incoming.length < existing.filter((row) => row.active).length * 0.75) throw new Error("Directory size dropped unexpectedly");
  const known = new Map(existing.map((row) => [row.id, row]));
  const active = new Set(incoming.map((row) => row.id));
  const removed = existing.filter((row) => row.active && !active.has(row.id)).map((row) => row.id);
  const added = incoming.filter((row) => !known.has(row.id));
  const changed = incoming.filter((row) => {
    const old = known.get(row.id);
    return old && (!old.active || old.name !== row.name);
  });
  await db.$transaction(async (tx) => {
    if (added.length) await tx.marketOpportunity.createMany({ data: added.map((row) => ({
      ...row, nextScanAt: later(now, -(createHash("sha256").update(row.id).digest().readUInt32BE() % DAY)),
    })) });
    for (let offset = 0; offset < removed.length; offset += 200) {
      await tx.marketOpportunity.updateMany({ where: { id: { in: removed.slice(offset, offset + 200) } }, data: { active: false } });
    }
    for (const row of changed) {
      await tx.marketOpportunity.update({ where: { id: row.id }, data: {
        active: true, name: row.name, ...(!known.get(row.id).active && { nextScanAt: now }),
      } });
    }
    await tx.marketOpportunityScan.update({ where: { id: SCAN_ID }, data: { directoryAt: now } });
  }, { timeout: 20000 });
}

async function scanListing(db, row, now, benchmark, data, useFinancials) {
  let quote;
  try {
    quote = await data.fetchMarketChart(row.symbol, now);
  } catch (error) {
    if (!(error instanceof MarketDataError && error.status === 404)) throw error;
  }
  const update = { checkedAt: now, nextScanAt: later(now, 23 * HOUR) };
  let technical = null;
  if (quote?.type === "EQUITY" && quote.currency === "USD") {
    technical = priceMetrics(quote.bars, benchmark);
  }
  if (!technical) {
    await db.marketOpportunity.update({ where: { id: row.id }, data: {
      ...update, marketDate: null, analysis: null, longScore: null, shortScore: null,
    } });
    return null;
  }

  let facts = scanned(row.facts), financialError = null;
  const financialDue = !row.factsCheckedAt || now - row.factsCheckedAt >= 7 * DAY;
  const eligibleForFinancials = financialDue && technical.dollarVolume >= 2e6 && technical.close >= 2;
  if (!useFinancials && eligibleForFinancials) update.nextScanAt = later(now, 4 * HOUR);
  if (useFinancials && eligibleForFinancials) {
    await data.pause(800);
    try {
      facts = await data.fetchStatements(row.symbol, technical.date, now);
      update.facts = JSON.stringify(facts);
      update.factsCheckedAt = now;
    } catch (error) {
      financialError = error;
      if (!(error instanceof MarketDataError && error.status === 404)) {
        update.nextScanAt = later(now, 4 * HOUR);
      }
    }
  }
  // A price refresh can finish independently of quarterly data. Never replace a prior filing with a provider error.
  const financial = fundamentalMetrics(facts, technical.close, technical.date);
  const result = rankMarketOpportunity(technical, financial);
  await db.marketOpportunity.update({ where: { id: row.id }, data: {
    ...update, marketDate: technical.date, analysis: JSON.stringify(result), longScore: result.longScore, shortScore: result.shortScore,
  } });
  return financialError;
}

export async function scanMarketOpportunities(db, { now = new Date(), data = providers, batchSize = BATCH } = {}) {
  const lease = randomUUID();
  await db.marketOpportunityScan.upsert({ where: { id: SCAN_ID }, update: {}, create: { id: SCAN_ID } });
  const claimed = await db.marketOpportunityScan.updateMany({
    where: { id: SCAN_ID, AND: [
      { OR: [{ retryAfter: null }, { retryAfter: { lte: now } }] },
      { OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
    ] },
    data: { lease, leaseUntil: later(now, LEASE) },
  });
  if (!claimed.count) return { checked: 0, waiting: true };
  const update = { lease: null, leaseUntil: null, problem: null, retryAfter: null };
  let checked = 0;
  try {
    const state = await db.marketOpportunityScan.findUnique({ where: { id: SCAN_ID } });
    if (!state.directoryAt || now - state.directoryAt >= DAY) {
      try {
        await refreshDirectory(db, state, now, data);
      } catch (error) {
        if (!state.directoryAt) throw error;
        update.problem = message(error);
      }
    }
    const index = await data.fetchMarketChart("^GSPC", now);
    if (!index || index.bars.length < 100) throw new Error("Missing completed S&P 500 benchmark history");
    const benchmark = new Map(index.bars.map((row) => [row.t, row.adj ?? row.close]));
    update.benchmarkDate = index.bars.at(-1).t;
    let canFetchFinancials = !state.financialRetryAfter || state.financialRetryAfter <= now;
    if (!canFetchFinancials) update.problem ??= "Financial data temporarily delayed";
    const priority = await db.marketOpportunity.findMany({
      where: {
        active: true, marketDate: { lt: update.benchmarkDate }, checkedAt: { lte: later(now, -45 * MIN) },
        OR: [{ longScore: { not: null } }, { shortScore: { not: null } }],
      },
      orderBy: [{ checkedAt: "asc" }, { id: "asc" }], take: Math.floor(batchSize / 4),
    });
    const scheduled = await db.marketOpportunity.findMany({
      where: { active: true, nextScanAt: { lte: now }, id: { notIn: priority.map((row) => row.id) } },
      orderBy: [{ nextScanAt: "asc" }, { id: "asc" }], take: batchSize - priority.length,
    });
    let priceFailures = 0;
    for (const row of [...priority, ...scheduled]) {
      await data.pause(800);
      try {
        const financialError = await scanListing(db, row, now, benchmark, data, canFetchFinancials);
        if (financialError && financialError.status !== 404) update.problem ??= message(financialError);
        if (restricted(financialError)) {
          canFetchFinancials = false;
          update.financialRetryAfter = later(now, Math.max(HOUR, financialError.wait));
        }
        checked++;
        priceFailures = 0;
      } catch (error) {
        if (restricted(error)) throw error;
        update.problem ??= message(error);
        await db.marketOpportunity.update({ where: { id: row.id }, data: { checkedAt: now, nextScanAt: later(now, 30 * MIN) } });
        if (++priceFailures >= 3) throw error;
      }
    }
    update.lastBatchAt = now;
  } catch (error) {
    update.problem = message(error);
    update.retryAfter = later(now, Math.max(restricted(error) ? HOUR : 15 * MIN, error.wait ?? 0));
  } finally {
    await db.marketOpportunityScan.updateMany({ where: { id: SCAN_ID, lease }, data: update });
  }
  return { checked, problem: update.problem };
}
