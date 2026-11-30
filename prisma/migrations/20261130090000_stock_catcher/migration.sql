-- CreateTable
CREATE TABLE "CatcherRun" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "date" TEXT NOT NULL,
    "themes" TEXT NOT NULL,
    "scanned" INTEGER NOT NULL,
    "problem" TEXT NOT NULL DEFAULT ''
);

-- CreateTable
CREATE TABLE "CatcherSignal" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "date" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "theme" TEXT NOT NULL DEFAULT '',
    "data" TEXT NOT NULL,
    "notifiedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "CatcherSignal_date_symbol_kind_key" ON "CatcherSignal"("date", "symbol", "kind");

-- CreateIndex
CREATE INDEX "CatcherSignal_date_idx" ON "CatcherSignal"("date");
