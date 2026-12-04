import { PrismaClient } from "@prisma/client";
import { setTimeout as pause } from "node:timers/promises";
import { CANDIDATES } from "../lib/investment-candidates.mjs";
import { refreshInstrument, researchSlot } from "../lib/intraday-research.mjs";
import { readIntradayResearch, saveIntradayResearch } from "../lib/intraday-research-store.mjs";
import { compareResearch } from "../lib/research-synthesis.mjs";

const db = new PrismaClient();
const once = process.argv.includes("--once");
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => controller.abort());
const baseline = { FTNT: "Fortinet", GNRC: "Generac", LIND: "Lindblad Expeditions", ZS: "Zscaler" };

async function scan(now) {
  const slot = researchSlot(now);
  if (!slot) return;
  const previous = await readIntradayResearch();
  if (previous?.id >= slot.id) return;
  const [broker, fallback, researchRows] = await Promise.all([
    db.brokerState.findFirst({ select: { asOf: true, positions: true } }),
    db.investPick.findMany({ select: { symbol: true }, distinct: ["symbol"] }),
    db.$transaction([db.researchGpt.findMany(), db.research.findMany(), db.researchSynthesis.findMany()]),
  ]);
  const [gpt, claude, syntheses] = researchRows;
  const held = broker?.asOf ? JSON.parse(broker.positions) : fallback;
  const research = new Map([...claude, ...gpt].sort((a, b) => a.asOf - b.asOf).map((row) => [row.symbol, row]));
  const by = (items) => new Map(items.map((r) => [r.symbol, r]));
  const cs = by(claude), gs = by(gpt), ss = by(syntheses);
  const universe = new Map(Object.values(CANDIDATES).map(({ symbol, name, bucket }) => [symbol, { symbol, name, bucket, held: false }]));
  for (const [symbol, name] of Object.entries(baseline)) universe.set(symbol, { symbol, name, held: false });
  for (const { symbol, name } of held) {
    if (symbol) universe.set(symbol, { symbol, ...universe.get(symbol), ...(name && { name }), held: true });
  }
  const instruments = [...universe.values()].sort((a, b) => Number(b.held) - Number(a.held) || a.symbol.localeCompare(b.symbol));
  const old = new Map(previous?.rows.map((row) => [row.symbol, row]));
  const rows = [];
  for (let i = 0; i < instruments.length; i += 8) {
    const batch = await Promise.all(instruments.slice(i, i + 8).map(async (instrument) => {
      const symbol = instrument.symbol;
      const original = research.get(symbol);
      const cross = compareResearch(cs.get(symbol), gs.get(symbol), ss.get(symbol), now);
      return {
        ...await refreshInstrument(instrument, old.get(symbol), slot, new Date()),
        research: original ? { asOf: original.asOf, summary: original.summary } : null,
        synthesis: cross.final, crosscheck: cross.state,
      };
    }));
    rows.push(...batch);
  }
  const quoted = rows.filter((row) => row.quote).length;
  if (!quoted) throw new Error("Yahoo Finance returned no verified price for this window");
  const report = { ...slot, asOf: new Date().toISOString(), brokerAsOf: broker?.asOf ?? null, quoted, rows };
  await saveIntradayResearch(report);
  console.log(`[intraday research] ${slot.id} ${slot.phase} · ${quoted}/${rows.length} quotes · ${rows.filter((r) => r.errors.includes("news")).length} news feed errors`);
}

try {
  do {
    try { await scan(new Date()); }
    catch (error) {
      console.error("[intraday research]", error.message);
      if (once) process.exitCode = 1;
    }
    if (!once && !controller.signal.aborted) {
      const boundary = 10 * 60_000;
      const next = Date.now() % boundary;
      await pause(Math.min(60_000, boundary - next), undefined, { signal: controller.signal })
        .catch((error) => { if (error.name !== "AbortError") throw error; });
    }
  } while (!once && !controller.signal.aborted);
} finally {
  await db.$disconnect();
}
