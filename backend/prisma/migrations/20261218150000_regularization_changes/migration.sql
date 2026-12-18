-- AN APPROVED CORRECTION CHANGED LATER (founder 2026-12-18): who changed it, in which role, what it was, what it is now, when and why. Every change is kept.
-- CreateTable
CREATE TABLE "AttendanceRegularizationChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "regularizationId" TEXT NOT NULL,
    "changedByUserId" TEXT,
    "changedByName" TEXT NOT NULL,
    "changedByRole" TEXT NOT NULL,
    "fromCheckIn" TEXT,
    "fromCheckOut" TEXT,
    "toCheckIn" TEXT,
    "toCheckOut" TEXT,
    "reason" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AttendanceRegularizationChange_regularizationId_fkey" FOREIGN KEY ("regularizationId") REFERENCES "AttendanceRegularization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "AttendanceRegularizationChange_regularizationId_idx" ON "AttendanceRegularizationChange"("regularizationId");
