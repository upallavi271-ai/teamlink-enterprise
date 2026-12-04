-- HR gap area 5: HR's notes against flagged items, exit interviews and retention actions. Creates one new table only.
CREATE TABLE "HrAuditNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "employeeId" TEXT,
    "title" TEXT,
    "note" TEXT,
    "data" TEXT,
    "onDate" TEXT,
    "dueOn" TEXT,
    "status" TEXT,
    "fileStored" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "HrAuditNote_kind_subjectId_idx" ON "HrAuditNote"("kind", "subjectId");
