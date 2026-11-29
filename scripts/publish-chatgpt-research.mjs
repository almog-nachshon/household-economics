import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { opportunityResearchRecord } from "../lib/opportunity-research-record.mjs";
import { IMPORT_LIMIT, validateOpportunityResearch } from "../lib/opportunity-schema.mjs";
import { saveGptResearch } from "./save-gpt-research.js";

export function publishChatGptResearch(host, kind, report) {
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(host)) throw new Error("Invalid research SSH alias.");
  if (!["investments", "opportunities"].includes(kind)) throw new Error("Unknown research report type.");
  if (kind === "opportunities") {
    const errors = validateOpportunityResearch(report);
    if (report.researchProvider !== "ChatGPT" || errors.length) {
      throw new Error(`Invalid ChatGPT opportunity report. ${errors.slice(0, 5).join(" ")}`);
    }
  }
  const payload = kind === "opportunities" ? opportunityResearchRecord(report) : report;
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64");
  const remote = `import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const data = JSON.parse(Buffer.from(${JSON.stringify(encoded)}, "base64").toString("utf8"));
try {
  ${kind === "investments" ? `${saveGptResearch.toString()}
  console.log(JSON.stringify({ asOf: data.asOf, saved: await saveGptResearch(db, data) }));` : `
  data.asOf = new Date(data.asOf);
  await db.opportunityResearch.upsert({ where: { id: data.id }, create: data, update: {} });
  console.log(JSON.stringify({ id: data.id, reports: data.reportCount }));`}
} finally {
  await db.$disconnect();
}`;
  try {
    return JSON.parse(execFileSync("ssh", ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8",
      host, "cd /opt/finance && docker compose exec -T finance-app node --input-type=module"], {
      input: remote, encoding: "utf8", timeout: 60_000, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    }));
  } catch (error) {
    const detail = String(error.stderr ?? "").split("\n").find((line) => /Error:|^ssh:/.test(line));
    throw new Error(`Publishing ${kind} failed: ${detail?.trim() ?? error.code ?? error.status ?? error.name}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [host, file] = process.argv.slice(2);
  const raw = readFileSync(file);
  if (raw.length > IMPORT_LIMIT) throw new Error("Opportunity report exceeds the import limit.");
  console.log(JSON.stringify(publishChatGptResearch(host, "opportunities", JSON.parse(raw))));
}
