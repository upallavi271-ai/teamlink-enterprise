-- CreateTable
CREATE TABLE "TrainRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeIds" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "reason" TEXT,
    "source" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'Classroom',
    "programme" TEXT,
    "provider" TEXT,
    "estimatedCost" REAL,
    "neededBy" TEXT,
    "urgency" TEXT NOT NULL DEFAULT 'Normal',
    "status" TEXT NOT NULL DEFAULT 'Raised',
    "raisedById" TEXT,
    "raisedByName" TEXT,
    "decidedByName" TEXT,
    "decidedAt" DATETIME,
    "decisionNote" TEXT,
    "doneNote" TEXT,
    "history" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "TrainMandatory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "appliesTo" TEXT NOT NULL DEFAULT 'Everyone',
    "courseId" TEXT,
    "everyMonths" INTEGER,
    "dueDays" INTEGER NOT NULL DEFAULT 30,
    "startFrom" TEXT NOT NULL,
    "note" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "TrainSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "startsOn" TEXT NOT NULL,
    "startTime" TEXT,
    "endTime" TEXT,
    "trainer" TEXT,
    "venue" TEXT,
    "mandatoryId" TEXT,
    "capacity" INTEGER,
    "cost" REAL,
    "department" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Planned',
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "TrainAttendance" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT,
    "mandatoryId" TEXT,
    "employeeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Invited',
    "doneOn" TEXT,
    "rating" INTEGER,
    "feedbackNote" TEXT,
    "feedbackAt" DATETIME,
    "impact" INTEGER,
    "impactNote" TEXT,
    "impactById" TEXT,
    "impactAt" DATETIME,
    "markedByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "TrainSkill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "requirements" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "TrainSkillRating" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "selfLevel" INTEGER,
    "selfAt" DATETIME,
    "managerLevel" INTEGER,
    "managerById" TEXT,
    "managerByName" TEXT,
    "managerAt" DATETIME,
    "note" TEXT,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "TrainPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "employeeId" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "careerAim" TEXT,
    "mentorName" TEXT,
    "modes" TEXT,
    "skillIds" TEXT,
    "actions" TEXT NOT NULL,
    "startOn" TEXT NOT NULL,
    "reviewOn" TEXT,
    "potential" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "reviews" TEXT,
    "proposedById" TEXT,
    "proposedByName" TEXT,
    "approvedByName" TEXT,
    "approvedAt" DATETIME,
    "history" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "TrainCost" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "onDate" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "department" TEXT,
    "sessionId" TEXT,
    "courseId" TEXT,
    "employeeId" TEXT,
    "note" TEXT,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "TrainRequest_status_idx" ON "TrainRequest"("status");

-- CreateIndex
CREATE INDEX "TrainAttendance_employeeId_idx" ON "TrainAttendance"("employeeId");

-- CreateIndex
CREATE INDEX "TrainAttendance_sessionId_idx" ON "TrainAttendance"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainAttendance_sessionId_employeeId_key" ON "TrainAttendance"("sessionId", "employeeId");

-- CreateIndex
CREATE INDEX "TrainSkillRating_employeeId_idx" ON "TrainSkillRating"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainSkillRating_employeeId_skillId_key" ON "TrainSkillRating"("employeeId", "skillId");

-- CreateIndex
CREATE INDEX "TrainPlan_employeeId_idx" ON "TrainPlan"("employeeId");

