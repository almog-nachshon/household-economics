CREATE TABLE "MarketOpportunity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "nextScanAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkedAt" DATETIME,
    "marketDate" TEXT,
    "factsCheckedAt" DATETIME,
    "facts" TEXT,
    "analysis" TEXT,
    "longScore" INTEGER,
    "shortScore" INTEGER
);

CREATE TABLE "MarketOpportunityScan" (
    "id" INTEGER NOT NULL PRIMARY KEY,
    "lease" TEXT,
    "leaseUntil" DATETIME,
    "retryAfter" DATETIME,
    "financialRetryAfter" DATETIME,
    "directoryAt" DATETIME,
    "lastBatchAt" DATETIME,
    "benchmarkDate" TEXT,
    "problem" TEXT
);

CREATE INDEX "MarketOpportunity_active_nextScanAt_idx" ON "MarketOpportunity"("active", "nextScanAt");
CREATE INDEX "MarketOpportunity_active_longScore_idx" ON "MarketOpportunity"("active", "longScore");
CREATE INDEX "MarketOpportunity_active_shortScore_idx" ON "MarketOpportunity"("active", "shortScore");
