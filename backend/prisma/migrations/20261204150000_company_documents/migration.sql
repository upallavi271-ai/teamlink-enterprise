-- Our company's own papers (GST, PAN, MSME ...) and who they were shared with. Creates new tables only.
-- CreateTable
CREATE TABLE "CompanyDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "docType" TEXT NOT NULL DEFAULT 'Other',
    "fileStored" TEXT NOT NULL,
    "fileName" TEXT,
    "fileMime" TEXT,
    "fileSize" INTEGER,
    "expiryDate" TEXT,
    "note" TEXT,
    "uploadedById" TEXT,
    "uploadedByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "archivedAt" DATETIME,
    "archivedByName" TEXT
);

-- CreateTable
CREATE TABLE "CompanyDocumentShare" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL DEFAULT 'CLIENT',
    "clientId" TEXT,
    "recipient" TEXT,
    "docIds" TEXT NOT NULL,
    "token" TEXT,
    "expiresAt" DATETIME,
    "note" TEXT,
    "sharedById" TEXT,
    "sharedByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" DATETIME,
    "revokedByName" TEXT,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "lastOpenedAt" DATETIME
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyDocumentShare_token_key" ON "CompanyDocumentShare"("token");

-- CreateIndex
CREATE INDEX "CompanyDocumentShare_clientId_idx" ON "CompanyDocumentShare"("clientId");
