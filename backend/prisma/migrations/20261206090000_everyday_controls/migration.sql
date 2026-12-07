-- AlterTable
ALTER TABLE "HrExitFollowUp" ADD COLUMN "rehire" TEXT;
ALTER TABLE "HrExitFollowUp" ADD COLUMN "rehireReason" TEXT;

-- CreateTable
CREATE TABLE "HrPromotion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "fromDesignation" TEXT,
    "toDesignation" TEXT NOT NULL,
    "effectiveDate" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Proposed',
    "proposedById" TEXT,
    "proposedByName" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "decisionNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrShiftRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "fromShift" TEXT,
    "toShift" TEXT NOT NULL,
    "fromDate" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Waiting',
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "decisionNote" TEXT,
    "appliedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "HrPromotion_employeeId_idx" ON "HrPromotion"("employeeId");

-- CreateIndex
CREATE INDEX "HrShiftRequest_employeeId_idx" ON "HrShiftRequest"("employeeId");

-- CreateIndex
CREATE INDEX "HrShiftRequest_status_idx" ON "HrShiftRequest"("status");

