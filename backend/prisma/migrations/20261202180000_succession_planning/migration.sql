-- CreateTable
CREATE TABLE "SuccRole" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "department" TEXT,
    "holderEmployeeId" TEXT,
    "holderName" TEXT,
    "impact" TEXT NOT NULL DEFAULT 'High',
    "risk" TEXT NOT NULL DEFAULT 'Medium',
    "interimEmployeeId" TEXT,
    "interimName" TEXT,
    "backups" TEXT,
    "reviewEveryMonths" INTEGER NOT NULL DEFAULT 6,
    "lastReviewedOn" TEXT,
    "nextReviewOn" TEXT,
    "signedOffByName" TEXT,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByName" TEXT,
    "history" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SuccSuccessor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "roleId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT,
    "rank" INTEGER NOT NULL DEFAULT 1,
    "readiness" TEXT NOT NULL DEFAULT 'Ready in 1-2 years',
    "readyInMonths" INTEGER,
    "strengths" TEXT,
    "gaps" TEXT,
    "prep" TEXT,
    "trainPlanId" TEXT,
    "lastReviewedOn" TEXT,
    "createdByName" TEXT,
    "history" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SuccPotential" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "potential" TEXT NOT NULL,
    "aspiration" TEXT,
    "note" TEXT,
    "ratedByName" TEXT,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SuccProgram" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "aim" TEXT,
    "startOn" TEXT,
    "endOn" TEXT,
    "mentors" TEXT,
    "modules" TEXT,
    "members" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SuccFill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "roleId" TEXT,
    "roleTitle" TEXT NOT NULL,
    "vacatedOn" TEXT NOT NULL,
    "filledOn" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT true,
    "filledById" TEXT,
    "filledByName" TEXT,
    "wasNamedSuccessor" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "SuccRole_holderEmployeeId_idx" ON "SuccRole"("holderEmployeeId");

-- CreateIndex
CREATE INDEX "SuccSuccessor_employeeId_idx" ON "SuccSuccessor"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "SuccSuccessor_roleId_employeeId_key" ON "SuccSuccessor"("roleId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "SuccPotential_employeeId_key" ON "SuccPotential"("employeeId");

