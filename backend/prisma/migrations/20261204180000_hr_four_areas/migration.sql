-- HR gap areas 8-11: HR budget, internal moves and accommodations, contract workers, remote and field work. Creates new tables only.
-- CreateTable
CREATE TABLE "HrBudgetLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "year" TEXT NOT NULL,
    "department" TEXT,
    "head" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "approvedByName" TEXT,
    "approvedAt" DATETIME,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HrSpend" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "month" TEXT NOT NULL,
    "department" TEXT,
    "head" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "InternalJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "department" TEXT,
    "location" TEXT,
    "description" TEXT NOT NULL,
    "openOn" TEXT NOT NULL,
    "closesOn" TEXT NOT NULL,
    "requirementCode" TEXT,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "InternalApplication" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT,
    "note" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decidedByName" TEXT,
    "releaseDueOn" TEXT,
    "releaseManagerId" TEXT,
    "releasedOn" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AccommodationRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT,
    "need" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reply" TEXT,
    "answeredByName" TEXT,
    "answeredOn" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Contractor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "services" TEXT NOT NULL,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "licenceNo" TEXT,
    "licenceExpires" TEXT,
    "pfCode" TEXT,
    "esiCode" TEXT,
    "gstin" TEXT,
    "insuranceExpires" TEXT,
    "agreementStart" TEXT,
    "agreementEnd" TEXT,
    "billingBasis" TEXT,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ContractWorker" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contractorId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "core" BOOLEAN NOT NULL DEFAULT false,
    "startOn" TEXT NOT NULL,
    "endOn" TEXT,
    "dayRate" REAL,
    "uan" TEXT,
    "esiNo" TEXT,
    "inductionOn" TEXT,
    "policiesAcceptedOn" TEXT,
    "reviewedOn" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ContractorMonth" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contractorId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "personDays" REAL NOT NULL,
    "attendanceRef" TEXT,
    "pfChallanNo" TEXT,
    "pfPaidOn" TEXT,
    "esiChallanNo" TEXT,
    "esiPaidOn" TEXT,
    "invoiceNo" TEXT,
    "invoiceAmount" REAL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ContractorReview" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contractorId" TEXT NOT NULL,
    "onDate" TEXT NOT NULL,
    "quality" INTEGER NOT NULL,
    "timeliness" INTEGER NOT NULL,
    "compliance" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "RemoteRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "employeeCode" TEXT,
    "department" TEXT,
    "managerId" TEXT,
    "type" TEXT NOT NULL,
    "fromDate" TEXT NOT NULL,
    "toDate" TEXT NOT NULL,
    "place" TEXT NOT NULL,
    "state" TEXT,
    "country" TEXT,
    "purpose" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decisionNote" TEXT,
    "decidedByName" TEXT,
    "decidedOn" TEXT,
    "assessment" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "RemoteVisit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "requestId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "onDate" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "latitude" REAL,
    "longitude" REAL,
    "accuracyM" REAL,
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "InternalApplication_jobId_idx" ON "InternalApplication"("jobId");

-- CreateIndex
CREATE INDEX "InternalApplication_employeeId_idx" ON "InternalApplication"("employeeId");

-- CreateIndex
CREATE INDEX "ContractWorker_contractorId_idx" ON "ContractWorker"("contractorId");

-- CreateIndex
CREATE INDEX "ContractorMonth_contractorId_idx" ON "ContractorMonth"("contractorId");

-- CreateIndex
CREATE INDEX "ContractorReview_contractorId_idx" ON "ContractorReview"("contractorId");

-- CreateIndex
CREATE INDEX "RemoteRequest_employeeId_idx" ON "RemoteRequest"("employeeId");

-- CreateIndex
CREATE INDEX "RemoteRequest_status_idx" ON "RemoteRequest"("status");

-- CreateIndex
CREATE INDEX "RemoteVisit_requestId_idx" ON "RemoteVisit"("requestId");

