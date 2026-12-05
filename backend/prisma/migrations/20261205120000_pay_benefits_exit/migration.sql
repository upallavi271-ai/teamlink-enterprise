-- CreateTable
CREATE TABLE "HrBenefit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider" TEXT,
    "whoCanJoin" TEXT,
    "details" TEXT,
    "howToClaim" TEXT,
    "renewalDate" TEXT,
    "yearlyCost" REAL,
    "canAsk" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrBenefitMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "benefitId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Asked',
    "dependants" TEXT,
    "fromDate" TEXT,
    "endDate" TEXT,
    "note" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrBenefitUse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "benefitId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "usedOn" TEXT NOT NULL,
    "amount" REAL NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrNomination" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "scheme" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "sharePct" INTEGER NOT NULL,
    "dateOfBirth" TEXT,
    "guardian" TEXT,
    "savedByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replacedAt" DATETIME
);

-- CreateTable
CREATE TABLE "HrPayBand" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "designation" TEXT NOT NULL,
    "minMonthly" REAL NOT NULL,
    "maxMonthly" REAL NOT NULL,
    "marketMonthly" REAL,
    "source" TEXT,
    "asOn" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrRevisionRound" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "effectiveMonth" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "createdById" TEXT,
    "createdByName" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "decisionNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrRevisionLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "roundId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "currentMonthly" REAL NOT NULL,
    "proposedMonthly" REAL NOT NULL,
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrSpecialPay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "payMonth" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Waiting',
    "askedById" TEXT,
    "askedByName" TEXT,
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "decisionNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrPayCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "checkedById" TEXT,
    "checkedByName" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrMaternityCase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "expectedOn" TEXT NOT NULL,
    "noticeOn" TEXT,
    "leaveFrom" TEXT,
    "leaveTo" TEXT,
    "medicalBonusOn" TEXT,
    "medicalBonusAmount" REAL,
    "crecheNote" TEXT,
    "nursingBreaksFrom" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrExitFollowUp" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "exitKind" TEXT,
    "regrettable" TEXT,
    "dutiesRemindedOn" TEXT,
    "dutiesNote" TEXT,
    "recoveryFor" TEXT,
    "recoveryAmount" REAL,
    "recoveredAmount" REAL,
    "recoveryStatus" TEXT,
    "note" TEXT,
    "updatedByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "HrBenefitMember_benefitId_idx" ON "HrBenefitMember"("benefitId");

-- CreateIndex
CREATE INDEX "HrBenefitMember_employeeId_idx" ON "HrBenefitMember"("employeeId");

-- CreateIndex
CREATE INDEX "HrBenefitUse_benefitId_idx" ON "HrBenefitUse"("benefitId");

-- CreateIndex
CREATE INDEX "HrNomination_employeeId_scheme_idx" ON "HrNomination"("employeeId", "scheme");

-- CreateIndex
CREATE UNIQUE INDEX "HrPayBand_designation_key" ON "HrPayBand"("designation");

-- CreateIndex
CREATE UNIQUE INDEX "HrRevisionLine_roundId_employeeId_key" ON "HrRevisionLine"("roundId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "HrPayCheck_source_sourceId_key" ON "HrPayCheck"("source", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "HrExitFollowUp_employeeId_key" ON "HrExitFollowUp"("employeeId");

