-- HR gap area 7: confidential complaints, POSH records and the fair disciplinary process. Creates new tables only.
-- CreateTable
CREATE TABLE "ComplaintMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "listKind" TEXT NOT NULL,
    "employeeId" TEXT,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "gender" TEXT,
    "email" TEXT,
    "termFrom" TEXT,
    "termTo" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Complaint" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "seq" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "isPosh" BOOLEAN NOT NULL DEFAULT false,
    "subject" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "incidentOn" TEXT,
    "againstEmployeeId" TEXT,
    "againstName" TEXT,
    "department" TEXT,
    "reporterEmployeeId" TEXT,
    "reporterName" TEXT,
    "hideName" BOOLEAN NOT NULL DEFAULT false,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "trackHash" TEXT,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL,
    "raisedOn" TEXT NOT NULL,
    "ackDueOn" TEXT NOT NULL,
    "closeDueOn" TEXT NOT NULL,
    "acknowledgedOn" TEXT,
    "closedOn" TEXT,
    "outcome" TEXT,
    "actionTaken" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ComplaintEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "complaintId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT,
    "onDate" TEXT,
    "toReporter" BOOLEAN NOT NULL DEFAULT false,
    "fromReporter" BOOLEAN NOT NULL DEFAULT false,
    "byName" TEXT,
    "fileStored" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PoshRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "year" INTEGER,
    "dueOn" TEXT,
    "doneOn" TEXT,
    "note" TEXT,
    "attendees" TEXT,
    "fileStored" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "DisciplineCase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "employeeCode" TEXT,
    "department" TEXT,
    "violation" TEXT NOT NULL,
    "policyId" TEXT,
    "policyTitle" TEXT,
    "allegation" TEXT NOT NULL,
    "replyDueOn" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "openedAt" DATETIME,
    "ackAt" DATETIME,
    "ackName" TEXT,
    "reply" TEXT,
    "repliedAt" DATETIME,
    "hearingOn" TEXT,
    "hearingNote" TEXT,
    "action" TEXT,
    "decisionReason" TEXT,
    "differsReason" TEXT,
    "sentBackNote" TEXT,
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "approvedByName" TEXT,
    "approvedAt" DATETIME,
    "decisionOpenedAt" DATETIME,
    "decisionAckAt" DATETIME,
    "appealText" TEXT,
    "appealedAt" DATETIME,
    "appealOutcome" TEXT,
    "appealNote" TEXT,
    "recordId" TEXT,
    "history" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "DisciplineFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "caseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileStored" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileMime" TEXT,
    "byEmployee" BOOLEAN NOT NULL DEFAULT false,
    "byName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_seq_key" ON "Complaint"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_code_key" ON "Complaint"("code");

-- CreateIndex
CREATE INDEX "Complaint_reporterEmployeeId_idx" ON "Complaint"("reporterEmployeeId");

-- CreateIndex
CREATE INDEX "Complaint_status_idx" ON "Complaint"("status");

-- CreateIndex
CREATE INDEX "ComplaintEntry_complaintId_idx" ON "ComplaintEntry"("complaintId");

-- CreateIndex
CREATE INDEX "DisciplineCase_employeeId_idx" ON "DisciplineCase"("employeeId");

-- CreateIndex
CREATE INDEX "DisciplineCase_status_idx" ON "DisciplineCase"("status");

-- CreateIndex
CREATE INDEX "DisciplineFile_caseId_idx" ON "DisciplineFile"("caseId");

