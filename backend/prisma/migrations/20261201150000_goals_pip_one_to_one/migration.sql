-- CreateTable
CREATE TABLE "PerfGoal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scope" TEXT NOT NULL DEFAULT 'Employee',
    "employeeId" TEXT,
    "department" TEXT,
    "parentId" TEXT,
    "periodType" TEXT NOT NULL DEFAULT 'Quarter',
    "period" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "measure" TEXT NOT NULL,
    "target" TEXT,
    "relevance" TEXT,
    "dueOn" TEXT NOT NULL,
    "weight" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'Proposed',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "score" INTEGER,
    "closeNote" TEXT,
    "proposedById" TEXT,
    "proposedByName" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "decisionNote" TEXT,
    "acknowledgedAt" DATETIME,
    "history" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PerfPip" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "concern" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "causeNote" TEXT,
    "support" TEXT,
    "startOn" TEXT NOT NULL,
    "endOn" TEXT NOT NULL,
    "milestones" TEXT NOT NULL,
    "checkins" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Proposed',
    "outcome" TEXT,
    "outcomeNote" TEXT,
    "proposedById" TEXT,
    "proposedByName" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "decisionNote" TEXT,
    "acknowledgedAt" DATETIME,
    "employeeComment" TEXT,
    "remindState" TEXT,
    "history" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PerfNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "byUserId" TEXT,
    "byName" TEXT,
    "onDate" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Done',
    "feedbackType" TEXT,
    "topic" TEXT,
    "notes" TEXT,
    "privateNote" TEXT,
    "actions" TEXT,
    "nextOn" TEXT,
    "employeeComment" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PerfCycle" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "periodType" TEXT NOT NULL DEFAULT 'Quarter',
    "fromDate" TEXT NOT NULL,
    "toDate" TEXT NOT NULL,
    "selfDue" TEXT NOT NULL,
    "managerDue" TEXT NOT NULL,
    "departments" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PerfCycleEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cycleId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "selfText" TEXT,
    "selfScore" INTEGER,
    "selfAt" DATETIME,
    "managerText" TEXT,
    "managerScore" INTEGER,
    "managerById" TEXT,
    "managerByName" TEXT,
    "managerAt" DATETIME,
    "peers" TEXT,
    "nextStep" TEXT,
    "nextStepNote" TEXT,
    "nextStepByName" TEXT,
    "nextStepAt" DATETIME,
    "remindState" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PerfAppeal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "reviewKind" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "label" TEXT,
    "ratedScore" INTEGER,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Open',
    "newScore" INTEGER,
    "decision" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PerfKpi" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "role" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "measure" TEXT NOT NULL,
    "typicalTarget" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'Number',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PerfCalibration" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "heldOn" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "department" TEXT,
    "attendees" TEXT,
    "notes" TEXT NOT NULL,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "PerfGoal_employeeId_idx" ON "PerfGoal"("employeeId");

-- CreateIndex
CREATE INDEX "PerfGoal_status_idx" ON "PerfGoal"("status");

-- CreateIndex
CREATE INDEX "PerfPip_employeeId_idx" ON "PerfPip"("employeeId");

-- CreateIndex
CREATE INDEX "PerfPip_status_idx" ON "PerfPip"("status");

-- CreateIndex
CREATE INDEX "PerfNote_employeeId_idx" ON "PerfNote"("employeeId");

-- CreateIndex
CREATE INDEX "PerfCycleEntry_employeeId_idx" ON "PerfCycleEntry"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "PerfCycleEntry_cycleId_employeeId_key" ON "PerfCycleEntry"("cycleId", "employeeId");

-- CreateIndex
CREATE INDEX "PerfAppeal_employeeId_idx" ON "PerfAppeal"("employeeId");

