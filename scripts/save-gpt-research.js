// Usage: node scripts/save-gpt-research.js < research.json
async function saveGptResearch(db, { asOf, results }) {
  const weights = { analysts: 0.35, revisions: 0.2, technicals: 0.25, valuation: 0.1, sentiment: 0.1 };
  const timestamp = new Date(`${asOf}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(+timestamp) || !Array.isArray(results)) {
    throw new Error("Invalid ChatGPT research date or results.");
  }
  return db.$transaction(async (tx) => {
    let saved = 0;
    for (const row of results) {
      const existing = await tx.researchGpt.findUnique({ where: { symbol: row.symbol }, select: { asOf: true } });
      if (existing && existing.asOf > timestamp) continue;
      const rawScore = Object.entries(weights).reduce((sum, [key, weight]) => {
        const part = Math.max(-2, Math.min(2, Number(row.components?.[key]?.score ?? 0)));
        return sum + part * weight;
      }, 0);
      const score = Math.round(rawScore * 100) / 100;
      const data = {
        verdict: score >= 0.6 ? "buy" : score <= -0.4 ? "sell" : "wait",
        score, confidence: Math.max(1, Math.min(5, row.confidence ?? 3)), summary: row.summary_he ?? "",
        reasons: JSON.stringify(row.reasons_he ?? []), components: JSON.stringify(row.components ?? {}),
        sources: JSON.stringify(row.sources ?? []), asOf: timestamp,
      };
      await tx.researchGpt.upsert({ where: { symbol: row.symbol }, update: data, create: { symbol: row.symbol, ...data } });
      saved += 1;
    }
    return saved;
  });
}

module.exports = { saveGptResearch };

if (require.main === module) {
  const { PrismaClient } = require("@prisma/client");
  const db = new PrismaClient();
  (async () => {
    process.stdin.setEncoding("utf8");
    let input = "";
    for await (const chunk of process.stdin) input += chunk;
    const report = JSON.parse(input);
    console.log(`saved ${await saveGptResearch(db, report)} (as of ${report.asOf})`);
  })().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => db.$disconnect());
}
