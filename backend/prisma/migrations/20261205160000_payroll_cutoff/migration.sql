-- CreateTable
CREATE TABLE "HrPayFreeze" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "month" TEXT NOT NULL,
    "fromDate" TEXT NOT NULL,
    "toDate" TEXT NOT NULL,
    "note" TEXT,
    "frozenByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liftedAt" DATETIME,
    "liftedByName" TEXT
);

-- CreateTable
CREATE TABLE "HrCutoffSignoff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "month" TEXT NOT NULL,
    "checkKey" TEXT NOT NULL,
    "found" INTEGER NOT NULL,
    "note" TEXT,
    "byId" TEXT,
    "byName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "HrPayFreeze_liftedAt_idx" ON "HrPayFreeze"("liftedAt");

-- CreateIndex
CREATE UNIQUE INDEX "HrCutoffSignoff_month_checkKey_key" ON "HrCutoffSignoff"("month", "checkKey");

