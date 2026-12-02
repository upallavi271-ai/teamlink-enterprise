-- CreateTable
CREATE TABLE "ComplianceItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "schedule" TEXT NOT NULL,
    "location" TEXT,
    "ownerEmployeeId" TEXT,
    "ownerName" TEXT,
    "escalateToId" TEXT,
    "escalateToName" TEXT,
    "applies" BOOLEAN NOT NULL DEFAULT true,
    "startFrom" TEXT NOT NULL,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ComplianceDone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Done',
    "doneOn" TEXT NOT NULL,
    "doneByName" TEXT,
    "reference" TEXT,
    "amount" REAL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ComplianceRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "authority" TEXT,
    "location" TEXT,
    "refNo" TEXT,
    "onDate" TEXT,
    "dueOn" TEXT,
    "validUntil" TEXT,
    "amount" REAL,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "ownerName" TEXT,
    "note" TEXT,
    "closeNote" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ComplianceAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "area" TEXT,
    "frequency" TEXT NOT NULL,
    "checklist" TEXT NOT NULL,
    "ownerName" TEXT,
    "lastDoneOn" TEXT,
    "nextDueOn" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ComplianceAuditRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "auditId" TEXT NOT NULL,
    "doneOn" TEXT NOT NULL,
    "byName" TEXT,
    "results" TEXT NOT NULL,
    "summary" TEXT,
    "signedOffByName" TEXT,
    "signedOffOn" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ComplianceFinding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceRef" TEXT,
    "area" TEXT,
    "severity" TEXT NOT NULL DEFAULT 'Medium',
    "rootCauseKind" TEXT,
    "rootCause" TEXT,
    "action" TEXT,
    "ownerName" TEXT,
    "targetOn" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "closureNote" TEXT,
    "doneById" TEXT,
    "doneOn" TEXT,
    "verifiedByName" TEXT,
    "verifiedOn" TEXT,
    "verifyNote" TEXT,
    "repeatOfId" TEXT,
    "history" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "ComplianceDone_itemId_idx" ON "ComplianceDone"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "ComplianceDone_itemId_periodKey_key" ON "ComplianceDone"("itemId", "periodKey");

-- CreateIndex
CREATE INDEX "ComplianceRecord_kind_idx" ON "ComplianceRecord"("kind");

-- CreateIndex
CREATE INDEX "ComplianceAuditRun_auditId_idx" ON "ComplianceAuditRun"("auditId");

-- CreateIndex
CREATE INDEX "ComplianceFinding_status_idx" ON "ComplianceFinding"("status");

