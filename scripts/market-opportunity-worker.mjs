import { PrismaClient } from "@prisma/client";
import { setTimeout as pause } from "node:timers/promises";
import { SCAN_INTERVAL, scanMarketOpportunities } from "../lib/market-opportunity-scan.mjs";

try {
  process.loadEnvFile?.();
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const db = new PrismaClient();
const once = process.argv.includes("--once");
let stopping = false;
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
    controller.abort();
  });
}
try {
  do {
    const start = Date.now();
    try {
      const result = await scanMarketOpportunities(db);
      if (result.problem) console.warn("[market scan]", result.problem);
      if (once) {
        console.log(JSON.stringify(result));
        if (result.problem && !result.checked) process.exitCode = 1;
      }
    } catch (error) {
      console.error("[market scan]", error.code ?? error.name);
      if (once) process.exitCode = 1;
    }
    if (!once && !stopping) {
      await pause(Math.max(1000, SCAN_INTERVAL - (Date.now() - start)), undefined, { signal: controller.signal })
        .catch((error) => { if (error.name !== "AbortError") throw error; });
    }
  } while (!once && !stopping);
} finally {
  await db.$disconnect();
}
