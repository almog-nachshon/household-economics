import { createHash } from "node:crypto";

function canonicalJson(_key, value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  }
  return value;
}

export function opportunityResearchRecord(data) {
  const payload = JSON.stringify(data, canonicalJson);
  return {
    id: createHash("sha256").update(payload).digest("hex"),
    title: data.title, asOf: new Date(data.asOf), schemaVersion: data.schemaVersion,
    screenedCount: data.universe.screenedCount, reportCount: data.reports.length, payload,
  };
}
