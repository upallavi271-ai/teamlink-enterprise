-- HR gap area 6: policy wording per version, accept-by rules, agreements accepted inside TeamLink. Creates new tables only.
-- CreateTable
CREATE TABLE "PolicyFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "policyId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "title" TEXT,
    "body" TEXT,
    "fileStored" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "addedByName" TEXT,
    "addedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PolicyRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "policyId" TEXT NOT NULL,
    "acceptWithinDays" INTEGER,
    "lastRemindedOn" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "StaffAgreement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "fileStored" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "expiresOn" DATETIME,
    "closedAt" DATETIME,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "StaffAgreementPerson" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "agreementId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "employeeCode" TEXT,
    "department" TEXT,
    "acceptedAt" DATETIME,
    "typedName" TEXT,
    "ip" TEXT,
    "trackedDocumentId" TEXT
);

-- CreateIndex
CREATE UNIQUE INDEX "PolicyFile_policyId_versionNo_key" ON "PolicyFile"("policyId", "versionNo");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyRule_policyId_key" ON "PolicyRule"("policyId");

-- CreateIndex
CREATE INDEX "StaffAgreementPerson_employeeId_idx" ON "StaffAgreementPerson"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAgreementPerson_agreementId_employeeId_key" ON "StaffAgreementPerson"("agreementId", "employeeId");

