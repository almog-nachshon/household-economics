CREATE TABLE "ResearchSynthesis" (
    "symbol" TEXT NOT NULL PRIMARY KEY,
    "version" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "findings" TEXT NOT NULL,
    "reviewedAt" DATETIME NOT NULL
);
